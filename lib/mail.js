/**
 * Optional email notifications for payments ("email check").
 *
 * SECURITY: the mailbox password is NEVER written in the code or the
 * repository. It is read from Render environment variables only:
 *
 *   SMTP_USER    = Gmail address that sends the email
 *   SMTP_PASS    = Gmail *App Password* (Google Account > Security >
 *                  2-Step Verification > App passwords), NOT the login
 *                  password. If it was ever pasted into a chat, revoke it.
 *   SMTP_HOST    = optional, default smtp.gmail.com
 *   SMTP_PORT    = optional, default 465
 *   PAY_EMAIL_TO = optional recipient, default = SMTP_USER
 *
 * Without SMTP_USER / SMTP_PASS the bot still runs fine - email
 * notifications are simply skipped with a one-time warning.
 */

import nodemailer from "nodemailer";

let warnedMissing = false;

function makeTransport() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT) || 465,
    secure: true,
    auth: { user, pass },
  });
}

export function mailConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

/**
 * Fire-and-forget payment email. Never throws; failures are logged only.
 * @param {string} subject
 * @param {string} text
 * @returns {boolean} true if the email was dispatched
 */
export function sendPaymentEmail(subject, text) {
  try {
    const transport = makeTransport();
    if (!transport) {
      if (!warnedMissing) {
        console.warn(
          "[mail] SMTP_USER/SMTP_PASS not set - payment emails are disabled (bot keeps working)"
        );
        warnedMissing = true;
      }
      return false;
    }
    const to = (process.env.PAY_EMAIL_TO || process.env.SMTP_USER || "").trim();
    if (!to) return false;
    transport
      .sendMail({ from: process.env.SMTP_USER, to, subject, text })
      .then((info) => console.log(`[mail] sent "${subject}" -> ${to} (${info.messageId})`))
      .catch((err) => console.error("[mail] send failed:", err.message));
    return true;
  } catch (err) {
    console.error("[mail] error:", err.message);
    return false;
  }
}
