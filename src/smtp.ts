import { execFileSync } from "node:child_process";
import nodemailer, { type Transporter } from "nodemailer";
import { CONFIG } from "./config.js";

/**
 * Gmail SMTP shared by the weekly send and the failure alerts: app password from the macOS Keychain
 * (service: browstack-smtp). Setup: Google Account → Security → 2-Step Verification → App passwords, then:
 *   security add-generic-password -s browstack-smtp -a <gmail account> -w '<16-char app password>' -U
 */

export function getSmtpPassword(): string {
  try {
    const pw = execFileSync("security", ["find-generic-password", "-s", "browstack-smtp", "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .replace(/\s+/g, ""); // app passwords are shown with spaces; strip them when concatenating
    if (pw) return pw;
  } catch {
    // fall through
  }
  throw new Error(
    "SMTP password not found. Create a Gmail app password and store it in the Keychain first:\n" +
      `  security add-generic-password -s browstack-smtp -a ${CONFIG.email.from} -w '<app password>' -U`,
  );
}

export function createMailer(): Transporter {
  return nodemailer.createTransport({
    host: CONFIG.email.smtp.host,
    port: CONFIG.email.smtp.port,
    secure: true,
    auth: { user: CONFIG.email.from, pass: getSmtpPassword() },
  });
}
