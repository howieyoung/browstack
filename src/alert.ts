import fs from "node:fs";
import path from "node:path";

/**
 * Failure alerts by email, sent IN ADDITION to the macOS notification (which keeps firing as before).
 * A notification banner is easy to miss: in the 2026-11 outage the heartbeat raised the same banner
 * for 15 days straight and two issues were lost. Email is the channel the reader actually reads —
 * the issues themselves arrive there.
 *
 * No flooding: one email when something breaks, then at most one reminder every 6 days while it stays
 * broken (so each missed Saturday gets one), and a recovery starts the count over.
 * Alerts carry only the failure kind, the time and the fix — never any browsing data — and never
 * depend on the LLM, which is often the thing that broke.
 */

/** "expiry" is the one early warning: the sign-in still works but runs out within a week. */
export type AlertKind = "credentials" | "expiry" | "issue" | "receiver";
export const ALERT_KINDS: readonly AlertKind[] = ["credentials", "expiry", "issue", "receiver"];

export interface AlertEntry {
  lastSentAt?: number;
  lastOkAt?: number;
}
export type AlertState = Partial<Record<AlertKind, AlertEntry>>;

/**
 * 6 days, not 7: the weekly slot recurs every 7 days give or take seconds, and its reminder must not slip a week.
 * The hour off absorbs the same jitter in the daily check, so day 6 really is day 6 — for a sign-in warned about
 * a week ahead, that is the last reminder before it expires.
 */
export const REMIND_AFTER_SEC = 6 * 86400 - 3600;

export function shouldSendAlert(entry: AlertEntry | undefined, nowSec: number): boolean {
  if (entry?.lastSentAt === undefined) return true; // first failure ever
  if (entry.lastOkAt !== undefined && entry.lastOkAt > entry.lastSentAt) return true; // recovered since → a new outage
  return nowSec - entry.lastSentAt >= REMIND_AFTER_SEC; // still broken: periodic reminder
}

export function recordOk(state: AlertState, kind: AlertKind, nowSec: number): AlertState {
  return { ...state, [kind]: { ...state[kind], lastOkAt: nowSec } };
}

export function recordSent(state: AlertState, kind: AlertKind, nowSec: number): AlertState {
  return { ...state, [kind]: { ...state[kind], lastSentAt: nowSec } };
}

export function loadAlertState(file: string): AlertState {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as AlertState) : {};
  } catch {
    return {}; // missing or corrupt: worst case one extra email, never a missed one
  }
}

export function saveAlertState(file: string, state: AlertState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export interface AlertMessage {
  subject: string;
  text: string;
}

interface AlertContext {
  when: string; // already formatted for the reader
  detail: string; // e.g. the CLI error or the failed stage; never browsing data
  reminder: boolean;
  port: number;
}

type AlertTexts = Record<AlertKind, (c: AlertContext) => AlertMessage>;

const zhTW: AlertTexts = {
  credentials: (c) => ({
    subject: c.reminder
      ? "Browstack 提醒：Claude CLI 登入仍然失效，出刊會失敗"
      : "Browstack：Claude CLI 登入已失效，下次出刊會失敗",
    text:
      `Browstack 的每日檢查發現 Claude CLI 無法登入（${c.when}）。\n` +
      (c.detail ? `錯誤訊息：${c.detail}\n` : "") +
      `\n修好之前，每週的自動出刊都會失敗。修復方式：\n` +
      `1. 在終端機執行：claude /login\n` +
      `2. 確認：echo hi | claude -p 有回應\n` +
      `3. 已經錯過出刊的話：執行 npm run weekly 立即補出本週；錯過一週以上，依 AGENTS.md 用 npm run backfill 逐週補刊。\n`,
  }),
  expiry: (c) => ({
    subject: c.reminder
      ? `Browstack 提醒：Claude 登入即將到期（${c.detail}）`
      : `Browstack：Claude 登入將在 ${c.detail} 到期`,
    text:
      `Claude CLI 的登入會在 ${c.detail} 到期。現在一切正常，但到期後每週的自動出刊會失敗，每天的檢查也沒辦法幫你延長。\n\n` +
      `請在到期前重新登入：\n` +
      `1. 在終端機執行：claude /login\n` +
      `2. 執行 claude auth status，確認 loginExpiresAt 已經往後延\n`,
  }),
  issue: (c) => ({
    subject: c.reminder ? "Browstack 提醒：本週刊號又沒有寄出" : "Browstack：本週刊號沒有寄出",
    text:
      `本週的自動出刊在「${c.detail || "未知"}」階段失敗（${c.when}），這一期還沒有寄出。\n` +
      `最常見的原因是 Claude CLI 登入失效（在終端機執行 claude /login）。詳細紀錄在 data/logs/weekly.log。\n\n` +
      `排程還有後續的重試時段會自動再試；修好之後也可以直接執行 npm run weekly 立即出刊。\n` +
      `如果已經錯過一週以上，依 AGENTS.md 用 npm run backfill 逐週補刊，避免兩週被併成一期。\n`,
  }),
  receiver: (c) => ({
    subject: c.reminder ? "Browstack 提醒：本機接收服務仍沒有回應" : "Browstack：本機接收服務沒有回應",
    text:
      `每日檢查連續試了幾次，127.0.0.1:${c.port} 的接收服務都沒有回應（${c.when}）。\n` +
      (c.detail ? `錯誤訊息：${c.detail}\n` : "") +
      `瀏覽器擴充套件會先把閱讀紀錄排隊存在本機（最多 300 筆），服務恢復後自動補送；這段期間封存頁打不開，週刊仍會依 Chrome 歷史照常出刊。\n\n` +
      `修復方式：在終端機執行 launchctl kickstart -k gui/$UID/com.browstack.serve，詳細紀錄在 data/logs/serve.log。\n`,
  }),
};

const en: AlertTexts = {
  credentials: (c) => ({
    subject: c.reminder
      ? "Browstack reminder: Claude CLI sign-in still expired — issues will fail"
      : "Browstack: Claude CLI sign-in expired — the next issue will fail",
    text:
      `Browstack's daily check found the Claude CLI can't sign in (${c.when}).\n` +
      (c.detail ? `Error: ${c.detail}\n` : "") +
      `\nUntil it's fixed, every weekly issue will fail. To fix:\n` +
      `1. In Terminal run: claude /login\n` +
      `2. Check that: echo hi | claude -p answers\n` +
      `3. If an issue was already missed: npm run weekly ships this week now; for more than one missed week, ` +
      `backfill week by week with npm run backfill (see AGENTS.md).\n`,
  }),
  expiry: (c) => ({
    subject: c.reminder
      ? `Browstack reminder: Claude sign-in is about to expire (${c.detail})`
      : `Browstack: Claude sign-in expires ${c.detail}`,
    text:
      `The Claude CLI sign-in expires ${c.detail}. Everything works for now, but after that every weekly issue ` +
      `will fail, and the daily check can't extend it for you.\n\n` +
      `Sign in again before then:\n` +
      `1. In Terminal run: claude /login\n` +
      `2. Run claude auth status and check that loginExpiresAt has moved\n`,
  }),
  issue: (c) => ({
    subject: c.reminder ? "Browstack reminder: this week's issue wasn't sent again" : "Browstack: this week's issue wasn't sent",
    text:
      `This week's automatic issue failed at the "${c.detail || "unknown"}" stage (${c.when}) and has not been sent.\n` +
      `The most common cause is an expired Claude CLI sign-in (run claude /login). Details: data/logs/weekly.log.\n\n` +
      `The schedule retries automatically in its later slots; once fixed you can also run npm run weekly to ship now.\n` +
      `If more than a week was missed, backfill week by week with npm run backfill (see AGENTS.md) so two weeks ` +
      `don't merge into one issue.\n`,
  }),
  receiver: (c) => ({
    subject: c.reminder
      ? "Browstack reminder: the local receiver is still not responding"
      : "Browstack: the local receiver is not responding",
    text:
      `The daily check tried several times and the receiver on 127.0.0.1:${c.port} never responded (${c.when}).\n` +
      (c.detail ? `Error: ${c.detail}\n` : "") +
      `The browser extension queues its reading signals locally (up to 300) and sends them once the service is ` +
      `back; until then the archive won't open. Issues still publish from Chrome history.\n\n` +
      `To fix, run in Terminal: launchctl kickstart -k gui/$UID/com.browstack.serve (details: data/logs/serve.log).\n`,
  }),
};

const FOOTER: Record<string, string> = {
  "zh-tw": "\n— Browstack 自動通知，只寄給你自己。問題持續時最多每 6 天提醒一次，修好後就不會再寄。\n",
  en: "\n— An automatic Browstack alert, sent only to you. While the problem lasts it reminds you at most every 6 days; once fixed it stops.\n",
};

export function alertMessage(
  kind: AlertKind,
  opts: { localeCode: string; when: string; detail?: string; reminder: boolean; port: number },
): AlertMessage {
  const code = opts.localeCode.toLowerCase().startsWith("zh") ? "zh-tw" : "en"; // other locales fall back to English
  const texts = code === "zh-tw" ? zhTW : en;
  // The detail comes from a CLI error or a stage label: keep it to one short line
  const detail = (opts.detail ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const msg = texts[kind]({ when: opts.when, detail, reminder: opts.reminder, port: opts.port });
  return { subject: msg.subject, text: msg.text + FOOTER[code] };
}
