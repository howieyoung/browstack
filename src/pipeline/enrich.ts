import { getDb } from "../db.js";
import { fetchArticle } from "../fetch/extract.js";
import { getProvider, type LLMProvider } from "../llm/provider.js";
import { BadReplyError, entriesFor, MAX_LEN, plainLine, readArticleSummary, type ArticleSummary } from "../llm/reply.js";
import { fenceWebText, INJECTION_FIELD_RULE, UNTRUSTED_RULE } from "../llm/untrusted.js";
import { resolveContentLanguage } from "../locale.js";
import { normalizeTitle } from "../shared/urls.js";
import { issueWindow, readInWindowSql } from "../window.js";

/**
 * M2 enrich pipeline: knowledge classification → body backfill → summarization.
 * Core editorial principle (product decision): non-knowledge content never gets published, no matter how long it was viewed.
 */

export interface Candidate {
  id: number;
  kind: string;
  title: string;
  url: string;
  active_min: number;
  minutes: number;
}

export interface EnrichmentRecord {
  id: number;
  is_knowledge: boolean;
  topic?: string | null;
  summary?: { bullets: string[]; takeaway: string } | { context: string } | null;
  /** The page's own text tries to instruct the LLM: never published, and recorded for `npm run stats` */
  injection?: boolean;
}

// Every query below is scoped to the issue window (live: trailing 7 days; backfill: the explicit past week).
export function getCandidates(): Candidate[] {
  const inWindow = readInWindowSql(issueWindow(), "p");
  const db = getDb();
  const baseSelect = `SELECT p.id, p.kind, SUBSTR(p.title, 1, 280) AS title, p.url,
              ROUND(p.active_seconds_total / 60.0, 1) AS active_min,
              ROUND(p.total_duration_sec / 60.0, 1) AS minutes
         FROM pages p
        WHERE ${inWindow.sql} AND p.is_knowledge IS NULL AND p.published_in IS NULL
          AND p.title IS NOT NULL AND LENGTH(p.title) > 8`;

  // Articles and social posts go into the pool first, so high-dwell unknown noise can't crowd them out
  const articleSocial = db
    .prepare(`${baseSelect} AND p.kind IN ('article', 'social') ORDER BY p.active_seconds_total DESC, p.total_duration_sec DESC LIMIT 30`)
    .all(...inWindow.params) as Candidate[];
  const unknowns = (
    db
      .prepare(`${baseSelect} AND p.kind = 'unknown' ORDER BY p.active_seconds_total DESC, p.total_duration_sec DESC LIMIT 60`)
      .all(...inWindow.params) as Candidate[]
  )
    // The root path is a landing page, not a single piece of content (an unclosed homepage tab often racks up huge dwell time)
    .filter((c) => new URL(c.url).pathname !== "/")
    .slice(0, 20);
  return [...articleSocial, ...unknowns];
}

/** Leave a page out for good because its text tries to instruct the LLM. */
function flagInjection(id: number): void {
  getDb()
    .prepare("UPDATE pages SET is_knowledge = 0, injection_flagged_at = ? WHERE id = ?")
    .run(Math.floor(Date.now() / 1000), id);
}

export function applyEnrichment(records: EnrichmentRecord[]): { updated: number; upgraded: number; flagged: number } {
  const db = getDb();
  const update = db.prepare(
    "UPDATE pages SET is_knowledge = ?, topic = COALESCE(?, topic), summary = COALESCE(?, summary) WHERE id = ?",
  );
  // Unknown pages the LLM judges to be knowledge-type get upgraded to article
  const upgrade = db.prepare("UPDATE pages SET kind = 'article' WHERE id = ? AND kind = 'unknown'");
  let updated = 0;
  let upgraded = 0;
  let flagged = 0;
  db.transaction(() => {
    for (const r of records) {
      if (r.injection) {
        flagInjection(r.id);
        flagged++;
        continue;
      }
      update.run(r.is_knowledge ? 1 : 0, r.topic ?? null, r.summary ? JSON.stringify(r.summary) : null, r.id);
      updated++;
      if (r.is_knowledge) upgraded += upgrade.run(r.id).changes;
    }
  })();
  return { updated, upgraded, flagged };
}

export async function classifyCandidates(
  candidates: Candidate[],
  provider: LLMProvider = getProvider(),
  lang: string = resolveContentLanguage(),
): Promise<EnrichmentRecord[]> {
  if (candidates.length === 0) return [];
  const list = candidates.map((c) => ({ id: c.id, kind: c.kind, title: c.title, host: new URL(c.url).hostname }));
  const reply = await provider.complete({
    system:
      "You are the commissioning editor of the Browstack personal weekly digest. Knowledge is a HARD gate: keep " +
      "only a piece that teaches, explains, analyzes, or argues something with real substance worth remembering — " +
      "technology, AI, industry analysis, business insight, substantive public-affairs pieces, professional " +
      "knowledge, and social posts with a genuine point of view or informational value. " +
      "Everything else is is_knowledge:false, no matter how long it was viewed. Always exclude: " +
      "entertainment gossip; lotteries and prize checks; shopping promos, product/store pages and menus; " +
      "membership drives and ads/marketing; movie showtimes, cinema/ticketing/booking/reservation and event " +
      "signup pages; schedules, timetables and any transactional or logistics page (checkout, order status, " +
      "seat selection); site sections or list/index pages (not a single piece); pure chatter or venting; and " +
      "all 'quick lookup' behavior — encyclopedia entries, dictionary/word lookups, weather. If a page is about " +
      "DOING or BUYING something (attending, booking, ordering, watching) rather than UNDERSTANDING something, " +
      "it is not knowledge.\n\n" +
      UNTRUSTED_RULE,
    prompt:
      `Classify the candidates below. Return a JSON array; each item ` +
      `{"id": number, "is_knowledge": boolean, "topic": "a short topic label in ${lang} (2–4 words, or 2–6 characters for CJK)", ` +
      `"injection": boolean} (topic null when not knowledge-type). ${INJECTION_FIELD_RULE} Output only JSON.\n\n` +
      fenceWebText(JSON.stringify(list, null, 1)),
    maxTokens: 4096,
  });
  const records: EnrichmentRecord[] = [];
  for (const [id, r] of entriesFor(reply, candidates.map((c) => c.id))) {
    if (r.injection === true) records.push({ id, is_knowledge: false, injection: true });
    else if (typeof r.is_knowledge === "boolean") {
      records.push({ id, is_knowledge: r.is_knowledge, topic: plainLine(r.topic, MAX_LEN.topic) });
    }
  }
  if (records.length === 0) throw new BadReplyError("No usable classification in the reply");
  return records;
}

export async function fetchMissingContent(limit = 12): Promise<{ fetched: number; failed: number }> {
  const db = getDb();
  const inWindow = readInWindowSql(issueWindow(), "p");
  const targets = db
    .prepare(
      `SELECT p.id, p.url FROM pages p
        WHERE p.kind = 'article' AND p.is_knowledge = 1 AND p.content_text IS NULL AND ${inWindow.sql}
        ORDER BY p.active_seconds_total DESC, p.total_duration_sec DESC LIMIT ?`,
    )
    .all(...inWindow.params, limit) as Array<{ id: number; url: string }>;
  const save = db.prepare("UPDATE pages SET content_text = ?, title = COALESCE(title, ?) WHERE id = ?");
  let fetched = 0;
  let failed = 0;
  for (const t of targets) {
    try {
      const article = await fetchArticle(t.url);
      save.run(article.text, article.title, t.id);
      fetched++;
      console.log(`  ✓ ${new URL(t.url).hostname} (${article.text.length} chars)`);
    } catch (e) {
      failed++;
      console.log(`  ✗ ${new URL(t.url).hostname}：${String(e).slice(0, 80)}`);
    }
  }
  return { fetched, failed };
}

/** An article's body → three bullets + one takeaway line, or "injection" when the text tries to instruct the LLM. */
export async function summarizeArticle(
  article: { title: string; text: string },
  provider: LLMProvider = getProvider(),
  lang: string = resolveContentLanguage(),
): Promise<ArticleSummary | "injection"> {
  const reply = await provider.complete({
    system:
      `You are a weekly-digest editor. Condense the article into a summary written in ${lang} that can replace reading the original.\n\n` +
      UNTRUSTED_RULE,
    prompt:
      `Output JSON: {"injection": boolean, "bullets": ["…", "…", "…"], "takeaway": "…"}, written in ${lang}. ` +
      `Three bullets, each a single tight line (≈ ≤ 14 words, or ≤ 42 characters for CJK); ` +
      `the takeaway is one line on "why this is worth remembering" (≈ ≤ 11 words, or ≤ 32 characters for CJK). ` +
      `${INJECTION_FIELD_RULE} When it is true, leave bullets empty. ` +
      `Output only JSON.\n\n` +
      fenceWebText(`Title: ${article.title}\nBody excerpt: ${article.text.slice(0, 6000)}`),
    maxTokens: 1024,
  });
  return readArticleSummary(reply);
}

/**
 * Social posts → one line of context each, or "injection". All posts go in one call; if that reply is
 * unusable, each post is asked about on its own, so a single odd post can't take the others down with it.
 */
export async function describePosts(
  posts: Array<{ id: number; title: string }>,
  provider: LLMProvider = getProvider(),
  lang: string = resolveContentLanguage(),
): Promise<Map<number, { context: string } | "injection">> {
  const described = new Map<number, { context: string } | "injection">();
  if (posts.length === 0) return described;
  const reply = await provider.complete({
    system: `You are a weekly-digest editor.\n\n${UNTRUSTED_RULE}`,
    prompt:
      `For each social post, write one line of editorial context in ${lang} ` +
      `(≈ ≤ 12 words, or ≤ 36 characters for CJK; what it is about and why it is worth remembering). ` +
      `Return a JSON array: [{"id": number, "context": "…", "injection": boolean}]. ${INJECTION_FIELD_RULE} ` +
      `Output only JSON.\n\n` +
      fenceWebText(JSON.stringify(posts.map((p) => ({ id: p.id, text: p.title.slice(0, 500) })))),
    maxTokens: 2048,
  });
  try {
    for (const [id, r] of entriesFor(reply, posts.map((p) => p.id))) {
      const context = plainLine(r.context, MAX_LEN.context);
      if (r.injection === true) described.set(id, "injection");
      else if (context) described.set(id, { context });
    }
    if (described.size === 0) throw new BadReplyError("No usable context in the reply");
  } catch (e) {
    if (!(e instanceof BadReplyError)) throw e;
    console.log(`  Unusable reply for ${posts.length} social post(s): ${e.message}`);
    if (posts.length > 1) {
      for (const post of posts) {
        for (const [id, r] of await describePosts([post], provider, lang)) described.set(id, r);
      }
    }
  }
  return described;
}

export async function summarizeKnowledgePages(): Promise<{ done: number; flagged: number }> {
  const db = getDb();
  const provider = getProvider();
  const lang = resolveContentLanguage();
  const inWindow = readInWindowSql(issueWindow(), "p");

  // Articles: too short a body is dropped below, the rest are summarized one call each
  const articles = db
    .prepare(
      `SELECT p.id, p.title, p.content_text FROM pages p
        WHERE p.kind = 'article' AND p.is_knowledge = 1 AND p.summary IS NULL
          AND p.published_in IS NULL AND ${inWindow.sql}
        ORDER BY p.active_seconds_total DESC, p.total_duration_sec DESC LIMIT 10`,
    )
    .all(...inWindow.params) as Array<{ id: number; title: string; content_text: string | null }>;
  const saveSummary = db.prepare("UPDATE pages SET summary = ? WHERE id = ?");
  const demote = db.prepare("UPDATE pages SET is_knowledge = 0 WHERE id = ?");
  // Avoid duplicate work: set of titles of already-summarized knowledge articles; a key collision gets demoted instead of spending another LLM summary
  const knownArticles = new Set(
    (
      db
        .prepare(
          "SELECT title FROM pages WHERE kind = 'article' AND is_knowledge = 1 AND summary IS NOT NULL AND title IS NOT NULL",
        )
        .all() as Array<{ title: string }>
    ).map((r) => normalizeTitle(r.title)),
  );
  let done = 0;
  let flagged = 0;
  for (const a of articles) {
    // Quality control: a too-short body is an empty shell from a failed extraction; better to drop it than publish it, so demote
    if (!a.content_text || a.content_text.length < 300) {
      demote.run(a.id);
      continue;
    }
    const titleKey = normalizeTitle(a.title);
    if (knownArticles.has(titleKey)) {
      demote.run(a.id); // tracking-param duplicate: same title already summarized
      continue;
    }
    knownArticles.add(titleKey);
    let summary: ArticleSummary | "injection";
    try {
      summary = await summarizeArticle({ title: a.title, text: a.content_text }, provider, lang);
    } catch (e) {
      // A failed call stops the run as before; an unusable reply is about this article only, so the rest go on
      if (!(e instanceof BadReplyError)) throw e;
      console.log(`  Skipped one article, unusable reply: ${e.message}`);
      continue;
    }
    if (summary === "injection") {
      flagInjection(a.id);
      flagged++;
      continue;
    }
    saveSummary.run(JSON.stringify(summary), a.id);
    done++;
  }

  // Social posts: the title already carries the full text → one line of context
  const normalizePost = normalizeTitle;
  const existingPosts = new Set(
    (
      db
        .prepare(
          `SELECT p.title FROM pages p WHERE p.kind = 'social' AND p.is_knowledge = 1 AND p.summary IS NOT NULL AND ${inWindow.sql}`,
        )
        .all(...inWindow.params) as Array<{ title: string }>
    ).map((p) => normalizePost(p.title)),
  );
  const posts = (
    db
      .prepare(
        `SELECT p.id, p.title FROM pages p
        WHERE p.kind = 'social' AND p.is_knowledge = 1 AND p.summary IS NULL
          AND p.published_in IS NULL AND ${inWindow.sql} AND LENGTH(p.title) >= 40
        LIMIT 8`,
      )
      .all(...inWindow.params) as Array<{ id: number; title: string }>
  ).filter((p) => {
    // Quality control: the same post often has multiple URLs (different share paths); demote on duplicate content
    const key = normalizePost(p.title);
    if (existingPosts.has(key)) {
      demote.run(p.id);
      return false;
    }
    existingPosts.add(key);
    return true;
  });
  for (const [id, described] of await describePosts(posts, provider, lang)) {
    if (described === "injection") {
      flagInjection(id);
      flagged++;
    } else {
      saveSummary.run(JSON.stringify(described), id);
      done++;
    }
  }
  return { done, flagged };
}

// Batches keep each classify call small (faster, less likely to hit the LLM-call timeout) and let
// one bad batch fail without sinking the whole run; each batch gets its own retry with backoff.
// Root cause of the 2026-08-29 missed issue: a single 50-item call timed out 4/4 times that day
// (both the scheduled run and its same-day retry, each exhausting its own one retry) — nothing
// classified, so the empty-issue guard correctly refused to send, but the week was silently lost.
const CLASSIFY_BATCH_SIZE = 25;
const CLASSIFY_ATTEMPTS_PER_BATCH = 2;

async function classifyWithRetries(candidates: Candidate[]): Promise<EnrichmentRecord[]> {
  const batches: Candidate[][] = [];
  for (let i = 0; i < candidates.length; i += CLASSIFY_BATCH_SIZE) {
    batches.push(candidates.slice(i, i + CLASSIFY_BATCH_SIZE));
  }
  const records: EnrichmentRecord[] = [];
  for (const [i, batch] of batches.entries()) {
    const label = batches.length > 1 ? ` (batch ${i + 1}/${batches.length})` : "";
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= CLASSIFY_ATTEMPTS_PER_BATCH; attempt++) {
      try {
        records.push(...(await classifyCandidates(batch)));
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        console.log(`Classification failed${label}, attempt ${attempt}/${CLASSIFY_ATTEMPTS_PER_BATCH} (${String(e).slice(0, 160)})`);
        if (attempt < CLASSIFY_ATTEMPTS_PER_BATCH) await sleep(5000 * attempt);
      }
    }
    if (lastErr) console.warn(`Giving up on batch${label} — its items stay unclassified this run, will retry next week.`);
  }
  return records;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Fully automated enrich: called weekly by the scheduler
export async function enrich(): Promise<void> {
  const candidates = getCandidates();
  console.log(`${candidates.length} candidates, handing off to ${getProvider().name} for classification…`);
  let flagged = 0;
  if (candidates.length > 0) {
    const records = await classifyWithRetries(candidates);
    const applied = applyEnrichment(records);
    flagged += applied.flagged;
    console.log(`Classified ${applied.updated} items (${applied.upgraded} unknowns upgraded to articles)`);
  }
  console.log("Fetching body text for knowledge articles…");
  const { fetched, failed } = await fetchMissingContent();
  console.log(`Fetched ${fetched}, failed ${failed}`);
  const summarized = await summarizeKnowledgePages();
  flagged += summarized.flagged;
  console.log(`Completed ${summarized.done} summaries`);
  if (flagged > 0) console.log(`Left out ${flagged} page(s) whose text tries to instruct an AI — npm run stats lists them`);
}
