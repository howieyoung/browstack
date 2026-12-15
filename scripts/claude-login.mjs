// What the heartbeat needs to know about the Claude CLI sign-in, as pure functions (tested in test/claudeLogin.test.ts).
//
// The sign-in has an expiry date of its own and using the CLI every day does not push it back, so the
// heartbeat has to warn BEFORE it runs out — afterwards the weekly issue is already failing.

/** Issues are weekly, so a week's notice always leaves time to sign in before the run that would fail. */
export const WARN_BEFORE_SEC = 7 * 86400;

/**
 * Expiry in unix seconds from `claude auth status --json`, or null when there is nothing to warn about
 * (API key, older CLI, changed format). That output also holds the account's email and organization:
 * read only this one field, and never log the rest.
 */
export function parseLoginExpiry(statusJson) {
  try {
    const { loginExpiresAt } = JSON.parse(statusJson);
    if (typeof loginExpiresAt !== "string") return null;
    const ms = Date.parse(loginExpiresAt);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  } catch {
    return null;
  }
}

/** Already expired is not a warning any more: the failed sign-in itself raises the credentials alert. */
export function loginWarningDue(expirySec, nowSec) {
  return expirySec !== null && expirySec > nowSec && expirySec - nowSec <= WARN_BEFORE_SEC;
}

/** "You've hit your weekly limit · resets …": the sign-in works and the limit lifts by itself — not a credential error. */
export function isUsageLimit(cliOutput) {
  return /\bhit your\b.{0,30}\blimit\b|\blimit reached\b/i.test(cliOutput);
}
