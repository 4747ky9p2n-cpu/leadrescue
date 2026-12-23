/**
 * Google account connection (Gmail, read-only) for customer request summaries.
 * Tokens stay on the server; only redacted texts go to the AI model (see ai.ts).
 */
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";
import { analyzeCustomerRequest } from "./ai.js";
import { decryptSecret } from "./secrets.js";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly openid email";

export function googleOAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.googleClientId,
    redirect_uri: env.googleRedirectUri,
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${env.googleAuthBase}/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string): Promise<{ refreshToken: string; email: string | null }> {
  const res = await fetch(`${env.googleOAuthBase}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: env.googleRedirectUri,
      grant_type: "authorization_code",
    }),
  });
  const json = (await res.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string; id_token?: string; error?: string; error_description?: string }
    | null;
  if (!res.ok || !json?.access_token) {
    throw new Error(`Google token exchange failed (${res.status}): ${json?.error_description ?? json?.error ?? "unknown error"}`);
  }
  let email: string | null = null;
  if (json.id_token) {
    try {
      const payload = JSON.parse(Buffer.from(json.id_token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown };
      if (typeof payload.email === "string") email = payload.email;
    } catch {
      // The user info call below is the fallback.
    }
  }
  if (!email) {
    try {
      const info = await fetch(`${env.googleOpenIdBase}/v1/userinfo`, {
        headers: { Authorization: `Bearer ${json.access_token}` },
      });
      if (info.ok) {
        const infoJson = (await info.json()) as { email?: unknown };
        if (typeof infoJson.email === "string") email = infoJson.email;
      }
    } catch {
      // Email is optional.
    }
  }
  if (!json.refresh_token) {
    throw new Error("Google did not return a refresh token. Remove MissedLead in your Google account permissions and connect again.");
  }
  return { refreshToken: json.refresh_token, email };
}

async function accessTokenFor(refreshToken: string): Promise<string> {
  const res = await fetch(`${env.googleOAuthBase}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      grant_type: "refresh_token",
    }),
  });
  const json = (await res.json().catch(() => null)) as { access_token?: string } | null;
  if (!res.ok || !json?.access_token) {
    throw new Error("Google access is no longer valid. Disconnect and connect the Google account again.");
  }
  return json.access_token;
}

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailPayload {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayload[];
}

interface GmailMessage {
  id?: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailPayload & { headers?: GmailHeader[] };
}

function headerValue(headers: GmailHeader[] | undefined, name: string): string {
  const found = headers?.find((header) => header.name?.toLowerCase() === name);
  return found?.value?.trim() ?? "";
}

function parseAddress(value: string): { name: string | null; email: string } {
  const match = value.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1]?.trim() || null, email: match[2]?.trim().toLowerCase() ?? "" };
  return { name: null, email: value.trim().toLowerCase() };
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data, "base64url").toString("utf8");
}

function extractText(payload: GmailPayload | undefined): string {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) return decodeBase64Url(payload.body.data);
  for (const part of payload.parts ?? []) {
    const text = extractText(part);
    if (text.trim()) return text;
  }
  if (payload.mimeType === "text/html" && payload.body?.data) {
    return decodeBase64Url(payload.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return "";
}

async function gmailFetch(accessToken: string, path: string): Promise<unknown> {
  const res = await fetch(`${env.googleApiBase}/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Gmail request failed (${res.status}).`);
  return res.json();
}

/** Reads recent inbox mails and stores new ones as summarized customer requests. */
export async function syncGoogleIntegration(integrationId: string): Promise<{ fetched: number; created: number; analyzed: number }> {
  const integration = await prisma.integration.findUnique({
    where: { id: integrationId },
    include: { organization: { select: { deletedAt: true, mode: true } } },
  });
  if (!integration || integration.provider !== "google" || integration.organization.deletedAt || integration.organization.mode !== "live") {
    return { fetched: 0, created: 0, analyzed: 0 };
  }
  const accessToken = await accessTokenFor(decryptSecret(integration.refreshToken));
  const query = `in:inbox -from:me newer_than:7d${integration.accountEmail ? ` -from:${integration.accountEmail}` : ""}`;
  const list = (await gmailFetch(accessToken, `messages?maxResults=10&q=${encodeURIComponent(query)}`)) as { messages?: { id: string }[] };
  const messages = list.messages ?? [];
  let created = 0;
  let analyzed = 0;

  for (const item of messages) {
    const existing = await prisma.customerRequest.findFirst({
      where: { organizationId: integration.organizationId, source: "email", externalId: item.id },
      select: { id: true },
    });
    if (existing) continue;
    const message = (await gmailFetch(accessToken, `messages/${item.id}?format=full`)) as GmailMessage;
    const headers = message.payload?.headers;
    const subject = headerValue(headers, "subject").slice(0, 300);
    const from = parseAddress(headerValue(headers, "from"));
    const dateHeader = headerValue(headers, "date");
    const internalMs = Number(message.internalDate);
    let receivedAt = Number.isFinite(internalMs) && internalMs > 0 ? new Date(internalMs) : new Date(dateHeader);
    if (Number.isNaN(receivedAt.getTime())) receivedAt = new Date();
    const body = (extractText(message.payload) || message.snippet || "").trim().slice(0, 8000);
    if (!from.email && !body) continue;

    const analysis = await analyzeCustomerRequest({ subject, body });
    if (analysis) analyzed++;
    try {
      await prisma.customerRequest.create({
        data: {
          organizationId: integration.organizationId,
          source: "email",
          externalId: item.id,
          fromName: from.name,
          fromAddress: from.email || "unbekannt",
          subject: subject || null,
          body,
          receivedAt,
          summary: analysis?.summary ?? body.slice(0, 240),
          category: analysis?.category ?? null,
          priority: analysis?.priority ?? null,
          aiGeneratedAt: analysis ? new Date() : null,
        },
      });
      created++;
    } catch (error) {
      // Another sync stored the same mail in parallel.
      if ((error as { code?: string } | null)?.code !== "P2002") throw error;
    }
  }

  await prisma.integration.update({ where: { id: integration.id }, data: { lastSyncedAt: new Date() } });
  return { fetched: messages.length, created, analyzed };
}

/** Called by the scheduler: sync connected inboxes of active live organizations every few minutes. */
export async function syncDueGoogleIntegrations(maxAgeMinutes = 4): Promise<{ synced: number; created: number; failed: number }> {
  if (!env.googleConfigured) return { synced: 0, created: 0, failed: 0 };
  const now = new Date();
  const due = new Date(now.getTime() - maxAgeMinutes * 60_000);
  const integrations = await prisma.integration.findMany({
    where: {
      provider: "google",
      organization: {
        mode: "live",
        deletedAt: null,
        OR: [
          { subscriptionStatus: "active" },
          { subscriptionStatus: "past_due" },
          { subscriptionStatus: "trialing", trialEndsAt: { gt: now } },
        ],
      },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: due } }],
    },
    select: { id: true },
    take: 5,
  });
  let synced = 0;
  let created = 0;
  let failed = 0;
  for (const integration of integrations) {
    try {
      const result = await syncGoogleIntegration(integration.id);
      synced++;
      created += result.created;
    } catch (error) {
      failed++;
      await prisma.integration.update({ where: { id: integration.id }, data: { lastSyncedAt: new Date() } }).catch(() => {});
      console.error("[google] sync failed:", error instanceof Error ? error.message : "error");
    }
  }
  return { synced, created, failed };
}
