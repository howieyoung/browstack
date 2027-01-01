/**
 * The issue window: the stretch of reading an issue covers, as (start, end] in unix seconds.
 *
 * Live runs (the weekly schedule, npm run send, …) cover the trailing 7 days ending now — unchanged behaviour.
 * A backfill covers an explicit PAST week, passed in by scripts/backfill.mjs through
 * BROWSTACK_WINDOW_START / BROWSTACK_WINDOW_END, so a week the pipeline missed (e.g. expired Claude
 * credentials) is published as its own issue with its own dates instead of being swallowed — or
 * silently dropped — by the next live run's trailing window.
 *
 * Every stage (enrich, cover, digest, email, preview, send) runs as a separate process and reads the
 * window from here, so one pair of env vars keeps the whole pipeline on the same week.
 */

export interface IssueWindow {
  start: number;
  end: number;
  /** true when the window was set explicitly (a past week), false for the live trailing 7 days */
  backfill: boolean;
}

export const LIVE_WINDOW_DAYS = 7;
/**
 * Hard limit for an explicit window, so two weeks are never merged into one issue. A backfilled week is held to
 * 8 days by scripts/backfill.mjs; only the first issue after an early close runs longer (scripts/live-window.mjs).
 */
export const MAX_WINDOW_DAYS = 13;

const CHROME_EPOCH_OFFSET_SEC = 11_644_473_600;

/** visits_log.visit_time is Chrome time (microseconds since 1601-01-01). */
export function toChromeTime(unixSec: number): number {
  return (unixSec + CHROME_EPOCH_OFFSET_SEC) * 1_000_000;
}

export function issueWindow(
  env: Record<string, string | undefined> = process.env,
  nowSec: number = Math.floor(Date.now() / 1000),
): IssueWindow {
  const rawStart = env.BROWSTACK_WINDOW_START;
  const rawEnd = env.BROWSTACK_WINDOW_END;
  if (rawStart === undefined && rawEnd === undefined) {
    return { start: nowSec - LIVE_WINDOW_DAYS * 86400, end: nowSec, backfill: false };
  }
  // Fail closed: a half-set or malformed window must never quietly fall back to "the last 7 days",
  // which would publish the wrong week under a backfilled issue number.
  if (rawStart === undefined || rawEnd === undefined) {
    throw new Error("BROWSTACK_WINDOW_START and BROWSTACK_WINDOW_END must be set together");
  }
  const start = Number(rawStart);
  const end = Number(rawEnd);
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new Error(`Issue window must be integer unix seconds (got start=${rawStart}, end=${rawEnd})`);
  }
  if (end <= start) throw new Error("Issue window end must be after its start");
  if (end > nowSec) throw new Error("A backfill window cannot end in the future");
  if (end - start > MAX_WINDOW_DAYS * 86400) {
    throw new Error(`An issue window covers at most ${MAX_WINDOW_DAYS} days; publish missed weeks one by one`);
  }
  return { start, end, backfill: true };
}

/**
 * SQL predicate: page `alias` was read inside the window.
 *
 * Live: `last_seen > start` — exactly the original condition (nothing after `now` exists yet).
 * Backfill: last_seen only says when a page was LAST seen, so a page revisited after the window would
 * still pass, and a page read only in a later week would leak into an earlier issue. Require an
 * actual visit (Chrome history) or extension capture inside (start, end].
 */
export function readInWindowSql(w: IssueWindow, alias = "p"): { sql: string; params: number[] } {
  if (!w.backfill) return { sql: `${alias}.last_seen > ?`, params: [w.start] };
  return {
    sql:
      `${alias}.last_seen > ? AND (` +
      `EXISTS (SELECT 1 FROM visits_log wv WHERE wv.page_id = ${alias}.id AND wv.visit_time > ? AND wv.visit_time <= ?)` +
      ` OR EXISTS (SELECT 1 FROM captures wc WHERE wc.url = ${alias}.url AND wc.captured_at > ? AND wc.captured_at <= ?))`,
    params: [w.start, toChromeTime(w.start), toChromeTime(w.end), w.start, w.end],
  };
}
