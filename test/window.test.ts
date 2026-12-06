import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { issueWindow, readInWindowSql, toChromeTime, type IssueWindow } from "../src/window.js";

/**
 * A missed week must come back as its OWN issue. These assertions lock the two properties that matter:
 * the live window is exactly what it always was (trailing 7 days, `last_seen > start`), and a backfill
 * window counts only reading that happened inside it — never a page that was merely revisited later,
 * and never a page first read in a later week.
 */

const DAY = 86400;
const NOW = 1_796_600_000;

test("live window is the trailing 7 days, unchanged", () => {
  const w = issueWindow({}, NOW);
  assert.deepEqual(w, { start: NOW - 7 * DAY, end: NOW, backfill: false });
  // Byte-for-byte the predicate the pipeline used before windows existed
  assert.deepEqual(readInWindowSql(w), { sql: "p.last_seen > ?", params: [NOW - 7 * DAY] });
});

test("backfill window comes from the env pair", () => {
  const env = { BROWSTACK_WINDOW_START: String(NOW - 9 * DAY), BROWSTACK_WINDOW_END: String(NOW - 2 * DAY) };
  assert.deepEqual(issueWindow(env, NOW), { start: NOW - 9 * DAY, end: NOW - 2 * DAY, backfill: true });
});

test("a malformed backfill window fails closed instead of falling back to the last 7 days", () => {
  const bad: Array<Record<string, string>> = [
    { BROWSTACK_WINDOW_START: String(NOW - 7 * DAY) }, // half-set
    { BROWSTACK_WINDOW_END: String(NOW) }, // half-set
    { BROWSTACK_WINDOW_START: "yesterday", BROWSTACK_WINDOW_END: String(NOW) }, // not a number
    { BROWSTACK_WINDOW_START: String(NOW - DAY), BROWSTACK_WINDOW_END: String(NOW - DAY) }, // empty
    { BROWSTACK_WINDOW_START: String(NOW - DAY), BROWSTACK_WINDOW_END: String(NOW + DAY) }, // future
    { BROWSTACK_WINDOW_START: String(NOW - 15 * DAY), BROWSTACK_WINDOW_END: String(NOW - DAY) }, // two weeks merged
  ];
  for (const env of bad) assert.throws(() => issueWindow(env, NOW), undefined, JSON.stringify(env));
});

// Two consecutive missed weeks
const W1: IssueWindow = { start: NOW - 16 * DAY, end: NOW - 9 * DAY, backfill: true };
const W2: IssueWindow = { start: W1.end, end: NOW - 2 * DAY, backfill: true };

function fixture() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE pages (id INTEGER PRIMARY KEY, url TEXT UNIQUE NOT NULL, last_seen INTEGER NOT NULL);
    CREATE TABLE visits_log (id INTEGER PRIMARY KEY, page_id INTEGER NOT NULL, visit_time INTEGER NOT NULL);
    CREATE TABLE captures (id INTEGER PRIMARY KEY, url TEXT NOT NULL, captured_at INTEGER NOT NULL);
  `);
  const page = (id: number, url: string, visits: number[], captures: number[] = []) => {
    const lastSeen = Math.max(...visits, ...captures);
    db.prepare("INSERT INTO pages (id, url, last_seen) VALUES (?, ?, ?)").run(id, url, lastSeen);
    for (const t of visits) db.prepare("INSERT INTO visits_log (page_id, visit_time) VALUES (?, ?)").run(id, toChromeTime(t));
    for (const t of captures) db.prepare("INSERT INTO captures (url, captured_at) VALUES (?, ?)").run(url, t);
  };
  page(1, "https://a.example/only-week-1", [W1.start + DAY]);
  page(2, "https://a.example/week-1-revisited-later", [W1.start + 2 * DAY, NOW - DAY]);
  page(3, "https://a.example/only-week-2", [W2.start + DAY]);
  page(4, "https://a.example/extension-capture-only", [], [W1.start + 3 * DAY]);
  page(5, "https://a.example/at-the-boundary", [W1.end]); // (start, end]: belongs to week 1 only
  return db;
}

const idsIn = (db: Database.Database, w: IssueWindow) => {
  const q = readInWindowSql(w, "p");
  return (db.prepare(`SELECT p.id FROM pages p WHERE ${q.sql} ORDER BY p.id`).all(...q.params) as Array<{ id: number }>).map(
    (r) => r.id,
  );
};

test("a backfilled week counts only reading inside it", () => {
  const db = fixture();
  assert.deepEqual(idsIn(db, W1), [1, 2, 4, 5]);
  assert.deepEqual(idsIn(db, W2), [3]);
});

test("the two weeks never share a page, and together cover all of them", () => {
  const db = fixture();
  const a = idsIn(db, W1);
  const b = idsIn(db, W2);
  assert.equal(a.filter((id) => b.includes(id)).length, 0);
  assert.deepEqual([...a, ...b].sort(), [1, 2, 3, 4, 5]);
});
