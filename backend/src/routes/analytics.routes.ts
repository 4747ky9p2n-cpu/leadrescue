import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { badRequest } from "../lib/errors.js";
import { parseQuery } from "../lib/validation.js";

const router = Router();
router.use(authenticate);

const overviewSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const DAY_MS = 24 * 60 * 60 * 1000;
const LEAD_STATUSES = ["new", "contacted", "callback_scheduled", "interested", "converted", "lost"] as const;

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Real aggregates from the database for the selected date range (default: last 30 days).
 * Employees only see their assigned leads and related calls/messages.
 * "converted" counts leads created in the range whose current status is converted.
 */
router.get("/overview", async (req, res) => {
  const auth = assertAuthenticated(req);
  const query = parseQuery(overviewSchema, req.query);
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(to.getTime() - 29 * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw badRequest("Invalid date range.");
  }
  if (to.getTime() - from.getTime() > 366 * DAY_MS) throw badRequest("Date range must not exceed 366 days.");

  const employee = isEmployee(req);
  const leadScope: Prisma.LeadWhereInput = {
    organizationId: auth.organizationId,
    ...(employee ? { assignedUserId: auth.id } : {}),
  };
  const callScope: Prisma.CallWhereInput = {
    organizationId: auth.organizationId,
    ...(employee ? { OR: [{ assignedUserId: auth.id }, { lead: { assignedUserId: auth.id } }] } : {}),
  };
  const messageScope: Prisma.MessageWhereInput = {
    organizationId: auth.organizationId,
    ...(employee ? { lead: { assignedUserId: auth.id } } : {}),
  };

  const [leads, calls, messages, automatedMessages, runStates, skipReasons, inboundCount] = await Promise.all([
    prisma.lead.findMany({
      where: { ...leadScope, createdAt: { gte: from, lte: to } },
      select: { createdAt: true, status: true, callId: true },
    }),
    prisma.call.findMany({
      where: { ...callScope, startedAt: { gte: from, lte: to } },
      select: { startedAt: true, status: true },
    }),
    prisma.message.groupBy({
      by: ["status"],
      where: { ...messageScope, direction: "outbound", createdAt: { gte: from, lte: to } },
      _count: { _all: true },
    }),
    prisma.message.count({
      where: { ...messageScope, direction: "outbound", isAutomated: true, createdAt: { gte: from, lte: to } },
    }),
    prisma.automationRun.groupBy({
      by: ["state"],
      where: { organizationId: auth.organizationId, createdAt: { gte: from, lte: to } },
      _count: { _all: true },
    }),
    prisma.automationRun.groupBy({
      by: ["reason"],
      where: { organizationId: auth.organizationId, state: "skipped", createdAt: { gte: from, lte: to }, reason: { not: null } },
      _count: { _all: true },
    }),
    prisma.message.count({ where: { ...messageScope, direction: "inbound", createdAt: { gte: from, lte: to } } }),
  ]);

  // Average time from a missed call to its automatic follow-up SMS (in seconds).
  const responseSamples = await prisma.message.findMany({
    where: {
      ...messageScope,
      direction: "outbound",
      isAutomated: true,
      sentAt: { not: null },
      createdAt: { gte: from, lte: to },
      callId: { not: null },
    },
    select: { sentAt: true, call: { select: { startedAt: true } } },
    take: 1000,
  });
  const responseDiffs = responseSamples
    .filter((sample) => sample.sentAt && sample.call)
    .map((sample) => Math.max(0, (sample.sentAt!.getTime() - sample.call!.startedAt.getTime()) / 1000));
  const avgResponseSeconds = responseDiffs.length > 0 ? Math.round(responseDiffs.reduce((sum, value) => sum + value, 0) / responseDiffs.length) : null;

  const missedCalls = calls.filter((call) => call.status === "missed").length;
  const answeredCalls = calls.filter((call) => call.status === "answered").length;
  const convertedLeads = leads.filter((lead) => lead.status === "converted").length;

  const leadsByStatus = LEAD_STATUSES.map((status) => ({ status, count: leads.filter((lead) => lead.status === status).length }));
  const callStatuses = ["answered", "missed", "busy", "declined", "failed"] as const;
  const callsByStatus = callStatuses.map((status) => ({ status, count: calls.filter((call) => call.status === status).length }));

  // Daily series: one bucket per UTC day, zero-filled across the range.
  const dailyMap = new Map<string, { date: string; calls: number; missed: number; leads: number; converted: number }>();
  const days = Math.floor((Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())) / DAY_MS);
  const safeDays = Math.min(days, 366);
  for (let i = 0; i <= safeDays; i++) {
    const key = dayKey(new Date(from.getTime() + i * DAY_MS));
    dailyMap.set(key, { date: key, calls: 0, missed: 0, leads: 0, converted: 0 });
  }
  for (const call of calls) {
    const bucket = dailyMap.get(dayKey(call.startedAt));
    if (bucket) {
      bucket.calls++;
      if (call.status === "missed") bucket.missed++;
    }
  }
  for (const lead of leads) {
    const bucket = dailyMap.get(dayKey(lead.createdAt));
    if (bucket) {
      bucket.leads++;
      if (lead.status === "converted") bucket.converted++;
    }
  }

  const messageCounts = Object.fromEntries(messages.map((group) => [group.status, group._count._all]));
  const smsOutbound = messages.reduce((sum, group) => sum + group._count._all, 0);

  res.json({
    data: {
      range: { from: from.toISOString(), to: to.toISOString() },
      totals: {
        leads: leads.length,
        calls: calls.length,
        missedCalls,
        answeredCalls,
        missedRate: calls.length > 0 ? Math.round((missedCalls / calls.length) * 1000) / 10 : 0,
        convertedLeads,
        conversionRate: leads.length > 0 ? Math.round((convertedLeads / leads.length) * 1000) / 10 : 0,
        leadsFromCalls: leads.filter((lead) => lead.callId !== null).length,
        smsOutbound,
        smsDelivered: messageCounts.delivered ?? 0,
        smsFailed: messageCounts.failed ?? 0,
        smsAutomated: automatedMessages,
        smsInbound: inboundCount,
        avgResponseSeconds,
      },
      leadsByStatus,
      callsByStatus,
      daily: [...dailyMap.values()],
      automationRuns: runStates.map((group) => ({ state: group.state, count: group._count._all })),
      skipReasons: skipReasons.map((group) => ({ reason: group.reason, count: group._count._all })),
    },
    meta: responseMeta(req),
  });
});

export default router;
