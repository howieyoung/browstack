// Backfill a missed week as its own issue: build (enrich → cover → digest → email → preview), review, then send.
//
// When the weekly run fails (e.g. expired Claude CLI credentials), the next live run covers only the
// trailing 7 days, so the missed week would be skipped and its issue number would carry the wrong
// dates. Backfill publishes each missed week separately, oldest first, each with its own window:
//
//   npm run backfill -- --until "2026-03-07 08:17" --dry-run  # only show the window and issue number
//   npm run backfill -- --until "2026-03-07 08:17"            # build the next issue, ending at that time
//   npm run backfill -- --until "2026-03-07 08:17" --send     # send exactly what was built (seals it)
//
// The window always starts where the last SENT issue ended, so issues stay contiguous and never
// overlap; it must end in the past and span at most 8 days. Repeat once per missed week, sending
// each before building the next (sending seals it, so the next week never re-selects its items).
// --send does not rebuild: it sends the reviewed build, and refuses if that build was for another window.
// Runs src/ through tsx, like the other interactive commands — it never touches the compiled dist/
// that the LaunchAgents run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const MAX_DAYS = 8; // one week plus slack for schedule jitter; src/window.ts has the hard limit

function fail(message) {
  console.error(`[backfill] ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const untilRaw = valueOf("--until");
if (!untilRaw) fail('Usage: npm run backfill -- --until "YYYY-MM-DD HH:MM" [--send | --dry-run]');
// Local time, like every date the user sees; a bare date means 00:00 that day
const m = untilRaw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
if (!m) fail(`--until must look like "YYYY-MM-DD HH:MM" (local time), got "${untilRaw}"`);
const [, y, mo, d, hh = "0", mm = "0", ss = "0"] = m;
const until = Math.floor(new Date(+y, +mo - 1, +d, +hh, +mm, +ss).getTime() / 1000);
const now = Math.floor(Date.now() / 1000);

const Database = require("better-sqlite3");
const db = new Database(path.join(repoRoot, "data", "browstack.db"), { readonly: true });
const lastSent = db
  .prepare("SELECT number, week_end FROM issues WHERE sent_at IS NOT NULL ORDER BY number DESC LIMIT 1")
  .get();
const latest = db
  .prepare(
    `SELECT i.number, i.week_start, i.week_end, i.sent_at,
            (SELECT COUNT(*) FROM issue_items ii WHERE ii.issue_number = i.number) AS items
       FROM issues i ORDER BY i.number DESC LIMIT 1`,
  )
  .get();
db.close();

if (!lastSent) fail("No sent issue yet — nothing to continue from. Use npm run weekly for a first issue.");
const start = lastSent.week_end;
const fmt = (s) => new Date(s * 1000).toLocaleString("sv-SE").slice(0, 16);
if (until <= start) fail(`--until (${fmt(until)}) must be after the end of №${lastSent.number} (${fmt(start)})`);
if (until > now) fail(`--until (${fmt(until)}) is in the future — backfill only covers weeks that already ended`);
if (until - start > MAX_DAYS * 86400) {
  fail(
    `${fmt(start)} → ${fmt(until)} is longer than ${MAX_DAYS} days. Backfill one week at a time ` +
      `(the first one ends about 7 days after ${fmt(start)}).`,
  );
}
// The pipeline reuses the latest issue while it is unsent, otherwise opens the next number
const issueNo = latest && latest.sent_at == null ? latest.number : lastSent.number + 1;
const send = flag("--send");
console.log(`[backfill] №${issueNo}: ${fmt(start)} → ${fmt(until)}${send ? " (send the reviewed build)" : " (build only)"}`);
if (flag("--dry-run")) process.exit(0);

// Send what was reviewed, nothing else: the unsent issue must have been built for exactly this window
if (send) {
  const builtForThisWindow =
    latest && latest.sent_at == null && latest.week_start === start && latest.week_end === until && latest.items > 0;
  const emailFile = path.join(repoRoot, "out", `browstack-issue-${issueNo}.email.html`);
  if (!builtForThisWindow || !fs.existsSync(emailFile)) {
    fail(`№${issueNo} has no build for ${fmt(start)} → ${fmt(until)} yet. Run the same command without --send first.`);
  }
}

const env = { ...process.env, BROWSTACK_WINDOW_START: String(start), BROWSTACK_WINDOW_END: String(until) };

// Attended run: every stage is strict — a failure stops here so it can be fixed and rerun
// (rerunning before --send is safe: it rebuilds the same issue). No silent fallbacks to another issue's cover.
function run(label, entry, entryArgs = []) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, ["--import", "tsx", path.join(repoRoot, "src", entry), ...entryArgs], {
    stdio: "inherit",
    cwd: repoRoot,
    env,
  });
  if (result.status !== 0) fail(`${label} failed (exit ${result.status}); №${issueNo} was not sent`);
}

if (send) {
  run("send", "render/send.ts");
  console.log(`\n[backfill] №${issueNo} sent and sealed. Next: backfill the following week, or let the schedule resume.`);
} else {
  run("enrich", "cli.ts", ["enrich"]);
  run("cover", "render/cover.ts");
  run("digest", "render/digest.ts");
  run("email", "render/email.ts");
  run("preview", "render/preview.ts");
  console.log(
    `\n[backfill] №${issueNo} built, not sent. Review out/browstack-issue-${issueNo}.html, then rerun with --send.`,
  );
}
