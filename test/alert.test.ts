import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  alertMessage,
  loadAlertState,
  recordOk,
  recordSent,
  REMIND_AFTER_SEC,
  saveAlertState,
  shouldSendAlert,
  type AlertKind,
  type AlertState,
} from "../src/alert.js";
import { loginWarningDue } from "../scripts/claude-login.mjs";

/**
 * The email alert exists because a notification banner was missed for 15 days. It must reach the
 * reader once per problem, keep reminding while the problem lasts, and never turn into a daily flood.
 */

const DAY = 86400;
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

// Drive a sequence of ok/fail events through the policy; returns the times an email went out
function replay(kind: AlertKind, events: Array<[number, "ok" | "fail"]>): number[] {
  let state: AlertState = {};
  const sent: number[] = [];
  for (const [t, outcome] of events) {
    if (outcome === "ok") state = recordOk(state, kind, t);
    else if (shouldSendAlert(state[kind], t)) {
      sent.push(t);
      state = recordSent(state, kind, t);
    }
  }
  return sent;
}

test("the first failure emails; the same problem the next day does not", () => {
  const t = at("2026-03-01T09:37:00Z");
  assert.deepEqual(replay("credentials", [[t, "fail"], [t + DAY, "fail"], [t + 2 * DAY, "fail"]]), [t]);
});

test("a recovery re-arms the alert, so a new outage emails right away", () => {
  const t = at("2026-02-01T09:37:00Z");
  const events: Array<[number, "ok" | "fail"]> = [[t, "fail"], [t + DAY, "ok"], [t + 2 * DAY, "fail"]];
  assert.deepEqual(replay("credentials", events), [t, t + 2 * DAY]);
});

test("while it stays broken, a reminder goes out every 6 days", () => {
  const t = at("2026-03-01T09:37:00Z");
  const daily = Array.from({ length: 13 }, (_, i): [number, "fail"] => [t + i * DAY, "fail"]);
  assert.deepEqual(replay("credentials", daily), [t, t + 6 * DAY, t + 12 * DAY]);
  assert.ok(REMIND_AFTER_SEC > 5 * DAY && REMIND_AFTER_SEC <= 6 * DAY);
});

test("a sign-in about to expire: one email a week ahead, one within the last day", () => {
  // Daily check at 09:37, a few seconds early or late each day; the sign-in runs out on day 7 at 21:31
  const expiry = at("2026-03-29T21:31:00Z");
  const jitter = [5, 2, 6, 1, 4, 3, 0, 2, 5];
  const checks = jitter.map((j, i) => at("2026-03-21T09:37:00Z") + i * DAY + j);
  const events = checks.map((t): [number, "ok" | "fail"] => [t, loginWarningDue(expiry, t) ? "fail" : "ok"]);
  const sent = replay("expiry", events);
  assert.equal(sent.length, 2);
  assert.ok(expiry - sent[0]! > 6 * DAY);
  assert.ok(expiry - sent[1]! > 0 && expiry - sent[1]! < DAY);
});

test("signing in again re-arms the expiry warning for next time", () => {
  const t = at("2026-03-23T09:37:00Z");
  assert.deepEqual(replay("expiry", [[t, "fail"], [t + DAY, "ok"], [t + 2 * DAY, "fail"]]), [t, t + 2 * DAY]);
});

test("a two-week outage: 5 emails instead of 21 silent banners", () => {
  // Synthetic outage: the heartbeat fails daily for 15 days
  const heartbeat = Array.from({ length: 15 }, (_, i): [number, "fail"] => [at("2026-03-01T09:37:00Z") + i * DAY, "fail"]);
  assert.equal(replay("credentials", heartbeat).length, 3); // day 0, day 6, day 12

  // …and the weekly run fails in all three slots (Sat, Sat retry, Sun catch-up), two weeks running
  const slots = [
    "2026-03-07T08:17:00Z",
    "2026-03-07T20:17:00Z",
    "2026-03-08T08:17:00Z",
    "2026-03-14T08:17:00Z",
    "2026-03-14T20:17:00Z",
    "2026-03-15T08:17:00Z",
  ].map((iso): [number, "fail"] => [at(iso), "fail"]);
  // One per missed Saturday — the second Saturday is 7 days later, past the 6-day reminder
  assert.deepEqual(replay("issue", slots), [at("2026-03-07T08:17:00Z"), at("2026-03-14T08:17:00Z")]);
});

test("a failed slot rescued by its retry doesn't silence next week's failure", () => {
  const sat = at("2026-03-21T08:17:00Z");
  const events: Array<[number, "ok" | "fail"]> = [
    [sat, "fail"],
    [sat + 12 * 3600, "ok"], // same-day retry shipped the issue
    [sat + 7 * DAY, "fail"],
  ];
  assert.deepEqual(replay("issue", events), [sat, sat + 7 * DAY]);
});

test("kinds are tracked independently", () => {
  let state: AlertState = recordSent({}, "credentials", 1000);
  assert.equal(shouldSendAlert(state.credentials, 1000 + DAY), false);
  assert.equal(shouldSendAlert(state.receiver, 1000 + DAY), true);
  state = recordOk(state, "receiver", 2000);
  assert.equal(state.credentials?.lastSentAt, 1000);
});

test("state survives a round trip, and a corrupt file means alert rather than stay silent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browstack-alert-"));
  const file = path.join(dir, "logs", ".alert-state.json");
  saveAlertState(file, recordSent({}, "issue", 42));
  assert.deepEqual(loadAlertState(file), { issue: { lastSentAt: 42 } });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(file, "{not json");
  assert.deepEqual(loadAlertState(file), {});
  assert.equal(shouldSendAlert(loadAlertState(file).issue, 100), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("messages carry the fix, in the reader's language, with English as the fallback", () => {
  const base = { when: "2026/03/01 09:37", reminder: false, port: 8787 };
  const zh = alertMessage("credentials", { ...base, localeCode: "zh-TW", detail: "OAuth session expired" });
  assert.match(zh.subject, /Claude CLI/);
  assert.match(zh.text, /claude \/login/);
  assert.match(zh.text, /OAuth session expired/);

  const ja = alertMessage("issue", { ...base, localeCode: "ja", detail: "enrich" });
  assert.match(ja.subject, /this week's issue wasn't sent/);
  assert.match(ja.text, /"enrich" stage/);
  assert.match(ja.text, /npm run backfill/);

  for (const localeCode of ["zh-TW", "en"]) {
    const expiry = alertMessage("expiry", { ...base, localeCode, detail: "2026-03-29 21:31" });
    assert.match(expiry.subject, /2026-03-29 21:31/);
    assert.match(expiry.text, /claude \/login/);
  }

  const receiver = alertMessage("receiver", { ...base, localeCode: "en" });
  assert.match(receiver.text, /127\.0\.0\.1:8787/);
  assert.match(receiver.text, /kickstart/);

  const reminder = alertMessage("credentials", { ...base, localeCode: "en", reminder: true });
  assert.match(reminder.subject, /reminder/i);
});

test("a long multi-line error is cut to one short line", () => {
  const detail = "line one\nline two\n" + "x".repeat(500);
  const msg = alertMessage("credentials", { localeCode: "en", when: "now", detail, reminder: false, port: 8787 });
  const errorLine = msg.text.split("\n").find((l) => l.startsWith("Error: "))!;
  assert.ok(errorLine.length <= "Error: ".length + 200);
  assert.ok(errorLine.includes("line one line two"));
});
