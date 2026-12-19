import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "../config.js";
import { getDb } from "../db.js";
import { getCurrentIssue } from "../issue.js";
import { ClaudeCliProvider } from "../llm/claudeCli.js";
import { getImageProvider, ImageModerationError, type ImageProvider } from "../llm/image.js";
import { getProvider } from "../llm/provider.js";
import { BadReplyError, parseJsonReply, plainLine } from "../llm/reply.js";
import { resolveContentLanguage } from "../locale.js";
import { readInWindowSql, issueWindow } from "../window.js";
import { artDirectorRequest, composeCoverPrompt } from "./artDirection.js";

/**
 * Cover generation engine: each issue produces an editorial illustration driven by the issue's content themes.
 * Two stages: LLM art director (concept and scene, plus the fixed spec in artDirection.ts) -> image generation engine (renders PNG).
 */

/**
 * Usage:
 *   tsx src/render/cover.ts                       # current issue: art-direct from the window's reading, then render
 *   tsx src/render/cover.ts <N>                   # same, saved as issue N
 *   tsx src/render/cover.ts <N> --from-concept    # re-render issue N from its saved concept (no new art direction),
 *                                                 # e.g. to restore covers lost to an image-model outage
 */
interface Concept {
  concept: string;
  image_prompt_en: string;
}

const args = process.argv.slice(2);
const fromConcept = args.includes("--from-concept");
const numArg = args.find((a) => !a.startsWith("--"));
const issueNo = numArg !== undefined ? Number(numArg) : getCurrentIssue().number;
const coversDir = path.join(CONFIG.dataDir, "..", "assets", "covers");
fs.mkdirSync(coversDir, { recursive: true });

let concept: Concept;
if (fromConcept) {
  const conceptPath = path.join(coversDir, `issue-${issueNo}.concept.json`);
  if (numArg === undefined || !Number.isInteger(issueNo) || !fs.existsSync(conceptPath)) {
    console.error(`--from-concept needs an issue number with a saved concept (${conceptPath})`);
    process.exit(1);
  }
  concept = JSON.parse(fs.readFileSync(conceptPath, "utf8")) as Concept;
  console.log(`Re-rendering issue ${issueNo} from its saved concept…`);
} else {
  concept = await artDirect();
  fs.writeFileSync(path.join(coversDir, `issue-${issueNo}.concept.json`), JSON.stringify(concept, null, 2));
  console.log(`\nThis issue's cover concept: ${concept.concept}\n`);
}

try {
  if (process.env.BROWSTACK_DISABLE_IMAGE) throw new Error("Image engine disabled by BROWSTACK_DISABLE_IMAGE");
  const image = getImageProvider();
  console.log(`Handing off to ${image.name} to render…`);
  const png = await renderPassingModeration(image, concept.image_prompt_en);
  const outPath = path.join(coversDir, `issue-${issueNo}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Cover complete: ${outPath}`);
} catch (e) {
  // Restoring a past cover is attended and explicit: report the failure instead of drawing a stand-in
  if (fromConcept) {
    console.error(`Cover for issue ${issueNo} not rendered: ${String(e).slice(0, 300)}`);
    process.exit(1);
  }
  // Fallback when no image engine key is available: draw an SVG illustration directly with the subscription AI (strongest model + high effort level)
  console.log(`Image engine did not run (${String(e).slice(0, 120)}); falling back to subscription AI to draw an SVG cover…`);
  try {
    const svg = await generateSvgCover(concept);
    const outPath = path.join(coversDir, `issue-${issueNo}.svg`);
    fs.writeFileSync(outPath, svg);
    console.log(`SVG cover complete: ${outPath}`);
    console.log("(Tip: set OPENAI_API_KEY for a more refined image-engine cover, see README)");
  } catch (e2) {
    console.log(`SVG fallback also failed: ${String(e2).slice(0, 160)}`);
    console.log("This issue will reuse the most recent / default cover; publishing is unaffected.");
  }
}

async function artDirect(): Promise<Concept> {
  const db = getDb();
  const inWindow = readInWindowSql(issueWindow(), "p");
  const items = db
    .prepare(
      `SELECT p.topic, SUBSTR(p.title, 1, 80) AS title FROM pages p
        WHERE p.is_knowledge = 1 AND p.published_in IS NULL AND ${inWindow.sql} AND p.topic IS NOT NULL
        ORDER BY p.active_seconds_total DESC, p.total_duration_sec DESC LIMIT 12`,
    )
    .all(...inWindow.params) as Array<{ topic: string; title: string }>;

  if (items.length === 0) {
    console.error("No knowledge content in this issue's window to use as a cover theme; run npm run enrich first");
    process.exit(1);
  }

  const provider = getProvider();
  console.log(`${items.length} theme materials for this issue, asking ${provider.name} to serve as art director…`);

  const reply = await provider.complete({
    ...artDirectorRequest(items, resolveContentLanguage()),
    maxTokens: 2048,
  });
  const parsed = parseJsonReply<{ concept?: unknown; scene_en?: unknown } | null>(reply);
  const concept = plainLine(parsed?.concept, 600);
  const scene = parsed?.scene_en;
  if (!concept || typeof scene !== "string" || !scene.trim()) {
    throw new BadReplyError("Cover concept without a concept note or scene");
  }
  return { concept, image_prompt_en: composeCoverPrompt(scene.slice(0, 4000)) };
}

// The image model's safety filter mostly trips on real names (companies, outlets, people) or alarming
// wording pulled in from the week's headlines; rewrite once without them and retry, keeping the art direction.
async function renderPassingModeration(image: ImageProvider, prompt: string): Promise<Buffer> {
  try {
    return await image.generate(prompt);
  } catch (e) {
    if (!(e instanceof ImageModerationError)) throw e;
    console.log("The image model's safety filter rejected the prompt; rewriting it without real names and retrying once…");
    const rewritten = await getProvider().complete({
      system: "You rewrite image-generation prompts so they pass a content safety filter without losing the art direction.",
      prompt:
        "The image model's safety system rejected the prompt below. Rewrite it: replace every real company, brand, " +
        "product, publication, website and person with a generic description, and turn anything that reads as an " +
        "attack, breach, weapon, violence or alarm into a calm visual metaphor. Keep the scene, composition, palette " +
        "and the full style spec. Output only the rewritten prompt, nothing else.\n\n" +
        prompt,
      maxTokens: 2048,
    });
    return image.generate(rewritten.replace(/```/g, "").trim());
  }
}

async function generateSvgCover(c: { concept: string; image_prompt_en: string }): Promise<string> {
  // Prefer the strongest subscription model + high effort; fall back to the default model when unavailable. Drawing is slow, so allow 10 minutes.
  const artists =
    CONFIG.llm.provider === "claude-cli"
      ? [
          new ClaudeCliProvider({ model: "opus", highEffort: true, timeoutMs: 600_000 }),
          new ClaudeCliProvider({ timeoutMs: 600_000 }),
        ]
      : [getProvider()];
  let lastErr: unknown = null;
  for (const artist of artists) {
    try {
      const reply = await artist.complete({
        system:
          "You are a top vector illustrator who makes bold, flat, mid-century style posters. You will use SVG " +
          "directly as your canvas to produce one complete, refined illustration with compositional depth.",
        prompt:
          `Realize this cover concept:\n${c.concept}\n\nScene reference (for understanding, need not follow verbatim): ${c.image_prompt_en.slice(0, 800)}\n\n` +
          `Hard spec:\n` +
          `- Output exactly one complete <svg>…</svg>, no other text or code fences\n` +
          `- viewBox="0 0 1000 1500" portrait; keep the top 18% calm so a masthead can be overlaid\n` +
          `- Use only these colors: #1b4145 #122b2e #a04a2e #d09a3e #f2ddb4 #1a1c1a #6e5632 #d9c9a0\n` +
          `- Flat color fields, no gradients, no filters; a few large shapes with generous negative space, no small decorative detail\n` +
          `- Forbidden: any text/letters/numbers, <script>, <image>, <foreignObject>, external links, event attributes\n` +
          `- Build the scene from ~40–90 geometric elements (figures, furniture, light as shapes); enough is enough, do not over-elaborate`,
        maxTokens: 16384,
      });
      const start = reply.indexOf("<svg");
      const end = reply.lastIndexOf("</svg>");
      if (start === -1 || end === -1) throw new Error("No complete SVG in the reply");
      const svg = reply.slice(start, end + 6);
      if (/<script|<image|<foreignObject|xlink:href|\shref=|on[a-z]+=/i.test(svg)) {
        throw new Error("SVG contains disallowed elements or attributes");
      }
      return svg;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
