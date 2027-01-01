// The window for a scheduled run that follows an issue closed off-schedule.
//
// A live run covers the trailing 7 days. That is right when the previous issue went out a week ago, but
// after an issue was closed mid-week (say, on December 31 so the new year starts clean) the next Saturday
// would reach back over days already published and carry their dates. In that case, start where it ended.
//
// Returns the env pair src/window.ts reads, or {} to keep the ordinary trailing 7 days. The retry slots
// can push an ordinary issue to Sunday, six days before the next one, so only a clearly shorter gap counts.
const OFF_SCHEDULE_SEC = 5.5 * 86400;

export function windowAfterEarlyClose(lastSentEnd, nowSec) {
  if (!Number.isInteger(lastSentEnd)) return {};
  const gap = nowSec - lastSentEnd;
  if (gap <= 0 || gap >= OFF_SCHEDULE_SEC) return {};
  // The next second, so an issue closed at 23:59:59 is followed by one dated from the new day
  return { BROWSTACK_WINDOW_START: String(lastSentEnd + 1), BROWSTACK_WINDOW_END: String(nowSec) };
}
