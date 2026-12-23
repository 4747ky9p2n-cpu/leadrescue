import { Router, type Request } from "express";
import type { CallStatus, LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { badRequest } from "../lib/errors.js";
import { addDays, dayStart } from "../lib/validation.js";

const router = Router();
router.use(authenticate);

const UNANSWERED: CallStatus[] = ["missed", "busy", "declined", "failed"];
const CLOSED_LEAD: LeadStatus[] = ["converted", "lost"];

function leadScope(req: Request): Prisma.LeadWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? { organizationId: auth.organizationId, assignedUserId: auth.id }
    : { organizationId: auth.organizationId };
}

function callScope(req: Request): Prisma.CallWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? {
        organizationId: auth.organizationId,
        OR: [{ assignedUserId: auth.id }, { lead: { assignedUserId: auth.id } }],
      }
    : { organizationId: auth.organizationId };
}

function messageScope(req: Request): Prisma.MessageWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? { organizationId: auth.organizationId, lead: { assignedUserId: auth.id } }
    : { organizationId: auth.organizationId };
}

export function parseRange(req: Request, defaultDays = 30): { from: Date; to: Date } {
  const now = new Date();
  const rawTo = typeof req.query.to === "string" ? req.query.to : undefined;
  const rawFrom = typeof req.query.from === "string" ? req.query.from : undefined;

  let to = rawTo ? new Date(rawTo) : now;
  if (rawTo && /^\d{4}-\d{2}-\d{2}$/.test(rawTo)) to = addDays(to, 1); // include the whole day
  if (Number.isNaN(to.getTime())) throw badRequest("Invalid `to` date.");

  const from = rawFrom ? new Date(rawFrom) : addDays(to, -defaultDays);
  if (Number.isNaN(from.getTime())) throw badRequest("Invalid `from` date.");
  if (from >= to) throw badRequest("`from` must be before `to`.");
  if (to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw badRequest("Date range must not exceed 366 days.");
  }
  return { from, to };
}

interface RangeCounts {
  totalCalls: number;
  answeredCalls: number;
  missedCalls: number;
  recoveredLeads: number;
  convertedLeads: number;
}

async function countRange(req: Request, from: Date, to: Date): Promise<RangeCounts> {
  const leadsWhere = leadScope(req);
  const callsInRange = { ...callScope(req), startedAt: { gte: from, lt: to } };

  // Counts run in the database; no call rows are sent to the function.
  const [totalCalls, answeredCalls, recoveredLeads, convertedLeads] = await Promise.all([
    prisma.call.count({ where: callsInRange }),
    prisma.call.count({ where: { ...callsInRange, status: "answered" } }),
    prisma.lead.count({
      where: {
        ...leadsWhere,
        createdAt: { gte: from, lt: to },
        callId: { not: null },
        call: { status: { in: UNANSWERED } },
      },
    }),
    prisma.lead.count({
      where: { ...leadsWhere, status: "converted", createdAt: { gte: from, lt: to } },
    }),
  ]);

  // A missed call is every inbound call that was not answered (missed, busy, declined, failed).
  // This matches the set that triggers the automation and keeps the recovery rate at or below 100 %.
  const missedCalls = totalCalls - answeredCalls;

  return { totalCalls, answeredCalls, missedCalls, recoveredLeads, convertedLeads };
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function recoveryRate(counts: RangeCounts): number {
  return counts.missedCalls === 0 ? 0 : Math.round((counts.recoveredLeads / counts.missedCalls) * 1000) / 10;
}

router.get("/kpis", async (req, res) => {
  const { from, to } = parseRange(req);
  const lengthMs = to.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - lengthMs);
  const prevTo = from;

  const [current, previous, pendingCallbacks] = await Promise.all([
    countRange(req, from, to),
    countRange(req, prevFrom, prevTo),
    prisma.lead.count({ where: { ...leadScope(req), status: "callback_scheduled" } }),
  ]);

  res.json({
    data: {
      totalCalls: current.totalCalls,
      missedCalls: current.missedCalls,
      answeredCalls: current.answeredCalls,
      recoveredLeads: current.recoveredLeads,
      pendingCallbacks,
      convertedLeads: current.convertedLeads,
      recoveryRate: recoveryRate(current),
      previous: {
        totalCalls: previous.totalCalls,
        missedCalls: previous.missedCalls,
        recoveredLeads: previous.recoveredLeads,
        convertedLeads: previous.convertedLeads,
        recoveryRate: recoveryRate(previous),
      },
      changes: {
        totalCalls: pctChange(current.totalCalls, previous.totalCalls),
        missedCalls: pctChange(current.missedCalls, previous.missedCalls),
        recoveredLeads: pctChange(current.recoveredLeads, previous.recoveredLeads),
        convertedLeads: pctChange(current.convertedLeads, previous.convertedLeads),
        recoveryRate: pctChange(recoveryRate(current), recoveryRate(previous)),
      },
      range: { from: from.toISOString(), to: to.toISOString() },
    },
    meta: responseMeta(req),
  });
});

router.get("/charts", async (req, res) => {
  const { from, to } = parseRange(req);
  const leadsWhere = leadScope(req);
  const callsWhere = callScope(req);

  const [calls, leads, statusGroups] = await Promise.all([
    prisma.call.findMany({
      where: { ...callsWhere, startedAt: { gte: from, lt: to } },
      select: { startedAt: true, status: true },
    }),
    prisma.lead.findMany({
      where: { ...leadsWhere, createdAt: { gte: from, lt: to } },
      select: { createdAt: true, status: true, callId: true, call: { select: { status: true } } },
    }),
    prisma.lead.groupBy({
      by: ["status"],
      where: leadsWhere,
      _count: { _all: true },
    }),
  ]);

  const start = dayStart(from);
  const days: string[] = [];
  for (let cursor = new Date(start); cursor.getTime() < to.getTime(); cursor = addDays(cursor, 1)) {
    days.push(cursor.toISOString().slice(0, 10));
  }
  const buckets = new Map(
    days.map((day) => [
      day,
      { date: day, incoming: 0, answered: 0, missed: 0, recoveredLeads: 0, convertedLeads: 0 },
    ]),
  );

  for (const call of calls) {
    const bucket = buckets.get(call.startedAt.toISOString().slice(0, 10));
    if (!bucket) continue;
    bucket.incoming += 1;
    if (call.status === "answered") bucket.answered += 1;
    else bucket.missed += 1;
  }
  for (const lead of leads) {
    const bucket = buckets.get(lead.createdAt.toISOString().slice(0, 10));
    if (!bucket) continue;
    if (lead.callId && lead.call && UNANSWERED.includes(lead.call.status)) bucket.recoveredLeads += 1;
    if (lead.status === "converted") bucket.convertedLeads += 1;
  }

  const statusDistribution = statusGroups.map((group) => ({
    status: group.status,
    count: group._count._all,
  }));

  res.json({
    data: {
      daily: [...buckets.values()],
      statusDistribution,
      range: { from: from.toISOString(), to: to.toISOString() },
    },
    meta: responseMeta(req),
  });
});

router.get("/activity", async (req, res) => {
  const auth = assertAuthenticated(req);
  const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 50);

  const where: Prisma.ActivityLogWhereInput = { organizationId: auth.organizationId };
  // Employees only see their own actions. Owners and admins see the whole organization.
  if (isEmployee(req)) where.userId = auth.id;

  const logs = await prisma.activityLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { id: true, name: true } } },
  });

  res.json({
    data: logs.map((log) => ({
      id: log.id,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      metadata: log.metadata,
      createdAt: log.createdAt,
      user: log.user,
    })),
    meta: responseMeta(req),
  });
});

router.get("/pending-actions", async (req, res) => {
  const leadsWhere = leadScope(req);
  const messagesWhere = messageScope(req);
  const take = 10;

  const [callbacks, callbacksCount, unassigned, unassignedCount, unanswered, unansweredCount, failed, failedCount] =
    await Promise.all([
      prisma.lead.findMany({
        where: { ...leadsWhere, status: "callback_scheduled" },
        orderBy: [{ nextCallbackAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take,
        select: { id: true, name: true, phone: true, nextCallbackAt: true, assignedUser: { select: { id: true, name: true } } },
      }),
      prisma.lead.count({ where: { ...leadsWhere, status: "callback_scheduled" } }),
      prisma.lead.findMany({
        where: { ...leadsWhere, assignedUserId: null, status: { notIn: CLOSED_LEAD } },
        orderBy: { createdAt: "desc" },
        take,
        select: { id: true, name: true, phone: true, status: true, createdAt: true },
      }),
      prisma.lead.count({ where: { ...leadsWhere, assignedUserId: null, status: { notIn: CLOSED_LEAD } } }),
      prisma.message.findMany({
        where: { ...messagesWhere, direction: "inbound", readAt: null },
        orderBy: { createdAt: "desc" },
        distinct: ["leadId"],
        take,
        select: {
          id: true,
          leadId: true,
          content: true,
          createdAt: true,
          lead: { select: { id: true, name: true, phone: true } },
        },
      }),
      prisma.message.count({ where: { ...messagesWhere, direction: "inbound", readAt: null } }),
      prisma.message.findMany({
        where: { ...messagesWhere, direction: "outbound", status: "failed" },
        orderBy: { createdAt: "desc" },
        take,
        select: {
          id: true,
          leadId: true,
          content: true,
          errorCode: true,
          createdAt: true,
          lead: { select: { id: true, name: true, phone: true } },
        },
      }),
      prisma.message.count({ where: { ...messagesWhere, direction: "outbound", status: "failed" } }),
    ]);

  res.json({
    data: {
      callbacks: { count: callbacksCount, items: callbacks },
      unassignedLeads: { count: unassignedCount, items: unassigned },
      unansweredMessages: { count: unansweredCount, items: unanswered },
      failedMessages: { count: failedCount, items: failed },
    },
    meta: responseMeta(req),
  });
});

export default router;
