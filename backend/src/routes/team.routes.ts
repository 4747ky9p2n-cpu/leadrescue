import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, requireRole, responseMeta } from "../middleware/auth.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { parseBody, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";
import { env } from "../config/env.js";
import { sendEmail } from "../lib/email.js";
import { createInviteToken, inviteUrl } from "../lib/invites.js";
import { PLAN_CATALOG } from "../lib/stripe.js";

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

/* -------------------------------- Invites -------------------------------- */

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum(["admin", "employee"]).default("employee"),
});

router.get("/invites", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const invites = await prisma.invite.findMany({
    where: { organizationId: auth.organizationId, kind: "team", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  res.json({ data: invites, meta: responseMeta(req, { emailConfigured: env.emailConfigured }) });
});

router.post("/invites", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(inviteSchema, req.body);
  if (body.role === "admin" && auth.role !== "owner") {
    throw forbidden("Only the owner can invite admins.");
  }
  const existingUser = await prisma.user.findUnique({ where: { email: body.email } });
  if (existingUser) throw conflict("EMAIL_TAKEN", "A user with this email already exists.");
  const [organization, members, pendingInvites] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: auth.organizationId }, select: { name: true, plan: true } }),
    prisma.user.count({ where: { organizationId: auth.organizationId, isActive: true } }),
    prisma.invite.count({
      where: { organizationId: auth.organizationId, kind: "team", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    }),
  ]);
  const memberLimit = PLAN_CATALOG[organization.plan].limits.members;
  if (members + pendingInvites >= memberLimit) {
    throw conflict("PLAN_LIMIT_REACHED", `Your ${organization.plan} plan allows ${memberLimit} team members. Upgrade the plan to invite more.`);
  }

  const { token, hash } = createInviteToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const invite = await prisma.$transaction(async (tx) => {
    // Only the newest link for an email stays valid.
    await tx.invite.updateMany({
      where: { organizationId: auth.organizationId, email: body.email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const created = await tx.invite.create({
      data: {
        kind: "team",
        organizationId: auth.organizationId,
        email: body.email,
        role: body.role,
        tokenHash: hash,
        invitedById: auth.id,
        expiresAt,
      },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "team.invite_created",
      entityType: "invite",
      entityId: created.id,
      metadata: { role: body.role },
    });
    return created;
  });

  const url = inviteUrl(token);
  const result = await sendEmail({
    to: body.email,
    subject: `Einladung zu ${organization.name} auf MissedLead`,
    text: `Guten Tag,\n\n${auth.name} hat Sie zu ${organization.name} auf MissedLead eingeladen.\n\nKonto erstellen (Link 7 Tage gültig):\n${url}\n\nWenn Sie das nicht erwarten, ignorieren Sie diese E-Mail.`,
  });
  // Without an email provider the link is returned once so the inviter can share it directly.
  res.status(201).json({
    data: { ...invite, emailSent: result.sent, ...(result.sent ? {} : { inviteUrl: url }) },
    meta: responseMeta(req, { emailConfigured: env.emailConfigured }),
  });
});

router.delete("/invites/:id", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const id = String(req.params.id);
  if (!uuidSchema.safeParse(id).success) throw notFound("Invite not found.");
  const result = await prisma.invite.updateMany({
    where: { id, organizationId: auth.organizationId, kind: "team", acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count === 0) throw notFound("Invite not found.");
  res.status(204).end();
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
