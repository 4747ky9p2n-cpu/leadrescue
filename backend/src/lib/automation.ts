/**
 * Missed-call follow-up automation.
 *
 * A missed call creates a lead and a queued AutomationRun (delayed by delaySeconds,
 * one run per call). processDueRuns() claims due runs atomically, re-checks every rule
 * and sends the SMS via Twilio. It is called by the internal cron endpoint (production)
 * and by a local timer (development).
 */
import type { Automation, Organization } from "@prisma/client";
import { prisma } from "./prisma.js";
import { env } from "../config/env.js";
import { twilioSendSms } from "./twilio.js";
import { logActivity, notify } from "./activity.js";
import { dayStart } from "./validation.js";

export interface AutomationSettings {
  delaySeconds: number;
  duplicatePrevention: boolean;
  maxMessagesPerNumberPerDay: number;
  quietHours: { enabled: boolean; start: string; end: string };
  respondOutsideWorkingHours: boolean;
}

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  delaySeconds: 30,
  duplicatePrevention: true,
  maxMessagesPerNumberPerDay: 1,
  quietHours: { enabled: false, start: "20:00", end: "07:00" },
  respondOutsideWorkingHours: false,
};

export type WorkingDay = { open: string; close: string } | null;
export interface WorkingHours {
  timezone?: string;
  days?: Record<string, WorkingDay>;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Reads stored settings and fills missing or malformed values with safe defaults. */
export function readAutomationSettings(value: unknown): AutomationSettings {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const settings: AutomationSettings = { ...DEFAULT_AUTOMATION_SETTINGS, quietHours: { ...DEFAULT_AUTOMATION_SETTINGS.quietHours } };
  if (typeof raw.delaySeconds === "number" && Number.isFinite(raw.delaySeconds)) {
    settings.delaySeconds = Math.min(300, Math.max(0, Math.round(raw.delaySeconds)));
  }
  if (typeof raw.duplicatePrevention === "boolean") settings.duplicatePrevention = raw.duplicatePrevention;
  if (typeof raw.maxMessagesPerNumberPerDay === "number" && Number.isFinite(raw.maxMessagesPerNumberPerDay)) {
    settings.maxMessagesPerNumberPerDay = Math.min(10, Math.max(1, Math.round(raw.maxMessagesPerNumberPerDay)));
  }
  if (typeof raw.respondOutsideWorkingHours === "boolean") {
    settings.respondOutsideWorkingHours = raw.respondOutsideWorkingHours;
  }
  if (raw.quietHours && typeof raw.quietHours === "object") {
    const quiet = raw.quietHours as Record<string, unknown>;
    if (typeof quiet.enabled === "boolean") settings.quietHours.enabled = quiet.enabled;
    if (typeof quiet.start === "string" && TIME_RE.test(quiet.start)) settings.quietHours.start = quiet.start;
    if (typeof quiet.end === "string" && TIME_RE.test(quiet.end)) settings.quietHours.end = quiet.end;
  }
  return settings;
}

export function readWorkingHours(value: unknown): WorkingHours | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const result: WorkingHours = {};
  if (typeof raw.timezone === "string" && raw.timezone.length <= 64) result.timezone = raw.timezone;
  if (raw.days && typeof raw.days === "object") {
    result.days = {};
    for (const [day, config] of Object.entries(raw.days as Record<string, unknown>)) {
      if (config && typeof config === "object") {
        const entry = config as Record<string, unknown>;
        if (typeof entry.open === "string" && typeof entry.close === "string" && TIME_RE.test(entry.open) && TIME_RE.test(entry.close)) {
          result.days[day] = { open: entry.open, close: entry.close };
        }
      } else if (config === null) {
        result.days[day] = null;
      }
    }
  }
  return result;
}

function localTime(now: Date, timezone: string): { day: string; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return {
      day: get("weekday").toLowerCase().slice(0, 3),
      minutes: Number(get("hour")) * 60 + Number(get("minute")),
    };
  } catch {
    // Unknown timezone: fall back to UTC.
    return { day: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][now.getUTCDay()]!, minutes: now.getUTCHours() * 60 + now.getUTCMinutes() };
  }
}

function toMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

/** True when minutes lies in [start, end); windows may cross midnight (e.g. 20:00-07:00). */
function inTimeWindow(minutes: number, start: string, end: string): boolean {
  const s = toMinutes(start);
  const e = toMinutes(end);
  return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/** Checks quiet hours and working hours at the given time. */
export function windowDecision(org: Pick<Organization, "timezone">, automation: Pick<Automation, "settings" | "workingHours">, now = new Date()): "quiet" | "outside" | "ok" {
  const settings = readAutomationSettings(automation.settings);
  const working = readWorkingHours(automation.workingHours);
  const { day, minutes } = localTime(now, working?.timezone ?? org.timezone ?? "Europe/Berlin");
  if (settings.quietHours.enabled && inTimeWindow(minutes, settings.quietHours.start, settings.quietHours.end)) {
    return "quiet";
  }
  if (!settings.respondOutsideWorkingHours && working?.days) {
    const dayConfig = working.days[day];
    if (!dayConfig || !inTimeWindow(minutes, dayConfig.open, dayConfig.close)) return "outside";
  }
  return "ok";
}

export function renderTemplate(body: string, organizationName: string): string {
  return body.replace(/\{\{\s*company\s*\}\}|\{\s*firma\s*\}/gi, organizationName);
}

export function monthPeriod(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

/** Automation status shown in the UI: ready to send, waiting for setup, paused or failed. */
export function automationStatus(input: {
  enabled: boolean;
  templateSelected: boolean;
  phoneConnected: boolean;
  twilioConfigured: boolean;
}): "active" | "paused" | "needs_configuration" {
  if (!input.enabled) return "paused";
  return input.templateSelected && input.phoneConnected && input.twilioConfigured ? "active" : "needs_configuration";
}

/**
 * Runs after a call is known to be missed. Creates or updates the lead, checks all rules
 * and queues one delayed run per call (idempotencyKey). Does nothing in demo mode.
 */
export async function handleMissedCall(callId: string): Promise<void> {
  const call = await prisma.call.findUnique({ where: { id: callId }, include: { phoneNumber: true } });
  if (!call) return;
  const org = await prisma.organization.findUnique({ where: { id: call.organizationId } });
  if (!org || org.deletedAt || org.mode !== "live") return;

  const automation = await prisma.automation.findFirst({ where: { organizationId: org.id, trigger: "call.missed" } });
  const settings = readAutomationSettings(automation?.settings);

  const existingLead = await prisma.lead.findUnique({ where: { callId: call.id } });
  const lead =
    existingLead ??
    (await prisma.lead.create({
      data: {
        organizationId: org.id,
        callId: call.id,
        phone: call.callerNumber,
        name: call.callerName,
        status: "new",
        lastContactAt: new Date(),
        isDemo: false,
      },
    }));
  if (!existingLead) {
    await logActivity(prisma, {
      organizationId: org.id,
      action: "lead.created",
      entityType: "lead",
      entityId: lead.id,
      metadata: { source: "missed_call" },
    });
    await notify(prisma, {
      organizationId: org.id,
      type: "new_lead",
      message: "Ein neuer Lead aus einem verpassten Anruf ist eingegangen.",
      entityType: "lead",
      entityId: lead.id,
    });
  }

  if (!automation) return;

  const queueSkipped = async (reason: string) => {
    try {
      await prisma.automationRun.create({
        data: {
          organizationId: org.id,
          automationId: automation.id,
          callId: call.id,
          leadId: lead.id,
          idempotencyKey: `${org.id}:${call.id}:call.missed`,
          state: "skipped",
          reason,
          scheduledAt: new Date(),
          executedAt: new Date(),
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  };

  if (!automation.enabled) return queueSkipped("automation_disabled");

  const phone = call.phoneNumber;
  if (!phone.active || phone.connectionStatus !== "connected" || !env.twilioConfigured) return queueSkipped("no_sender");

  if (lead.optedOutAt) return queueSkipped("opted_out");
  const excluded = await prisma.excludedNumber.count({
    where: { organizationId: org.id, number: { in: [call.callerNumber, lead.phone] } },
  });
  if (excluded > 0) return queueSkipped("opted_out");

  if (settings.duplicatePrevention) {
    const sentToday = await prisma.message.count({
      where: {
        organizationId: org.id,
        direction: "outbound",
        lead: { phone: call.callerNumber },
        createdAt: { gte: dayStart(new Date()) },
      },
    });
    if (sentToday >= settings.maxMessagesPerNumberPerDay) return queueSkipped("rate_limited");
  }

  const window = windowDecision(org, automation);
  if (window === "quiet") return queueSkipped("quiet_hours");
  if (window === "outside") return queueSkipped("outside_hours");

  const template = await resolveTemplate(org.id, org.locale, automation.messageTemplateId);
  if (!template) return queueSkipped("no_template");

  try {
    await prisma.automationRun.create({
      data: {
        organizationId: org.id,
        automationId: automation.id,
        callId: call.id,
        leadId: lead.id,
        idempotencyKey: `${org.id}:${call.id}:call.missed`,
        state: "queued",
        scheduledAt: new Date(Date.now() + settings.delaySeconds * 1000),
      },
    });
  } catch (error) {
    // A retry for the same call: the run already exists.
    if (!isUniqueViolation(error)) throw error;
  }
}

async function resolveTemplate(organizationId: string, locale: string, templateId: string | null) {
  if (templateId) {
    const chosen = await prisma.messageTemplate.findFirst({ where: { id: templateId, organizationId } });
    if (chosen) return chosen;
  }
  return prisma.messageTemplate.findFirst({ where: { organizationId, language: locale, isDefault: true } });
}

/** Claims and executes due runs. Safe to call repeatedly and from several workers. */
export async function processDueRuns(limit = 20): Promise<{ processed: number; sent: number; skipped: number; failed: number }> {
  const due = await prisma.automationRun.findMany({
    where: { state: "queued", scheduledAt: { lte: new Date() } },
    orderBy: { scheduledAt: "asc" },
    take: limit,
    select: { id: true, automationId: true, organizationId: true },
  });
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const run of due) {
    // Atomic claim: only one worker moves the run from queued to sending.
    const claimed = await prisma.automationRun.updateMany({
      where: { id: run.id, state: "queued" },
      data: { state: "sending", executedAt: new Date() },
    });
    if (claimed.count === 0) continue;
    try {
      const outcome = await executeRun(run.id);
      if (outcome === "sent") sent++;
      else skipped++;
    } catch (error) {
      failed++;
      const message = (error instanceof Error ? error.message : "Unknown error").slice(0, 300);
      await prisma.automationRun.update({ where: { id: run.id }, data: { state: "failed", error: message } }).catch(() => {});
      await prisma.automation.update({ where: { id: run.automationId }, data: { status: "error" } }).catch(() => {});
      await notify(prisma, {
        organizationId: run.organizationId,
        type: "automation_error",
        message: "Eine automatische SMS konnte nicht gesendet werden.",
        entityType: "automation_run",
        entityId: run.id,
      }).catch(() => {});
    }
  }
  return { processed: due.length, sent, skipped, failed };
}

async function executeRun(runId: string): Promise<"sent" | "skipped"> {
  const run = await prisma.automationRun.findUniqueOrThrow({
    where: { id: runId },
    include: { automation: true, call: { include: { phoneNumber: true } }, lead: true },
  });
  const skip = async (reason: string): Promise<"skipped"> => {
    await prisma.automationRun.update({ where: { id: run.id }, data: { state: "skipped", reason } });
    return "skipped";
  };

  const org = await prisma.organization.findUnique({ where: { id: run.organizationId } });
  if (!org || org.deletedAt || org.mode !== "live") return skip("not_live");
  if (!run.automation.enabled) return skip("automation_disabled");
  if (!run.lead || run.lead.optedOutAt) return skip("opted_out");

  // The customer already replied (e.g. called back via SMS): no automatic message.
  const replied = await prisma.message.count({
    where: { organizationId: org.id, leadId: run.lead.id, direction: "inbound", createdAt: { gte: run.call.startedAt } },
  });
  if (replied > 0) return skip("lead_replied");

  const excluded = await prisma.excludedNumber.count({
    where: { organizationId: org.id, number: { in: [run.call.callerNumber, run.lead.phone] } },
  });
  if (excluded > 0) return skip("opted_out");

  const phone = run.call.phoneNumber;
  if (!phone.active || phone.connectionStatus !== "connected" || !env.twilioConfigured) return skip("no_sender");

  const settings = readAutomationSettings(run.automation.settings);
  if (settings.duplicatePrevention) {
    const sentToday = await prisma.message.count({
      where: {
        organizationId: org.id,
        direction: "outbound",
        lead: { phone: run.call.callerNumber },
        createdAt: { gte: dayStart(new Date()) },
      },
    });
    if (sentToday >= settings.maxMessagesPerNumberPerDay) return skip("rate_limited");
  }

  const window = windowDecision(org, run.automation, new Date());
  if (window === "quiet") return skip("quiet_hours");
  if (window === "outside") return skip("outside_hours");

  const template = await resolveTemplate(org.id, org.locale, run.automation.messageTemplateId);
  if (!template) return skip("no_template");

  const content = renderTemplate(template.body, org.name);
  const statusCallbackUrl = env.webhookBaseUrl ? `${env.webhookBaseUrl}/webhooks/twilio/message-status` : undefined;
  const messagingServiceSid = phone.messagingServiceId ?? (env.twilioMessagingServiceSid || undefined);
  const result = await twilioSendSms({
    to: run.call.callerNumber,
    body: content,
    ...(messagingServiceSid ? { messagingServiceSid } : { from: phone.number }),
    statusCallbackUrl,
  });

  const now = new Date();
  const period = monthPeriod(now);
  await prisma.$transaction([
    prisma.message.create({
      data: {
        organizationId: org.id,
        leadId: run.lead.id,
        callId: run.call.id,
        direction: "outbound",
        content,
        providerMessageId: result.sid,
        status: "sent",
        templateId: template.id,
        isAutomated: true,
        isDemo: false,
        sentAt: now,
      },
    }),
    prisma.automationRun.update({ where: { id: run.id }, data: { state: "sent", error: null } }),
    prisma.automation.update({ where: { id: run.automationId }, data: { lastRunAt: now, status: "active" } }),
    prisma.lead.update({ where: { id: run.lead.id }, data: { lastContactAt: now } }),
    prisma.usageCounter.upsert({
      where: { organizationId_period: { organizationId: org.id, period } },
      create: { organizationId: org.id, period, smsSent: 1 },
      update: { smsSent: { increment: 1 } },
    }),
    prisma.activityLog.create({
      data: { organizationId: org.id, action: "automation.sms_sent", entityType: "lead", entityId: run.lead.id, metadata: { runId: run.id } },
    }),
  ]);
  return "sent";
}
