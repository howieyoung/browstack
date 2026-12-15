import { stripInvisible } from "./untrusted.js";

/**
 * Checks on what the LLM answers. Its input contains web text, so a reply can be steered by a page:
 * take only the fields that were asked for, only for the items that were submitted, at the size they
 * should be. Anything else is dropped rather than repaired.
 */

/** A reply that isn't usable (not JSON, wrong shape). Unlike a failed call, it concerns only the items in it. */
export class BadReplyError extends Error {}

// Well above what the prompts ask for (the longest real ones are about a third of this), so only runaway text is cut
export const MAX_LEN = { topic: 40, bullet: 240, takeaway: 200, context: 240 } as const;
const MAX_BULLETS = 3;

// LLM replies often wrap output in a ```json fence; extract the first JSON value
export function parseJsonReply<T>(reply: string): T {
  const cleaned = reply.replace(/```(?:json)?/g, "").trim();
  const start = cleaned.search(/[[{]/);
  if (start === -1) throw new BadReplyError(`No JSON found in the reply: ${cleaned.slice(0, 120)}`);
  try {
    return JSON.parse(cleaned.slice(start)) as T;
  } catch (e) {
    throw new BadReplyError(`Invalid JSON in the reply: ${String(e).slice(0, 120)}`);
  }
}

/**
 * One line of plain text, or null when there is nothing usable. URLs are removed: no field asks for one, and
 * mail clients turn them into links — the only links in an issue are the pages the reader actually visited.
 */
export function plainLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = stripInvisible(value)
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  if (!line) return null;
  const chars = [...line]; // by code point, so a cut never splits an emoji or a rare character
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** The reply's entries for the ids that were submitted: first answer wins, unknown and repeated ids are ignored. */
export function entriesFor(reply: string, ids: Iterable<number>): Map<number, Record<string, unknown>> {
  const parsed = parseJsonReply<unknown>(reply);
  if (!Array.isArray(parsed)) throw new BadReplyError("Expected a JSON array in the reply");
  const wanted = new Set(ids);
  const entries = new Map<number, Record<string, unknown>>();
  for (const item of parsed as unknown[]) {
    if (item === null || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const id = Number(entry.id);
    if (wanted.has(id) && !entries.has(id)) entries.set(id, entry);
  }
  return entries;
}

export interface ArticleSummary {
  bullets: string[];
  takeaway: string;
}

/** An article's summary, or "injection" when the model reports that the text tries to instruct it. */
export function readArticleSummary(reply: string): ArticleSummary | "injection" {
  const parsed = parseJsonReply<unknown>(reply);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BadReplyError("Expected a JSON object in the reply");
  }
  const r = parsed as Record<string, unknown>;
  if (r.injection === true) return "injection";
  const bullets = (Array.isArray(r.bullets) ? (r.bullets as unknown[]) : [])
    .map((b) => plainLine(b, MAX_LEN.bullet))
    .filter((b): b is string => b !== null)
    .slice(0, MAX_BULLETS);
  const takeaway = plainLine(r.takeaway, MAX_LEN.takeaway);
  if (bullets.length === 0 || !takeaway) throw new BadReplyError("Summary without bullets or takeaway");
  return { bullets, takeaway };
}
