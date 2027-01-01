import assert from "node:assert/strict";
import { test } from "node:test";
import { windowAfterEarlyClose } from "../scripts/live-window.mjs";
import { issueWindow } from "../src/window.js";

const DAY = 86400;
const at = (y: number, mo: number, d: number, h: number, mi: number) =>
  Math.floor(new Date(y, mo - 1, d, h, mi).getTime() / 1000);

test("after a year-end close, the next Saturday starts on January 1", () => {
  const newYear = at(2027, 1, 1, 0, 0);
  const saturday = at(2027, 1, 2, 8, 17);
  const env = windowAfterEarlyClose(newYear - 1, saturday);
  assert.deepEqual(issueWindow(env, saturday), { start: newYear, end: saturday, backfill: true });
});

test("ordinary weeks keep the trailing 7 days, even when the last one slipped to a Sunday retry", () => {
  const now = at(2027, 1, 16, 8, 17);
  for (const end of [now - 7 * DAY, now - 7 * DAY + 3600, now - 6 * DAY, now - 6 * DAY + 600, now - 14 * DAY]) {
    assert.deepEqual(windowAfterEarlyClose(end, now), {});
  }
});

test("no sent issue, or a clock that went backwards, changes nothing", () => {
  const now = at(2027, 1, 2, 8, 17);
  assert.deepEqual(windowAfterEarlyClose(undefined, now), {});
  assert.deepEqual(windowAfterEarlyClose(now + 60, now), {});
});
