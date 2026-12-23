import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { badRequest, notFound } from "../lib/errors.js";
import { parseBody, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";

const router = Router();
router.use(authenticate);

const memberSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
  _count: { select: { assignedLeads: true } },
} as const;

function presentMember(member: {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: Date;
  _count: { assignedLeads: number };
}) {
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    role: member.role,
    createdAt: member.createdAt,
    assignedLeads: member._count.assignedLeads,
  };
}

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const users = await prisma.user.findMany({
    where: { organizationId: auth.organizationId, isActive: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: memberSelect,
  });
  res.json({ data: users.map(presentMember), meta: responseMeta(req) });
});

/** The owner can switch another member between admin and employee. The owner role itself never changes here. */
router.patch("/:id", requireRole("owner"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const id = String(req.params.id);
  if (!uuidSchema.safeParse(id).success) throw notFound("Team member not found.");

  const body = parseBody(z.object({ role: z.enum(["admin", "employee"]) }), req.body);
  const target = await prisma.user.findFirst({
    where: { id, organizationId: auth.organizationId, isActive: true },
    select: { id: true, role: true },
  });
  if (!target) throw notFound("Team member not found.");
  if (target.id === auth.id) throw badRequest("You cannot change your own role.");
  if (target.role === "owner") throw badRequest("The owner role cannot be changed.");
  if (target.role === body.role) {
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: memberSelect });
    res.json({ data: presentMember(unchanged), meta: responseMeta(req) });
    return;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({ where: { id: target.id }, data: { role: body.role }, select: memberSelect });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "team.role_changed",
      entityType: "user",
      entityId: target.id,
      metadata: { from: target.role, to: body.role },
    });
    return updated;
  });

  res.json({ data: presentMember(updated), meta: responseMeta(req) });
});

export default router;
