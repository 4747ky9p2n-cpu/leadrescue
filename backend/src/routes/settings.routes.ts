import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { normalizePhone, parseBody } from "../lib/validation.js";
import { badRequest } from "../lib/errors.js";
import { logActivity } from "../lib/activity.js";

const router = Router();
router.use(authenticate);

function assertTimezone(timezone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date());
  } catch {
    throw badRequest("Unknown time zone.");
  }
}

/* -------------------------------- Company -------------------------------- */

function presentCompany(org: {
  id: string;
  name: string;
  email: string;
  timezone: string;
  locale: string;
  country: string;
  plan: string;
  mode: string;
  forwardingNumber: string | null;
}) {
  return {
    id: org.id,
    name: org.name,
    email: org.email,
    timezone: org.timezone,
    locale: org.locale,
    country: org.country,
    plan: org.plan,
    mode: org.mode,
    forwardingNumber: org.forwardingNumber,
  };
}

router.get("/company", async (req, res) => {
  const auth = assertAuthenticated(req);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId } });
  res.json({ data: presentCompany(org), meta: responseMeta(req) });
});

const companySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    locale: z.enum(["de", "en"]).optional(),
    // Team phone that receives forwarded calls. Empty string or null removes it.
    forwardingNumber: z.string().trim().max(32).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/company", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(companySchema, req.body);
  if (body.timezone) assertTimezone(body.timezone);

  const data: { name?: string; email?: string; timezone?: string; locale?: "de" | "en"; forwardingNumber?: string | null } = {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.email !== undefined ? { email: body.email } : {}),
    ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
    ...(body.locale !== undefined ? { locale: body.locale } : {}),
  };
  if (body.forwardingNumber !== undefined) {
    data.forwardingNumber = body.forwardingNumber ? normalizePhone(body.forwardingNumber) : null;
  }

  const org = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.update({ where: { id: auth.organizationId }, data });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "settings.company_updated",
      entityType: "organization",
      entityId: org.id,
      metadata: { fields: Object.keys(data) },
    });
    return org;
  });

  res.json({ data: presentCompany(org), meta: responseMeta(req) });
});

/* --------------------------------- Phones -------------------------------- */

router.get("/phones", async (req, res) => {
  const auth = assertAuthenticated(req);
  const numbers = await prisma.phoneNumber.findMany({
    where: { organizationId: auth.organizationId },
    orderBy: [{ active: "desc" }, { number: "asc" }],
    select: {
      id: true,
      number: true,
      label: true,
      provider: true,
      connectionStatus: true,
      active: true,
      createdAt: true,
    },
  });
  res.json({
    data: { numbers, providerConfigured: env.twilioConfigured },
    meta: responseMeta(req),
  });
});

/* ----------------------------- Notifications ----------------------------- */

const NOTIFICATION_DEFAULTS = {
  newLeadAlerts: true,
  incomingMessageAlerts: true,
  failedDeliveryAlerts: true,
  callbackReminders: true,
};

type NotificationPrefs = typeof NOTIFICATION_DEFAULTS;

/** Fills missing or malformed stored values with the defaults. */
function readPrefs(value: unknown): NotificationPrefs {
  const stored = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const prefs: NotificationPrefs = { ...NOTIFICATION_DEFAULTS };
  for (const key of Object.keys(NOTIFICATION_DEFAULTS) as (keyof NotificationPrefs)[]) {
    const storedValue = stored[key];
    if (typeof storedValue === "boolean") prefs[key] = storedValue;
  }
  return prefs;
}

router.get("/notifications", async (req, res) => {
  const auth = assertAuthenticated(req);
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: auth.organizationId },
    select: { notificationPrefs: true },
  });
  res.json({ data: readPrefs(org.notificationPrefs), meta: responseMeta(req) });
});

const notificationSchema = z
  .object({
    newLeadAlerts: z.boolean().optional(),
    incomingMessageAlerts: z.boolean().optional(),
    failedDeliveryAlerts: z.boolean().optional(),
    callbackReminders: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/notifications", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(notificationSchema, req.body);
  const org = await prisma.$transaction(async (tx) => {
    const current = await tx.organization.findUniqueOrThrow({
      where: { id: auth.organizationId },
      select: { notificationPrefs: true },
    });
    const next = { ...readPrefs(current.notificationPrefs), ...body };
    const updated = await tx.organization.update({
      where: { id: auth.organizationId },
      data: { notificationPrefs: next },
      select: { notificationPrefs: true },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "settings.notifications_updated",
      entityType: "organization",
      entityId: auth.organizationId,
      metadata: { fields: Object.keys(body) },
    });
    return updated;
  });
  res.json({ data: readPrefs(org.notificationPrefs), meta: responseMeta(req) });
});

export default router;
