/**
 * Customer requests from connected inboxes (Gmail). Each request carries an AI
 * summary of what the customer wants and can be assigned to a team member.
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { parseBody, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";
import { env } from "../config/env.js";

const router = Router();
router.use(authenticate);

const requestSelect = {
  id: true,
  source: true,
  fromName: true,
  fromAddress: true,
  subject: true,
  body: true,
  receivedAt: true,
  summary: true,
  category: true,
  priority: true,
  aiGeneratedAt: true,
  status: true,
  assignedUserId: true,
  createdAt: true,
  assignedUser: { select: { id: true, name: true } },
} as const;

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const status = typeof req.query.status === "string" && ["new", "in_progress", "done"].includes(req.query.status) ? req.query.status : undefined;
  const assignedTo = typeof req.query.assignedTo === "string" && req.query.assignedTo ? req.query.assignedTo : undefined;
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  const employee = isEmployee(req);
  const scope = {
    organizationId: auth.organizationId,
    ...(employee ? { assignedUserId: auth.id } : assignedTo ? { assignedUserId: assignedTo } : {}),
  };
  const [requests, countRows] = await Promise.all([
    prisma.customerRequest.findMany({
      where: {
        ...scope,
        ...(status ? { status } : {}),
        ...(q
          ? {
              OR: [
                { fromName: { contains: q, mode: "insensitive" as const } },
                { fromAddress: { contains: q, mode: "insensitive" as const } },
                { subject: { contains: q, mode: "insensitive" as const } },
                { summary: { contains: q, mode: "insensitive" as const } },
                { body: { contains: q, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ receivedAt: "desc" }],
      take: 100,
      select: requestSelect,
    }),
    prisma.customerRequest.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
  ]);
  const statusCounts: Record<string, number> = { new: 0, in_progress: 0, done: 0 };
  for (const row of countRows) statusCounts[row.status] = row._count._all;
  res.json({ data: requests, meta: responseMeta(req, { aiConfigured: env.aiConfigured, statusCounts }) });
});

const patchSchema = z.object({
  status: z.enum(["new", "in_progress", "done"]).optional(),
  assignedUserId: uuidSchema.nullable().optional(),
});

router.patch("/:id", async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(patchSchema, req.body);
  const existing = await prisma.customerRequest.findFirst({
    where: { id: String(req.params.id), organizationId: auth.organizationId },
    select: { id: true, assignedUserId: true },
  });
  if (!existing) throw notFound("Request not found.");

  const canAssign = auth.role === "owner" || auth.role === "admin";
  if (isEmployee(req) && existing.assignedUserId !== auth.id) {
    throw forbidden("You can only edit requests assigned to you.");
  }
  if (body.assignedUserId !== undefined) {
    if (!canAssign) throw forbidden("Only owners and admins can assign requests.");
    if (body.assignedUserId) {
      const member = await prisma.user.findFirst({
        where: { id: body.assignedUserId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });
      if (!member) throw badRequest("Invalid request body.", { assignedUserId: ["Unknown team member"] });
    }
  }
  if (body.status === undefined && body.assignedUserId === undefined) {
    throw badRequest("Invalid request body.");
  }

  const updated = await prisma.customerRequest.update({
    where: { id: existing.id },
    data: {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.assignedUserId !== undefined ? { assignedUserId: body.assignedUserId } : {}),
    },
    select: requestSelect,
  });
  if (body.assignedUserId !== undefined && body.assignedUserId !== existing.assignedUserId) {
    await logActivity(prisma, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "request.assigned",
      entityType: "customerRequest",
      entityId: existing.id,
      metadata: { assignedUserId: body.assignedUserId },
    });
  }
  res.json({ data: updated, meta: responseMeta(req) });
});

export default router;
