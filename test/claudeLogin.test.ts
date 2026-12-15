import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isUsageLimit, loginWarningDue, parseLoginExpiry } from "../scripts/claude-login.mjs";

/**
 * The Claude CLI sign-in runs out on a fixed date, and once it has, weekly issues stop. The heartbeat
 * must say so while there is still time — and must not cry "signed out" when the quota is merely used up.
 */

const DAY = 86400;
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const EXPIRY = "2026-03-29T13:31:17.806Z";

test("reads the expiry date and ignores everything else", () => {
  assert.equal(parseLoginExpiry(JSON.stringify({ loggedIn: true, email: "you@example.com", loginExpiresAt: EXPIRY })), at(EXPIRY));
});

test("nothing to go by is not an error: API key, older CLI, changed format", () => {
  for (const out of [undefined, "", "unknown command 'auth'", "null", "{}", '{"loginExpiresAt":null}', '{"loginExpiresAt":"soon"}']) {
    assert.equal(parseLoginExpiry(out as string), null, String(out));
  }
});

test("warns during the last week only", () => {
  const expiry = at(EXPIRY);
  assert.equal(loginWarningDue(expiry, expiry - 8 * DAY), false);
  assert.equal(loginWarningDue(expiry, expiry - 7 * DAY), true);
  assert.equal(loginWarningDue(expiry, expiry - 60), true);
  assert.equal(loginWarningDue(expiry, expiry), false); // expired: the failed sign-in raises its own alert
  assert.equal(loginWarningDue(null, expiry), false);
});

test("a used-up quota is told apart from a broken sign-in", () => {
  assert.ok(isUsageLimit("You've hit your weekly limit · resets Mar 27 at 1pm (Asia/Taipei)"));
  assert.ok(isUsageLimit("You've hit your limit · resets 3pm"));
  assert.ok(!isUsageLimit("Failed to authenticate: OAuth session expired and could not be refreshed"));
  assert.ok(!isUsageLimit("Your organization has disabled Claude subscription access for Claude Code"));
  assert.ok(!isUsageLimit(""));
});

// ---- The real heartbeat script, in a throwaway install with stand-ins for claude, the notification and the email ----

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "browstack-heartbeat-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function heartbeat(name: string, claude: { reply?: string; error?: string; status?: string }) {
  const root = path.join(tmp, name);
  const bin = path.join(root, "bin");
  for (const d of [bin, "scripts", "dist/tools", "data/logs"].map((d) => path.resolve(root, d))) fs.mkdirSync(d, { recursive: true });
  for (const f of ["heartbeat.mjs", "claude-login.mjs", "probe-health.mjs"]) fs.copyFileSync(path.join(scripts, f), path.join(root, "scripts", f));
  fs.writeFileSync(path.join(root, "data/logs/.heartbeat-was-ok"), "earlier"); // this install has worked before
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  const calls = path.join(root, "calls.log");
  fs.writeFileSync(
    path.join(root, "dist/tools/alert.js"),
    `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(calls)}, "email " + process.argv.slice(2).join(" ") + "\\n");`,
  );
  const exe = (file: string, body: string) => fs.writeFileSync(path.join(bin, file), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  exe("osascript", `printf 'banner %s\\n' "$2" >> ${q(calls)}`);
  exe(
    "claude",
    `if [ "$1" = auth ]; then printf '%s' ${q(claude.status ?? "{}")}; exit 0; fi\n` +
      (claude.error ? `echo ${q(claude.error)}; exit 1` : `echo ${q(claude.reply ?? "ok")}`),
  );
  const run = spawnSync(process.execPath, [path.join(root, "scripts/heartbeat.mjs")], {
    encoding: "utf8",
    env: { HOME: root, PATH: `${bin}:/usr/bin:/bin` }, // no LaunchAgent in this HOME → the receiver check is skipped
  });
  const log = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : [];
  return {
    exit: run.status,
    out: run.stdout + run.stderr,
    banners: log.filter((l) => l.startsWith("banner ")),
    emails: log.filter((l) => l.startsWith("email ")).map((l) => l.slice(6)),
  };
}

const expiresIn = (days: number) =>
  JSON.stringify({ loggedIn: true, email: "you@example.com", loginExpiresAt: new Date(Date.now() + days * DAY * 1000).toISOString() });

test("heartbeat: sign-in good for weeks → silent", () => {
  const r = heartbeat("fresh", { status: expiresIn(20) });
  assert.deepEqual([r.exit, r.banners, r.emails], [0, [], ["credentials ok", "expiry ok"]]);
});

test("heartbeat: expiring this week → banner and email, with the date, while it still works", () => {
  const r = heartbeat("expiring", { status: expiresIn(3) });
  assert.equal(r.exit, 0);
  assert.equal(r.banners.length, 1);
  assert.match(r.banners[0]!, /sign-in expires \d{4}-\d\d-\d\d \d\d:\d\d — run claude \/login/);
  assert.match(r.emails[1]!, /^expiry fail \d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.ok(!r.out.includes("you@example.com")); // the account's details never reach the log
});

test("heartbeat: quota used up → one accurate banner, no failure email", () => {
  const r = heartbeat("quota", { error: "You've hit your weekly limit · resets 1pm (Asia/Taipei)", status: expiresIn(20) });
  assert.equal(r.exit, 0);
  assert.equal(r.banners.length, 1);
  assert.match(r.banners[0]!, /hit your weekly limit .* no need to sign in again/);
  assert.deepEqual(r.emails, ["credentials ok", "expiry ok"]);
});

test("heartbeat: sign-in really expired → the credentials alert, as before", () => {
  const r = heartbeat("expired", { error: "Failed to authenticate: OAuth session expired and could not be refreshed" });
  assert.equal(r.exit, 1);
  assert.match(r.banners[0]!, /credentials have expired/);
  assert.equal(r.emails.length, 1);
  assert.match(r.emails[0]!, /^credentials fail Failed to authenticate/);
});

test("heartbeat: a CLI without `auth status` still passes", () => {
  const r = heartbeat("old-cli", { status: "unknown command" });
  assert.deepEqual([r.exit, r.banners, r.emails], [0, [], ["credentials ok"]]);
});
