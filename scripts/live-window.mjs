// What a scheduled run does after an issue was closed off-schedule.
//
// A live run covers the trailing 7 days. That is right when the previous issue went out a week ago. After one
// was closed early (say, on December 31 so the new year starts clean) the next Saturday would either reach back
// over days already published or publish only a day or two. So wait until there is about a week to cover, then
// start where the closed issue ended: closed Thursday at midnight, the next issue runs Friday to Saturday week.
const DAY = 86400;
const WEEK = 7 * DAY;
// Less than this since the last issue ended is not yet a week's worth of reading
const MIN_SPAN = 5.5 * DAY;
// The longest wait the minimum can cause. Beyond it a week was missed, and missed weeks are backfilled one by one
const MAX_SPAN = 12.5 * DAY;
// A run this close to a week after the last one is simply on schedule
const ON_SCHEDULE = 6 * 3600;

/**
 * @param {{ week_start: number, week_end: number } | undefined} last the last sent issue
 * @param {number} nowSec
 * @returns {{ skip: boolean, env: Record<string, string> }} env is the pair src/window.ts reads; empty keeps
 *   the ordinary trailing 7 days
 */
export function planRun(last, nowSec) {
  const ordinary = { skip: false, env: {} };
  // An issue from a normal run spans exactly 7 days; only one closed at a chosen time has another length
  if (!last || last.week_end - last.week_start === WEEK) return ordinary;
  const gap = nowSec - last.week_end;
  if (gap <= 0 || gap > MAX_SPAN || Math.abs(gap - WEEK) < ON_SCHEDULE) return ordinary;
  if (gap < MIN_SPAN) return { skip: true, env: {} };
  // The next second, so an issue closed at 23:59:59 is followed by one dated from the new day
  return {
    skip: false,
    env: { BROWSTACK_WINDOW_START: String(last.week_end + 1), BROWSTACK_WINDOW_END: String(nowSec) },
  };
}
