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
  const employee = isEmployee(req);
  const requests = await prisma.customerRequest.findMany({
    where: {
      organizationId: auth.organizationId,
      ...(status ? { status } : {}),
      ...(employee ? { assignedUserId: auth.id } : assignedTo ? { assignedUserId: assignedTo } : {}),
    },
    orderBy: [{ receivedAt: "desc" }],
    take: 100,
    select: requestSelect,
  });
  res.json({ data: requests, meta: responseMeta(req, { aiConfigured: env.aiConfigured }) });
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
