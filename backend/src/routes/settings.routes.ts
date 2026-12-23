import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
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

/* --------------------------- Data and privacy ---------------------------- */

/** Full data export of the organization (GDPR Art. 15/20). Owner only; never includes password hashes or tokens. */
router.get("/export", requireRole("owner"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const orgId = auth.organizationId;
  const [
    organization,
    users,
    leads,
    calls,
    messages,
    notes,
    templates,
    automations,
    automationRuns,
    phoneNumbers,
    excludedNumbers,
    notifications,
    activityLogs,
    subscription,
    usageCounters,
    invites,
  ] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId } }),
    prisma.user.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, email: true, role: true, isActive: true, emailVerified: true, createdAt: true, updatedAt: true },
    }),
    prisma.lead.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.call.findMany({ where: { organizationId: orgId }, orderBy: { startedAt: "asc" } }),
    prisma.message.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.leadNote.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.messageTemplate.findMany({ where: { organizationId: orgId } }),
    prisma.automation.findMany({ where: { organizationId: orgId } }),
    prisma.automationRun.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.phoneNumber.findMany({ where: { organizationId: orgId } }),
    prisma.excludedNumber.findMany({ where: { organizationId: orgId } }),
    prisma.notification.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.activityLog.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } }),
    prisma.subscription.findUnique({ where: { organizationId: orgId } }),
    prisma.usageCounter.findMany({ where: { organizationId: orgId } }),
    prisma.invite.findMany({
      where: { organizationId: orgId },
      select: { id: true, email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true },
    }),
  ]);

  const exportedAt = new Date().toISOString();
  res.setHeader("Content-Disposition", `attachment; filename="missedlead-export-${exportedAt.slice(0, 10)}.json"`);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    data: {
      format: "missedlead-export-v1",
      exportedAt,
      organization,
      users,
      leads,
      calls,
      messages,
      notes,
      templates,
      automations,
      automationRuns,
      phoneNumbers,
      excludedNumbers,
      notifications,
      activityLogs,
      subscription,
      usageCounters,
      invites,
    },
    meta: responseMeta(req),
  });
});

/**
 * Deletion request (GDPR Art. 17): owner confirms with organization name and password.
 * Access ends immediately; data is kept for a 30-day recovery window and then removed
 * permanently by `npm run db:purge`.
 */
router.delete("/organization", requireRole("owner"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(
    z.object({ confirmName: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) }),
    req.body,
  );
  const [organization, owner] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId } }),
    prisma.user.findUniqueOrThrow({ where: { id: auth.id } }),
  ]);
  if (body.confirmName !== organization.name) throw badRequest("The organization name does not match.");
  const passwordOk = await bcrypt.compare(body.password, owner.passwordHash);
  if (!passwordOk) throw badRequest("Password is not correct.");

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: organization.id }, data: { deletedAt: now } });
    await tx.user.updateMany({ where: { organizationId: organization.id }, data: { isActive: false } });
    await tx.session.updateMany({ where: { organizationId: organization.id, revokedAt: null }, data: { revokedAt: now } });
    await tx.invite.updateMany({
      where: { organizationId: organization.id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.phoneNumber.updateMany({ where: { organizationId: organization.id }, data: { active: false } });
    await logActivity(tx, {
      organizationId: organization.id,
      userId: auth.id,
      action: "organization.deleted",
      entityType: "organization",
      entityId: organization.id,
    });
  });
  res.status(204).end();
});

export default router;
