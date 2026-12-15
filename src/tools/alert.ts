import path from "node:path";
import {
  ALERT_KINDS,
  alertMessage,
  loadAlertState,
  recordOk,
  recordSent,
  saveAlertState,
  shouldSendAlert,
  type AlertKind,
} from "../alert.js";
import { CONFIG } from "../config.js";

/**
 * Email side of the failure alerts, called by scripts/heartbeat.mjs and scripts/weekly.mjs next to
 * their macOS notification:
 *
 *   node dist/tools/alert.js <credentials|expiry|issue|receiver> ok              # it works again: next failure alerts at once
 *   node dist/tools/alert.js <credentials|expiry|issue|receiver> fail [detail]   # email unless already alerted recently
 *   … fail [detail] --dry-run                                                     # print the email instead of sending it
 *
 * Always exits 0: an alert that can't be sent (no SMTP password, offline) is logged, never allowed to
 * break the heartbeat or the weekly run that called it.
 */

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const [kindArg, outcome, detail] = args.filter((a) => a !== "--dry-run");
const kind = kindArg as AlertKind;

if (!ALERT_KINDS.includes(kind) || (outcome !== "ok" && outcome !== "fail")) {
  console.error(`[alert] usage: alert <${ALERT_KINDS.join("|")}> <ok|fail> [detail] [--dry-run]`);
  process.exit(0);
}

const stateFile = path.join(CONFIG.dataDir, "logs", ".alert-state.json");
const now = Math.floor(Date.now() / 1000);
const state = loadAlertState(stateFile);

if (outcome === "ok") {
  if (!dryRun) saveAlertState(stateFile, recordOk(state, kind, now));
  process.exit(0);
}

const entry = state[kind];
if (!dryRun && !shouldSendAlert(entry, now)) {
  console.log(`[alert] ${kind}: already emailed ${new Date((entry?.lastSentAt ?? 0) * 1000).toString()}, not resending yet`);
  process.exit(0);
}
const reminder = entry?.lastSentAt !== undefined && !(entry.lastOkAt !== undefined && entry.lastOkAt > entry.lastSentAt);

try {
  // Language of the reader; the lookup reads the local DB, so fall back to English if that is what broke
  let localeCode = "en";
  try {
    const { resolveContentLocale } = await import("../locale.js");
    localeCode = resolveContentLocale().code;
  } catch {
    /* keep English */
  }
  const when = new Date(now * 1000).toLocaleString(localeCode.startsWith("zh") ? "zh-TW" : "en-US", { hour12: false });
  const msg = alertMessage(kind, { localeCode, when, detail, reminder, port: CONFIG.serverPort });

  if (dryRun) {
    console.log(`To: ${CONFIG.email.to}\nSubject: ${msg.subject}\n\n${msg.text}`);
    process.exit(0);
  }
  const { createMailer } = await import("../smtp.js");
  await createMailer().sendMail({
    from: `Browstack <${CONFIG.email.from}>`,
    to: CONFIG.email.to,
    subject: msg.subject,
    text: msg.text,
  });
  saveAlertState(stateFile, recordSent(state, kind, now));
  console.log(`[alert] ${kind}: emailed ${CONFIG.email.to}`);
} catch (e) {
  console.error(`[alert] ${kind}: email not sent (${String(e).slice(0, 200)})`);
}
process.exit(0);
