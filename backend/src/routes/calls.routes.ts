import { Router, type Request } from "express";
import { z } from "zod";
import type { CallStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { paginationSchema, parseBody, parseQuery, toPageMeta, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";

const router = Router();
router.use(authenticate);

const CALL_STATUSES = ["answered", "missed", "busy", "declined", "failed"] as const;

function callScope(req: Request): Prisma.CallWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? { organizationId: auth.organizationId, OR: [{ assignedUserId: auth.id }, { lead: { assignedUserId: auth.id } }] }
    : { organizationId: auth.organizationId };
}

const listQuerySchema = paginationSchema.extend({
  status: z.enum(CALL_STATUSES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  phone: z.string().trim().max(32).optional(),
  assignedTo: z.union([z.literal("unassigned"), uuidSchema]).optional(),
  sort: z.enum(["startedAt", "duration", "status"]).default("startedAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

router.get("/", async (req, res) => {
  const query = parseQuery(listQuerySchema, req.query);
  const where: Prisma.CallWhereInput = { ...callScope(req) };

  if (query.status) where.status = query.status as CallStatus;
  if (query.from || query.to) {
    where.startedAt = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lt: query.to } : {}),
    };
  }
  if (query.phone) {
    const digits = query.phone.replace(/[^\d+]/g, "");
    if (digits) where.callerNumber = { contains: digits };
  }
  if (query.assignedTo === "unassigned") where.assignedUserId = null;
  else if (query.assignedTo) where.assignedUserId = query.assignedTo;

  const [total, calls] = await Promise.all([
    prisma.call.count({ where }),
    prisma.call.findMany({
      where,
      orderBy: { [query.sort]: query.order },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        lead: { select: { id: true, name: true, status: true, assignedUserId: true } },
        assignedUser: { select: { id: true, name: true } },
        phoneNumber: { select: { id: true, number: true, label: true } },
      },
    }),
  ]);

  res.json({
    data: calls,
    meta: responseMeta(req, toPageMeta(total, query.page, query.pageSize)),
  });
});

async function findScopedCall(req: Request, id: string) {
  if (!uuidSchema.safeParse(id).success) throw notFound("Call not found.");
  const call = await prisma.call.findFirst({
    where: { id, ...callScope(req) },
    include: {
      lead: { select: { id: true, name: true, status: true, assignedUserId: true } },
      assignedUser: { select: { id: true, name: true } },
      phoneNumber: { select: { id: true, number: true, label: true } },
    },
  });
  // 404 instead of 403 so foreign IDs do not reveal that they exist.
  if (!call) throw notFound("Call not found.");
  return call;
}

router.get("/:id", async (req, res) => {
  const call = await findScopedCall(req, String(req.params.id));
  const messages = await prisma.message.findMany({
    where: { organizationId: call.organizationId, callId: call.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, direction: true, content: true, status: true, createdAt: true, isAutomated: true },
  });
  res.json({ data: { ...call, messages }, meta: responseMeta(req) });
});

const patchSchema = z
  .object({
    assignedUserId: uuidSchema.nullable().optional(),
    followUpStatus: z.string().trim().max(40).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/:id", async (req, res) => {
  const auth = assertAuthenticated(req);
  const call = await findScopedCall(req, String(req.params.id));
  const body = parseBody(patchSchema, req.body);

  if (isEmployee(req) && body.assignedUserId !== undefined) {
    throw forbidden("Only owners and admins can assign calls.");
  }
  if (body.assignedUserId !== undefined && body.assignedUserId !== call.assignedUserId) {
    if (body.assignedUserId) {
      const assignee = await prisma.user.findFirst({
        where: { id: body.assignedUserId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });
      if (!assignee) throw badRequest("Assigned user does not belong to this organization.");
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const updated = await tx.call.update({
      where: { id: call.id },
      data: {
        ...(body.assignedUserId !== undefined ? { assignedUserId: body.assignedUserId } : {}),
        ...(body.followUpStatus !== undefined ? { followUpStatus: body.followUpStatus } : {}),
      },
      include: {
        lead: { select: { id: true, name: true, status: true, assignedUserId: true } },
        assignedUser: { select: { id: true, name: true } },
      },
    });
    if (body.assignedUserId !== undefined && body.assignedUserId !== call.assignedUserId) {
      await logActivity(tx, {
        organizationId: auth.organizationId,
        userId: auth.id,
        action: "call.assigned",
        entityType: "call",
        entityId: call.id,
        metadata: { from: call.assignedUserId, to: body.assignedUserId },
      });
    }
    if (body.followUpStatus !== undefined && body.followUpStatus !== call.followUpStatus) {
      await logActivity(tx, {
        organizationId: auth.organizationId,
        userId: auth.id,
        action: "call.follow_up_updated",
        entityType: "call",
        entityId: call.id,
        metadata: { from: call.followUpStatus, to: body.followUpStatus },
      });
    }
    return updated;
  });

  res.json({ data: updated, meta: responseMeta(req) });
});

export default router;
