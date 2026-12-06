import fs from "node:fs";
import path from "node:path";
import { ensureArchiveToken } from "../archiveToken.js";
import { CONFIG } from "../config.js";
import { ui } from "../i18n.js";
import { findCover, getCurrentIssue, issueDigest, markIssueSent } from "../issue.js";
import { resolveContentLocale } from "../locale.js";
import { SHARED } from "../shared/settings.js";
import { createMailer } from "../smtp.js";

/**
 * Send this issue's weekly via Gmail SMTP (app password in the Keychain, see src/smtp.ts).
 */

const issue = getCurrentIssue();
const t = ui(resolveContentLocale().code);
const emailPath = path.join(CONFIG.dataDir, "..", "out", `browstack-issue-${issue.number}.email.html`);
if (!fs.existsSync(emailPath)) {
  console.error("Email version not found; run npm run email first");
  process.exit(1);
}
let html = fs.readFileSync(emailPath, "utf8");

// Embed the cover as an inline CID attachment (email clients reject data URIs but accept CID); SVG can't be inlined, so accept png/jpg
const coverPath = findCover(issue.number, { rasterOnly: true });
const attachments: Array<{ filename: string; path: string; cid: string }> = [];
if (coverPath?.endsWith(".png") || coverPath?.endsWith(".jpg")) {
  const filename = coverPath.endsWith(".jpg") ? "cover.jpg" : "cover.png";
  attachments.push({ filename, path: coverPath, cid: "issue-cover" });
  html = html.replace(
    "<!--COVER-->",
    `<img src="cid:issue-cover" alt="${t.coverAlt(issue.number)}" style="width:100%;display:block;border-top:3px double #d9d2c2" />`,
  );
}

// Archive button: the token is injected into the link only at send time, and only the in-memory html is modified, never written back to disk — the token never lands in out/.
// The link works only on the same Mac while the receiver service is running (opening on a phone yields a dead link, an architectural limitation).
const archiveUrl = `http://127.0.0.1:${SHARED.serverPort}/archive?k=${ensureArchiveToken()}`;
const archiveButton = `<div style="text-align:center;padding:6px 40px 30px">
      <a href="${archiveUrl}" style="display:inline-block;font-family:'Noto Serif TC',serif;font-size:13px;letter-spacing:.12em;color:#faf6ee;background:#b5361c;text-decoration:none;padding:12px 28px">${t.emailArchiveButton}</a>
      <div style="margin-top:10px;font-size:11px;color:#8d8474;letter-spacing:.04em">${t.emailArchiveCaption}</div>
    </div>`;
html = html.replace("<!--ARCHIVE_LINK-->", archiveButton);

const transporter = createMailer();

const info = await transporter.sendMail({
  from: `Browstack <${CONFIG.email.from}>`,
  to: CONFIG.email.to,
  subject: t.emailSubject(
    issue.number,
    issue.number === 0 ? t.inauguralTitle : issue.title,
    issueDigest(issue.number),
  ),
  html,
  attachments,
});
markIssueSent(issue.number); // close the issue: the next run automatically starts a new one
console.log(`Sent №${issue.number}: ${info.messageId} → ${CONFIG.email.to}`);
