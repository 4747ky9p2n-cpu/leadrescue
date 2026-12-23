import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { badRequest, notFound } from "../lib/errors.js";
import { parseBody, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";
import {
  automationStatus,
  readAutomationSettings,
  readWorkingHours,
  type WorkingHours,
} from "../lib/automation.js";

const router = Router();
router.use(authenticate);

type AutomationRow = {
  id: string;
  organizationId: string;
  name: string;
  trigger: string;
  messageTemplateId: string | null;
  enabled: boolean;
  workingHours: unknown;
  settings: unknown;
  status: string;
  lastRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function presentAutomation(automation: AutomationRow, ctx: { phoneConnected: boolean; templateExists: boolean }) {
  const settings = readAutomationSettings(automation.settings);
  const requirements = {
    twilioConfigured: env.twilioConfigured,
    phoneConnected: ctx.phoneConnected,
    templateSelected: ctx.templateExists,
  };
  return {
    id: automation.id,
    name: automation.name,
    trigger: automation.trigger,
    enabled: automation.enabled,
    status: automationStatus({
      enabled: automation.enabled,
      templateSelected: requirements.templateSelected,
      phoneConnected: requirements.phoneConnected,
      twilioConfigured: requirements.twilioConfigured,
    }),
    messageTemplateId: automation.messageTemplateId,
    settings,
    workingHours: readWorkingHours(automation.workingHours),
    requirements,
    lastRunAt: automation.lastRunAt,
    updatedAt: automation.updatedAt,
  };
}

async function loadContext(organizationId: string) {
  const [phones, templates] = await Promise.all([
    prisma.phoneNumber.findMany({ where: { organizationId, active: true }, select: { connectionStatus: true } }),
    prisma.messageTemplate.findMany({ where: { organizationId }, select: { id: true } }),
  ]);
  return {
    phoneConnected: phones.some((phone) => phone.connectionStatus === "connected"),
    templateIds: new Set(templates.map((template) => template.id)),
  };
}

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const [automations, ctx] = await Promise.all([
    prisma.automation.findMany({ where: { organizationId: auth.organizationId }, orderBy: { createdAt: "asc" } }),
    loadContext(auth.organizationId),
  ]);
  res.json({
    data: automations.map((automation) =>
      presentAutomation(automation, {
        phoneConnected: ctx.phoneConnected,
        templateExists: automation.messageTemplateId ? ctx.templateIds.has(automation.messageTemplateId) : false,
      }),
    ),
    meta: responseMeta(req, { twilioConfigured: env.twilioConfigured }),
  });
});

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");

const workingHoursSchema = z
  .object({
    timezone: z.string().trim().min(1).max(64).optional(),
    days: z.record(z.string(), z.object({ open: timeSchema, close: timeSchema }).nullable()).optional(),
  })
  .strict();

const patchSchema = z
  .object({
    enabled: z.boolean().optional(),
    messageTemplateId: uuidSchema.nullable().optional(),
    delaySeconds: z.number().int().min(0).max(300).optional(),
    maxMessagesPerNumberPerDay: z.number().int().min(1).max(10).optional(),
    duplicatePrevention: z.boolean().optional(),
    respondOutsideWorkingHours: z.boolean().optional(),
    quietHours: z
      .object({ enabled: z.boolean(), start: timeSchema, end: timeSchema })
      .optional(),
    workingHours: workingHoursSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/:id", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const id = String(req.params.id);
  if (!uuidSchema.safeParse(id).success) throw notFound("Automation not found.");
  const existing = await prisma.automation.findFirst({ where: { id, organizationId: auth.organizationId } });
  if (!existing) throw notFound("Automation not found.");
  const body = parseBody(patchSchema, req.body);

  const ctx = await loadContext(auth.organizationId);
  if (body.messageTemplateId && !ctx.templateIds.has(body.messageTemplateId)) {
    throw badRequest("The selected template does not belong to this organization.");
  }
  if (body.workingHours?.timezone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: body.workingHours.timezone }).format(new Date());
    } catch {
      throw badRequest("Unknown time zone.");
    }
  }

  const settings = readAutomationSettings(existing.settings);
  if (body.delaySeconds !== undefined) settings.delaySeconds = body.delaySeconds;
  if (body.maxMessagesPerNumberPerDay !== undefined) settings.maxMessagesPerNumberPerDay = body.maxMessagesPerNumberPerDay;
  if (body.duplicatePrevention !== undefined) settings.duplicatePrevention = body.duplicatePrevention;
  if (body.respondOutsideWorkingHours !== undefined) settings.respondOutsideWorkingHours = body.respondOutsideWorkingHours;
  if (body.quietHours !== undefined) settings.quietHours = body.quietHours;

  const enabled = body.enabled ?? existing.enabled;
  const messageTemplateId = body.messageTemplateId !== undefined ? body.messageTemplateId : existing.messageTemplateId;
  const workingHours: WorkingHours | null =
    body.workingHours !== undefined ? body.workingHours : readWorkingHours(existing.workingHours);
  const status = automationStatus({
    enabled,
    templateSelected: messageTemplateId ? ctx.templateIds.has(messageTemplateId) : false,
    phoneConnected: ctx.phoneConnected,
    twilioConfigured: env.twilioConfigured,
  });

  const updated = await prisma.$transaction(async (tx) => {
    const updated = await tx.automation.update({
      where: { id: existing.id },
      data: {
        enabled,
        messageTemplateId,
        settings: { ...settings } as unknown as Prisma.InputJsonValue,
        workingHours: workingHours ? (workingHours as unknown as Prisma.InputJsonValue) : undefined,
        status,
      },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "automation.updated",
      entityType: "automation",
      entityId: updated.id,
      metadata: { enabled, status },
    });
    return updated;
  });

  res.json({
    data: presentAutomation(updated, {
      phoneConnected: ctx.phoneConnected,
      templateExists: messageTemplateId ? ctx.templateIds.has(messageTemplateId) : false,
    }),
    meta: responseMeta(req),
  });
});

export default router;
