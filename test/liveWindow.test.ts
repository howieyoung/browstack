import assert from "node:assert/strict";
import { test } from "node:test";
import { planRun } from "../scripts/live-window.mjs";
import { issueWindow } from "../src/window.js";

const DAY = 86400;
const WEEK = 7 * DAY;
const at = (y: number, mo: number, d: number, h: number, mi: number) =>
  Math.floor(new Date(y, mo - 1, d, h, mi).getTime() / 1000);
const ORDINARY = { skip: false, env: {} };

const newYear = at(2027, 1, 1, 0, 0);
const yearEnd = { week_start: at(2026, 12, 26, 9, 0), week_end: newYear - 1 };

test("after a year-end close, that weekend's three slots are skipped", () => {
  for (const slot of [at(2027, 1, 2, 8, 17), at(2027, 1, 2, 20, 17), at(2027, 1, 3, 8, 17)]) {
    assert.deepEqual(planRun(yearEnd, slot), { skip: true, env: {} });
  }
});

test("the first issue of the year then runs from January 1, retry slots included", () => {
  for (const slot of [at(2027, 1, 9, 8, 17), at(2027, 1, 9, 20, 17), at(2027, 1, 10, 8, 17)]) {
    const { skip, env } = planRun(yearEnd, slot);
    assert.equal(skip, false);
    assert.deepEqual(issueWindow(env, slot), { start: newYear, end: slot, backfill: true });
  }
});

test("the week after that is an ordinary trailing 7 days again", () => {
  const first = { week_start: newYear, week_end: at(2027, 1, 9, 8, 17) };
  assert.deepEqual(planRun(first, at(2027, 1, 16, 8, 17)), ORDINARY);
});

test("wherever in the week an issue is closed, no day is lost and no window is refused", () => {
  for (let day = 2; day <= 8; day++) {
    const closed = { week_start: at(2027, 1, day, 0, 0) - 3 * DAY, week_end: at(2027, 1, day, 0, 0) - 1 };
    const slots = [9, 16].flatMap((d) => [at(2027, 1, d, 8, 17), at(2027, 1, d, 20, 17), at(2027, 1, d + 1, 8, 17)]);
    const slot = slots.find((s) => !planRun(closed, s).skip)!;
    const w = issueWindow(planRun(closed, slot).env, slot);
    assert.ok(w.start <= closed.week_end + 1, `closed before January ${day}`);
  }
});

test("after an ordinary issue nothing changes: late runs, missed weeks, and manual runs", () => {
  const now = at(2027, 1, 16, 8, 17);
  for (const end of [now - WEEK, now - WEEK + 3600, now - 6 * DAY, now - 8 * DAY, now - 14 * DAY, now - 2 * DAY]) {
    assert.deepEqual(planRun({ week_start: end - WEEK, week_end: end }, now), ORDINARY);
  }
});

test("no sent issue, a clock that went backwards, or a missed week falls back to the ordinary window", () => {
  const now = at(2027, 1, 16, 8, 17);
  assert.deepEqual(planRun(undefined, now), ORDINARY);
  assert.deepEqual(planRun({ week_start: now - DAY, week_end: now + 60 }, now), ORDINARY);
  assert.deepEqual(planRun(yearEnd, now), ORDINARY);
});
