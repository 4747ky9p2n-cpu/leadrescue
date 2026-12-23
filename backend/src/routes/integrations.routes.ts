/**
 * Connected external accounts. Google (Gmail, read-only) lets the app summarize
 * incoming customer e-mails for the team. Tokens stay on the server.
 */
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { ApiError, badRequest, conflict, forbidden } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";
import { exchangeGoogleCode, googleOAuthUrl, syncGoogleIntegration } from "../lib/google.js";
import { encryptSecret } from "../lib/secrets.js";

const router = Router();
const STATE_TTL_MS = 10 * 60 * 1000;

function signState(payload: { org: string; user: string }): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + STATE_TTL_MS }), "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", env.jwtSecret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function verifyState(state: string): { org: string; user: string } | null {
  const [body, signature] = state.split(".");
  if (!body || !signature) return null;
  const expected = crypto.createHmac("sha256", env.jwtSecret).update(body).digest("base64url");
  const left = Buffer.from(signature, "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { org?: unknown; user?: unknown; exp?: unknown };
    if (typeof payload.org !== "string" || typeof payload.user !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp < Date.now()) return null;
    return { org: payload.org, user: payload.user };
  } catch {
    return null;
  }
}

/** Public OAuth callback from Google. The signed state carries organization and user. */
router.get("/google/callback", async (req, res) => {
  const back = (result: string) => res.redirect(`${env.webUrl}/requests?google=${result}`);
  if (!env.googleConfigured) return back("error");
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (req.query.error || !code) return back("cancel");
  const verified = verifyState(state);
  if (!verified) return back("error");
  try {
    const [organization, user] = await Promise.all([
      prisma.organization.findFirst({ where: { id: verified.org, deletedAt: null }, select: { id: true, mode: true } }),
      prisma.user.findFirst({ where: { id: verified.user, organizationId: verified.org, isActive: true }, select: { id: true, role: true } }),
    ]);
    if (!organization || organization.mode !== "live" || !user || (user.role !== "owner" && user.role !== "admin")) return back("error");
    const token = await exchangeGoogleCode(code);
    // The refresh token is stored encrypted (AES-256-GCM), never in plain text.
    const encryptedRefreshToken = encryptSecret(token.refreshToken);
    await prisma.integration.upsert({
      where: { organizationId_provider: { organizationId: organization.id, provider: "google" } },
      create: {
        organizationId: organization.id,
        provider: "google",
        accountEmail: token.email,
        refreshToken: encryptedRefreshToken,
        connectedById: user.id,
      },
      update: { accountEmail: token.email, refreshToken: encryptedRefreshToken, connectedById: user.id, lastSyncedAt: null },
    });
    await logActivity(prisma, {
      organizationId: organization.id,
      userId: user.id,
      action: "integration.google.connected",
      entityType: "organization",
      entityId: organization.id,
      metadata: {},
    });
    return back("connected");
  } catch (error) {
    console.error("[google] connect failed:", error instanceof Error ? error.message : "error");
    return back("error");
  }
});

router.use(authenticate);

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const integration = await prisma.integration.findUnique({
    where: { organizationId_provider: { organizationId: auth.organizationId, provider: "google" } },
    select: { accountEmail: true, lastSyncedAt: true, createdAt: true },
  });
  res.json({
    data: {
      google: {
        configured: env.googleConfigured,
        connected: Boolean(integration),
        accountEmail: integration?.accountEmail ?? null,
        lastSyncedAt: integration?.lastSyncedAt ?? null,
        connectedAt: integration?.createdAt ?? null,
      },
    },
    meta: responseMeta(req),
  });
});

router.post("/google/connect", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  if (!env.googleConfigured) {
    throw conflict("GOOGLE_NOT_CONFIGURED", "Google sign-in is not configured on this server.");
  }
  if (auth.orgMode !== "live") {
    throw new ApiError(402, "PAYMENT_NOT_AVAILABLE", "Demo mode: connecting a Google account is available for live organizations only.");
  }
  const url = googleOAuthUrl(signState({ org: auth.organizationId, user: auth.id }));
  res.json({ data: { url }, meta: responseMeta(req) });
});

router.delete("/google", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  await prisma.integration.deleteMany({ where: { organizationId: auth.organizationId, provider: "google" } });
  res.status(204).end();
});

router.post("/google/sync", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  parseBody(z.object({}).passthrough(), req.body ?? {});
  const integration = await prisma.integration.findUnique({
    where: { organizationId_provider: { organizationId: auth.organizationId, provider: "google" } },
    select: { id: true },
  });
  if (!integration) throw conflict("GOOGLE_NOT_CONNECTED", "No Google account is connected.");
  try {
    const result = await syncGoogleIntegration(integration.id);
    res.json({ data: result, meta: responseMeta(req, { aiConfigured: env.aiConfigured }) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Google sync failed.";
    throw new ApiError(502, "GOOGLE_SYNC_FAILED", message);
  }
});

export default router;
