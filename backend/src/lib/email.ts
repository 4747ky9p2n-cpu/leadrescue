/**
 * Transactional email via Resend (HTTP API, no SDK).
 * Without RESEND_API_KEY nothing is sent and callers get { sent: false }.
 * They must not pretend that an email was delivered.
 */
import { env } from "../config/env.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export async function sendEmail(message: EmailMessage): Promise<{ sent: boolean }> {
  if (!env.resendApiKey) return { sent: false };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });
    if (!res.ok) {
      // Do not log the recipient or the body.
      console.error("[email] provider rejected message with status", res.status);
      return { sent: false };
    }
    return { sent: true };
  } catch {
    console.error("[email] provider unreachable");
    return { sent: false };
  }
}
