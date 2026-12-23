/**
 * Twilio helpers: webhook signature validation and SMS sending via the REST API.
 * Nothing is sent when TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN are missing.
 */
import crypto from "node:crypto";
import type { Request } from "express";
import { env } from "../config/env.js";

function authorizationHeader(): string {
  return `Basic ${Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString("base64")}`;
}

/** The public URL Twilio signed. trust proxy is enabled, so protocol and host are the public ones. */
export function twilioPublicUrl(req: Request): string {
  return `${req.protocol}://${req.get("host")}${req.originalUrl}`;
}

/** Validates the X-Twilio-Signature header of a form-encoded webhook request. */
export function isValidTwilioSignature(req: Request): boolean {
  if (!env.twilioConfigured) return false;
  const signature = req.header("x-twilio-signature");
  if (!signature) return false;
  const params = (req.body ?? {}) as Record<string, unknown>;
  let data = twilioPublicUrl(req);
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (typeof value === "string") data += key + value;
  }
  const expected = crypto.createHmac("sha1", env.twilioAuthToken).update(Buffer.from(data, "utf8")).digest("base64");
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

/** Builds the signature for a URL and params. Used by tests and local mock tooling. */
export function signTwilioRequest(url: string, params: Record<string, string>, authToken: string): string {
  let data = url;
  for (const key of Object.keys(params).sort()) data += key + params[key];
  return crypto.createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface TwilioSmsInput {
  to: string;
  body: string;
  from?: string;
  messagingServiceSid?: string;
  statusCallbackUrl?: string;
}

export async function twilioSendSms(input: TwilioSmsInput): Promise<{ sid: string; status: string }> {
  if (!env.twilioConfigured) throw new Error("Twilio is not configured.");
  const form = new URLSearchParams({ To: input.to, Body: input.body });
  if (input.messagingServiceSid) form.set("MessagingServiceSid", input.messagingServiceSid);
  else if (input.from) form.set("From", input.from);
  else throw new Error("No SMS sender is configured.");
  if (input.statusCallbackUrl) form.set("StatusCallback", input.statusCallbackUrl);

  const res = await fetch(
    `${env.twilioApiBase}/2010-04-01/Accounts/${encodeURIComponent(env.twilioAccountSid)}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: authorizationHeader(),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    },
  );
  const json = (await res.json().catch(() => null)) as { sid?: string; status?: string; message?: string } | null;
  if (!res.ok || !json?.sid) {
    throw new Error(`Twilio send failed (${res.status}): ${json?.message ?? "unknown error"}`);
  }
  return { sid: json.sid, status: json.status ?? "queued" };
}
