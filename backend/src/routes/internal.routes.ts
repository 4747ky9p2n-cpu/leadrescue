/**
 * Internal worker endpoint for delayed automation runs.
 * Called by an external scheduler every minute with the shared CRON_SECRET.
 * Without a configured secret the endpoint is disabled.
 */
import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { forbidden } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";
import { processDueRuns } from "../lib/automation.js";
import { syncDueGoogleIntegrations } from "../lib/google.js";
import { sendTrialReminders } from "../lib/trial-reminder.js";

const router = Router();

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

router.post("/cron", async (req, res) => {
  const provided = req.header("x-cron-secret") ?? (req.header("authorization")?.startsWith("Bearer ") ? req.header("authorization")!.slice(7) : "");
  if (!env.cronSecret || !provided || !safeEqual(provided, env.cronSecret)) {
    throw forbidden("Invalid cron secret.");
  }

  const runs = await processDueRuns();
  // Connected Gmail accounts: pick up new customer e-mails and summarize them.
  const google = await syncDueGoogleIntegrations();
  // Reminder to the owner about 30 minutes before a free trial ends.
  const trialReminders = await sendTrialReminders();

  // Housekeeping: remove expired auth artifacts so the tables stay small.
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  await prisma.authThrottle.deleteMany({ where: { resetAt: { lt: thirtyDaysAgo } } });
  await prisma.passwordResetToken.deleteMany({
    where: { OR: [{ expiresAt: { lt: thirtyDaysAgo } }, { usedAt: { not: null }, createdAt: { lt: thirtyDaysAgo } }] },
  });
  await prisma.invite.deleteMany({
    where: { OR: [{ expiresAt: { lt: thirtyDaysAgo } }, { revokedAt: { lt: thirtyDaysAgo } }] },
  });
  await prisma.webhookEvent.deleteMany({ where: { receivedAt: { lt: thirtyDaysAgo } } });

  res.json({ data: runs, meta: { google, trialReminders } });
});

/** Lets an operator trigger due runs by hand (same secret). */
router.post("/automation/run", async (req, res) => {
  const provided = req.header("x-cron-secret") ?? (req.header("authorization")?.startsWith("Bearer ") ? req.header("authorization")!.slice(7) : "");
  if (!env.cronSecret || !provided || !safeEqual(provided, env.cronSecret)) {
    throw forbidden("Invalid cron secret.");
  }
  parseBody(z.object({}).passthrough(), req.body ?? {});
  const runs = await processDueRuns();
  res.json({ data: runs });
});

export default router;
