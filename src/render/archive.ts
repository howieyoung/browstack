import { getDb } from "../db.js";
import { ui } from "../i18n.js";
import { type Issue, issueDigest, listIssues } from "../issue.js";
import { resolveContentLocale } from "../locale.js";
import { coverTones } from "./coverCopy.js";
import { renderCoverWall } from "./coverWall.js";
import { renderIssueDocument, type IssueStats } from "./issueView.js";
import type { IssueItem } from "./select.js";

/**
 * Live rendering of the archive (server-side): the whole showcase and every issue are rebuilt
 * from the current DB, never written to disk (only the light cover copies are cached, see coverCopy.ts). Past issues (including ones only sent by email,
 * with no web version) are faithfully rebuilt from the issues cycle + issue_items + persisted
 * pages.summary; signals (minutes/active reading) are recomputed over that issue's stored week
 * window, and covers use same-origin /covers/N.
 */

const CHROME_EPOCH_OFFSET_SEC = 11_644_473_600;
const toChromeTime = (unixSec: number) => (unixSec + CHROME_EPOCH_OFFSET_SEC) * 1_000_000;

// Recompute an issue's selected items of a given kind over the stored week window [start,end] (signals computed from in-window visits, consistent with the original publication).
function reconstructItems(n: number, kind: "article" | "social", order: string): IssueItem[] {
  const db = getDb();
  const issue = db.prepare("SELECT week_start, week_end FROM issues WHERE number = ?").get(n) as
    | { week_start: number; week_end: number }
    | undefined;
  if (!issue) return [];
  const sc = toChromeTime(issue.week_start);
  const ec = toChromeTime(issue.week_end);
  return db
    .prepare(
      `SELECT p.id, p.title, p.url, p.topic, p.summary, p.devices, p.total_visits,
        ROUND(COALESCE((SELECT SUM(v.duration_sec) FROM visits_log v
                         WHERE v.page_id = p.id AND v.visit_time > ? AND v.visit_time <= ?), 0) / 60.0, 1) AS minutes,
        COALESCE((SELECT MAX(v.duration_sec) FROM visits_log v
                   WHERE v.page_id = p.id AND v.visit_time > ? AND v.visit_time <= ?), 0) >= 1200 AS capped,
        ROUND(COALESCE((SELECT SUM(c.active_seconds) FROM captures c
                         WHERE c.url = p.url AND c.captured_at > ? AND c.captured_at <= ?), 0) / 60.0, 1) AS active_min
      FROM pages p JOIN issue_items ii ON ii.page_id = p.id
      WHERE ii.issue_number = ? AND p.kind = ? AND p.summary IS NOT NULL AND p.title IS NOT NULL
      ORDER BY ${order}`,
    )
    .all(sc, ec, sc, ec, issue.week_start, issue.week_end, n, kind) as IssueItem[];
}

// Time spent on the week's content pages, all of them, not only the selected ones
function readingInWindow(startUnix: number, endUnix: number): { pages: number; minutes: number } {
  return getDb()
    .prepare(
      `SELECT COUNT(DISTINCT p.id) AS pages, ROUND(COALESCE(SUM(v.duration_sec), 0) / 60.0) AS minutes
         FROM visits_log v JOIN pages p ON p.id = v.page_id
        WHERE v.visit_time > ? AND v.visit_time <= ? AND p.kind IN ('article', 'social')`,
    )
    .get(toChromeTime(startUnix), toChromeTime(endUnix)) as { pages: number; minutes: number };
}

function statsForWindow(startUnix: number, endUnix: number): IssueStats {
  const db = getDb();
  const sc = toChromeTime(startUnix);
  const ec = toChromeTime(endUnix);
  const footprint = db
    .prepare("SELECT COUNT(*) AS visits FROM visits_log WHERE visit_time > ? AND visit_time <= ?")
    .get(sc, ec) as { visits: number };
  const reading = readingInWindow(startUnix, endUnix);
  const deviceSplit = db
    .prepare("SELECT v.device, COUNT(*) AS n FROM visits_log v WHERE v.visit_time > ? AND v.visit_time <= ? GROUP BY v.device")
    .all(sc, ec) as Array<{ device: string; n: number }>;
  const mobileVisits = deviceSplit.find((d) => d.device === "mobile")?.n ?? 0;
  const totalVisits = deviceSplit.reduce((a, d) => a + d.n, 0);
  return {
    footprintVisits: footprint.visits,
    mobileVisits,
    totalVisits,
    readingPages: reading.pages,
    readingMinutes: reading.minutes,
  };
}

// Count of selected items for an issue (shown under its cover). Issues with no issue_items (e.g. №0) return 0/0.
function issueCounts(n: number): { articles: number; social: number } {
  const row = getDb()
    .prepare(
      `SELECT
         SUM(CASE WHEN p.kind = 'article' THEN 1 ELSE 0 END) AS articles,
         SUM(CASE WHEN p.kind = 'social'  THEN 1 ELSE 0 END) AS social
       FROM issue_items ii JOIN pages p ON p.id = ii.page_id
      WHERE ii.issue_number = ?`,
    )
    .get(n) as { articles: number | null; social: number | null };
  return { articles: row.articles ?? 0, social: row.social ?? 0 };
}

// Single-issue web page (rebuilt from DB). Returns null if the issue isn't found (→ server 404).
export function renderIssuePage(n: number): string | null {
  const db = getDb();
  const issue = db.prepare("SELECT * FROM issues WHERE number = ?").get(n) as Issue | undefined;
  if (!issue) return null;
  const articles = reconstructItems(n, "article", "active_min DESC, minutes DESC");
  const socialPosts = reconstructItems(n, "social", "minutes DESC");
  const stats = statsForWindow(issue.week_start, issue.week_end);
  const locale = resolveContentLocale();
  // Cover uses the same-origin route (findCover exactOnly: this issue's cover or the default, never borrow another issue's)
  const coverHtml = `<img src="/covers/${n}" alt="${ui(locale.code).coverAlt(n)}" style="view-transition-name:cover-${n}" />`;
  return renderIssueDocument({
    issue,
    articles,
    socialPosts,
    stats,
    coverHtml,
    digest: issueDigest(n),
    localeCode: locale.code,
  });
}

// Archive showcase (generated live from listIssues; links go to /issues/N, covers to /covers/N).
export async function renderArchiveIndex(): Promise<string> {
  const issues = listIssues();
  const tones = await coverTones(issues.map((i) => i.number));
  return renderCoverWall(
    issues.map((i) => ({
      number: i.number,
      weekStart: i.week_start,
      weekEnd: i.week_end,
      sent: i.sent_at != null,
      digest: issueDigest(i.number),
      ...issueCounts(i.number),
      minutes: readingInWindow(i.week_start, i.week_end).minutes,
      tone: tones.get(i.number) ?? null,
    })),
    resolveContentLocale().code,
  );
}
