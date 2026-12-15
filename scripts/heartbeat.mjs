// Daily Claude CLI sign-in check: a tiny call confirms the CLI still answers, and the sign-in's own expiry
// date is checked so there is a week's notice before it runs out (daily use does not extend it). Alerts are
// a Notification Center banner every day, plus an email (dist/tools/alert.js: once, then at most every 6 days).
//
// Harmless for non-CLI users: silently skips if claude isn't installed; and if it never once succeeded (meaning the user is on an API key,
// never uses the CLI) it won't alert either — only genuine credential decay bothers you.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isUsageLimit, loginWarningDue, parseLoginExpiry } from "./claude-login.mjs";
import { probeHealth } from "./probe-health.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const okMarker = path.join(repoRoot, "data", "logs", ".heartbeat-was-ok");
const stamp = new Date().toString();

function notify(message) {
  try {
    spawnSync("osascript", [
      "-e",
      `display notification ${JSON.stringify(message)} with title "Browstack" sound name "Basso"`,
    ]);
  } catch {
    /* a failed notification doesn't affect the check */
  }
}

// Email side of an alert, in parallel with the notification. alert.js keeps its own state so a daily
// failure doesn't become a daily email, and an "ok" re-arms it. Not built yet → the notification still fires.
function emailAlert(kind, outcome, detail = "") {
  const entry = path.join(repoRoot, "dist", "tools", "alert.js");
  if (!fs.existsSync(entry)) return;
  spawnSync(process.execPath, [entry, kind, outcome, ...(detail ? [detail] : [])], {
    stdio: "inherit",
    cwd: repoRoot,
    timeout: 60_000,
  });
}

// Receiver health check: if the resident serve agent is installed but 127.0.0.1:8787 is unreachable → the extension can only queue its captures (bounded); alert that day.
// Users without the serve agent aren't checked (avoids daily false alarms for manual-only users).
const servePlist = path.join(home(), "Library", "LaunchAgents", "com.browstack.serve.plist");
if (fs.existsSync(servePlist)) {
  // The port is tied to SHARED.serverPort in src/shared/settings.ts (both 8787); if you change the port there, change it here too.
  const health = await probeHealth("http://127.0.0.1:8787/health");
  if (health.ok && health.attempt > 1) {
    console.log(`[heartbeat] ${stamp} — receiver answered on attempt ${health.attempt} (before that: ${health.reason}), no alert`);
  }
  if (!health.ok) {
    console.error(
      `[heartbeat] ${stamp} — receiver service 127.0.0.1:8787 not responding (${health.attempt} attempts, last: ${health.reason})`,
    );
    notify("Receiver service is not responding — reading signals are queued until it is back. Check data/logs/serve.log");
    emailAlert("receiver", "fail", health.reason);
  } else {
    emailAlert("receiver", "ok");
  }
}

function home() {
  return process.env.HOME || "";
}

// No claude CLI (user is on the Anthropic API) → no sign-in to check, exit silently
const which = spawnSync("which", ["claude"], { encoding: "utf8" });
if (which.status !== 0) {
  console.log(`[heartbeat] ${stamp} — claude CLI not installed, skipping`);
  process.exit(0);
}

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (
    key === "ANTHROPIC_BASE_URL" ||
    key === "CLAUDECODE" ||
    key === "CLAUDE_AGENT_SDK_VERSION" ||
    key === "CLAUDE_EFFORT" ||
    key.startsWith("CLAUDE_CODE_")
  ) {
    delete env[key];
  }
}

// Warn while the sign-in still works. Both channels, like every alert; signing in again moves the date and re-arms it.
function checkLoginExpiry() {
  const status = spawnSync("claude", ["auth", "status", "--json"], { env, input: "", encoding: "utf8", timeout: 30_000 });
  const expiry = parseLoginExpiry(status.stdout);
  if (expiry === null) return; // API key, older CLI or changed format: nothing to go by
  if (!loginWarningDue(expiry, Math.floor(Date.now() / 1000))) {
    emailAlert("expiry", "ok");
    return;
  }
  const when = new Date(expiry * 1000).toLocaleString("sv-SE").slice(0, 16); // local time, YYYY-MM-DD HH:MM
  console.log(`[heartbeat] ${stamp} — Claude CLI sign-in expires ${when}`);
  notify(`Claude CLI sign-in expires ${when} — run claude /login before then, otherwise auto-publish will fail`);
  emailAlert("expiry", "fail", when);
}

// Same flags as the pipeline's own calls (ISOLATION_ARGS in src/llm/claudeCli.ts): a CLI that can't run them is
// noticed today rather than on publishing day, and the check doesn't load the user's CLAUDE.md and tools every day.
const result = spawnSync("claude", ["-p", "--tools", "", "--strict-mcp-config", "--safe-mode"], {
  input: "reply ok",
  env,
  encoding: "utf8",
  timeout: 120_000,
});

const failed = result.status !== 0 || !result.stdout?.trim();
if (!failed) {
  fs.mkdirSync(path.dirname(okMarker), { recursive: true });
  fs.writeFileSync(okMarker, stamp);
  console.log(`[heartbeat] ${stamp} — ok`);
  emailAlert("credentials", "ok");
  checkLoginExpiry();
  process.exit(0);
}

const cliError = (result.stderr || result.stdout || "").slice(0, 160);

// Out of quota, not signed out: say so in a banner and leave it there (no email). If it ever lasts into the
// weekly run, that run's own "issue not sent" alert covers it.
if (isUsageLimit(cliError)) {
  const limit = cliError.replace(/\s+/g, " ").trim();
  console.log(`[heartbeat] ${stamp} — Claude usage limit, sign-in is fine: ${limit}`);
  if (fs.existsSync(okMarker)) notify(`${limit} — it lifts by itself, no need to sign in again`);
  emailAlert("credentials", "ok");
  checkLoginExpiry();
  process.exit(0);
}

console.error(`[heartbeat] ${stamp} — Claude CLI credential error: ${cliError}`);
// Only alert if it once succeeded — never having succeeded means the user doesn't use the CLI provider at all, so don't bother them
if (fs.existsSync(okMarker)) {
  notify("Claude CLI credentials have expired — run claude /login in your terminal, otherwise Saturday auto-publish will fail");
  emailAlert("credentials", "fail", cliError);
}
process.exit(1);
