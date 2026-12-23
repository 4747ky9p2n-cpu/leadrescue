import { Router, type Request } from "express";
import { z } from "zod";
import type { LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import {
  normalizePhone,
  paginationSchema,
  parseBody,
  parseQuery,
  toPageMeta,
  uuidSchema,
} from "../lib/validation.js";
import { logActivity, notify } from "../lib/activity.js";
import { sendManualMessage, validateMessageContent } from "../lib/messaging.js";
import { suggestReply } from "../lib/ai.js";

const router = Router();
router.use(authenticate);

const LEAD_STATUSES = ["new", "contacted", "callback_scheduled", "interested", "converted", "lost"] as const;
const CONTACT_MADE_STATUSES: LeadStatus[] = ["contacted", "callback_scheduled", "interested", "converted"];
const OPEN_STATUSES: LeadStatus[] = ["new", "contacted", "callback_scheduled", "interested"];

function leadScope(req: Request): Prisma.LeadWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? { organizationId: auth.organizationId, assignedUserId: auth.id }
    : { organizationId: auth.organizationId };
}

const listQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  assignedTo: z.union([z.literal("unassigned"), uuidSchema]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  sort: z.enum(["createdAt", "updatedAt", "name", "status", "nextCallbackAt"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

router.get("/", async (req, res) => {
  const query = parseQuery(listQuerySchema, req.query);
  const scope = leadScope(req);
  const where: Prisma.LeadWhereInput = { ...scope };

  if (query.q) {
    const q = query.q;
    const digits = q.replace(/[^\d+]/g, "");
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { company: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      ...(digits ? [{ phone: { contains: digits } }] : []),
    ];
  }
  if (query.status) where.status = query.status;
  if (query.assignedTo === "unassigned") where.assignedUserId = null;
  else if (query.assignedTo) where.assignedUserId = query.assignedTo;
  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lt: query.to } : {}),
    };
  }

  const [total, leads, statusGroups] = await Promise.all([
    prisma.lead.count({ where }),
    prisma.lead.findMany({
      where,
      orderBy: { [query.sort]: query.order },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        assignedUser: { select: { id: true, name: true } },
        call: { select: { id: true, status: true, startedAt: true, duration: true } },
        _count: { select: { messages: true, notes: true } },
      },
    }),
    prisma.lead.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
  ]);

  const statusCounts: Record<string, number> = Object.fromEntries(LEAD_STATUSES.map((status) => [status, 0]));
  for (const group of statusGroups) statusCounts[group.status] = group._count._all;

  res.json({
    data: leads,
    meta: responseMeta(req, { ...toPageMeta(total, query.page, query.pageSize), statusCounts }),
  });
});

const createSchema = z.object({
  name: z.string().trim().max(120).optional(),
  phone: z.string().trim().min(5).max(32),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  company: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  assignedUserId: uuidSchema.nullable().optional(),
});

router.post("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(createSchema, req.body);
  const phone = normalizePhone(body.phone);

  let assignedUserId = body.assignedUserId ?? null;
  if (isEmployee(req)) {
    // Employees can only create leads for themselves.
    assignedUserId = auth.id;
  } else if (assignedUserId) {
    const assignee = await prisma.user.findFirst({
      where: { id: assignedUserId, organizationId: auth.organizationId, isActive: true },
      select: { id: true },
    });
    if (!assignee) throw badRequest("Assigned user does not belong to this organization.");
  }

  const lead = await prisma.$transaction(async (tx) => {
    const lead = await tx.lead.create({
      data: {
        organizationId: auth.organizationId,
        name: body.name || null,
        phone,
        email: body.email || null,
        company: body.company || null,
        description: body.description || null,
        assignedUserId,
        isDemo: auth.orgMode === "demo",
      },
      include: {
        assignedUser: { select: { id: true, name: true } },
        call: { select: { id: true, status: true, startedAt: true, duration: true } },
      },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "lead.created",
      entityType: "lead",
      entityId: lead.id,
      metadata: { source: "manual" },
    });
    if (assignedUserId && assignedUserId !== auth.id) {
      await notify(tx, {
        organizationId: auth.organizationId,
        userId: assignedUserId,
        type: "new_lead",
        message: `Ein neuer Lead wurde Ihnen zugewiesen: ${lead.name ?? lead.phone}`,
        entityType: "lead",
        entityId: lead.id,
      });
    }
    return lead;
  });

  res.status(201).json({ data: lead, meta: responseMeta(req) });
});

async function findScopedLead(req: Request, id: string) {
  if (!uuidSchema.safeParse(id).success) throw notFound("Lead not found.");
  const lead = await prisma.lead.findFirst({
    where: { id, ...leadScope(req) },
    include: {
      assignedUser: { select: { id: true, name: true } },
      call: {
        select: {
          id: true,
          status: true,
          startedAt: true,
          endedAt: true,
          duration: true,
          callerNumber: true,
          followUpStatus: true,
          phoneNumber: { select: { id: true, number: true, label: true } },
        },
      },
    },
  });
  // 404 instead of 403 so foreign IDs do not reveal that they exist.
  if (!lead) throw notFound("Lead not found.");
  return lead;
}

router.get("/:id", async (req, res) => {
  const lead = await findScopedLead(req, String(req.params.id));
  const [messages, notes] = await Promise.all([
    prisma.message.findMany({
      where: { organizationId: lead.organizationId, leadId: lead.id },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        direction: true,
        content: true,
        status: true,
        isAutomated: true,
        createdAt: true,
        readAt: true,
        errorCode: true,
      },
    }),
    prisma.leadNote.findMany({
      where: { organizationId: lead.organizationId, leadId: lead.id },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { id: true, name: true } } },
    }),
  ]);

  res.json({
    data: {
      ...lead,
      messages: messages.map((message) => ({
        ...message,
        readAt: message.readAt ? message.readAt.toISOString() : null,
      })),
      notes: notes.map((note) => ({
        id: note.id,
        body: note.body,
        createdAt: note.createdAt,
        user: note.user,
      })),
    },
    meta: responseMeta(req),
  });
});

const patchSchema = z
  .object({
    name: z.string().trim().max(120).nullable().optional(),
    email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
    company: z.string().trim().max(120).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(LEAD_STATUSES).optional(),
    assignedUserId: uuidSchema.nullable().optional(),
    nextCallbackAt: z.coerce.date().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/:id", async (req, res) => {
  const auth = assertAuthenticated(req);
  const lead = await findScopedLead(req, String(req.params.id));
  const body = parseBody(patchSchema, req.body);

  if (isEmployee(req) && body.assignedUserId !== undefined) {
    throw forbidden("Only owners and admins can assign leads.");
  }
  if (body.assignedUserId !== undefined && body.assignedUserId !== lead.assignedUserId) {
    if (body.assignedUserId) {
      const assignee = await prisma.user.findFirst({
        where: { id: body.assignedUserId, organizationId: auth.organizationId, isActive: true },
        select: { id: true },
      });
      if (!assignee) throw badRequest("Assigned user does not belong to this organization.");
    }
  }

  const statusChanged = body.status !== undefined && body.status !== lead.status;
  const assigneeChanged = body.assignedUserId !== undefined && body.assignedUserId !== lead.assignedUserId;
  const editedFields = (["name", "email", "company", "description", "nextCallbackAt"] as const).filter(
    (field) => body[field] !== undefined,
  );

  const data: Prisma.LeadUpdateInput = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.email !== undefined) data.email = body.email;
  if (body.company !== undefined) data.company = body.company;
  if (body.description !== undefined) data.description = body.description;
  if (body.nextCallbackAt !== undefined) data.nextCallbackAt = body.nextCallbackAt;
  if (body.status !== undefined) data.status = body.status;
  if (body.assignedUserId !== undefined) data.assignedUser = body.assignedUserId ? { connect: { id: body.assignedUserId } } : { disconnect: true };
  if (statusChanged && body.status && CONTACT_MADE_STATUSES.includes(body.status)) {
    data.lastContactAt = new Date();
  }

  const updated = await prisma.$transaction(async (tx) => {
    const updated = await tx.lead.update({
      where: { id: lead.id },
      data,
      include: {
        assignedUser: { select: { id: true, name: true } },
        call: { select: { id: true, status: true, startedAt: true, duration: true } },
      },
    });
    if (statusChanged) {
      await logActivity(tx, {
        organizationId: auth.organizationId,
        userId: auth.id,
        action: "lead.status_changed",
        entityType: "lead",
        entityId: lead.id,
        metadata: { from: lead.status, to: body.status },
      });
    }
    if (assigneeChanged) {
      await logActivity(tx, {
        organizationId: auth.organizationId,
        userId: auth.id,
        action: "lead.assigned",
        entityType: "lead",
        entityId: lead.id,
        metadata: { from: lead.assignedUserId, to: body.assignedUserId ?? null },
      });
      if (body.assignedUserId && body.assignedUserId !== auth.id) {
        await notify(tx, {
          organizationId: auth.organizationId,
          userId: body.assignedUserId,
          type: "new_lead",
          message: `Ein neuer Lead wurde Ihnen zugewiesen: ${updated.name ?? updated.phone}`,
          entityType: "lead",
          entityId: lead.id,
        });
      }
    }
    if (editedFields.length > 0) {
      await logActivity(tx, {
        organizationId: auth.organizationId,
        userId: auth.id,
        action: "lead.updated",
        entityType: "lead",
        entityId: lead.id,
        metadata: { fields: editedFields },
      });
    }
    return updated;
  });

  res.json({ data: updated, meta: responseMeta(req) });
});

router.get("/:id/notes", async (req, res) => {
  const lead = await findScopedLead(req, String(req.params.id));
  const notes = await prisma.leadNote.findMany({
    where: { organizationId: lead.organizationId, leadId: lead.id },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { id: true, name: true } } },
  });
  res.json({
    data: notes.map((note) => ({ id: note.id, body: note.body, createdAt: note.createdAt, user: note.user })),
    meta: responseMeta(req),
  });
});

router.post("/:id/notes", async (req, res) => {
  const auth = assertAuthenticated(req);
  const lead = await findScopedLead(req, String(req.params.id));
  const body = parseBody(z.object({ body: z.string().trim().min(1).max(4000) }), req.body);

  const note = await prisma.$transaction(async (tx) => {
    const note = await tx.leadNote.create({
      data: { organizationId: auth.organizationId, leadId: lead.id, userId: auth.id, body: body.body },
      include: { user: { select: { id: true, name: true } } },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "lead.note_added",
      entityType: "lead",
      entityId: lead.id,
    });
    return note;
  });

  res.status(201).json({
    data: { id: note.id, body: note.body, createdAt: note.createdAt, user: note.user },
    meta: responseMeta(req),
  });
});

router.get("/:id/timeline", async (req, res) => {
  const lead = await findScopedLead(req, String(req.params.id));
  const [messages, notes, logs] = await Promise.all([
    prisma.message.findMany({
      where: { organizationId: lead.organizationId, leadId: lead.id },
      select: { id: true, direction: true, content: true, status: true, createdAt: true, isAutomated: true },
    }),
    prisma.leadNote.findMany({
      where: { organizationId: lead.organizationId, leadId: lead.id },
      include: { user: { select: { id: true, name: true } } },
    }),
    prisma.activityLog.findMany({
      where: { organizationId: lead.organizationId, entityType: "lead", entityId: lead.id },
      include: { user: { select: { id: true, name: true } } },
    }),
  ]);

  type TimelineItem = {
    type: "message" | "note" | "activity";
    id: string;
    timestamp: Date;
    data: Record<string, unknown>;
  };

  const items: TimelineItem[] = [
    ...messages.map((message) => ({
      type: "message" as const,
      id: message.id,
      timestamp: message.createdAt,
      data: { direction: message.direction, content: message.content, status: message.status, isAutomated: message.isAutomated },
    })),
    ...notes.map((note) => ({
      type: "note" as const,
      id: note.id,
      timestamp: note.createdAt,
      data: { body: note.body, user: note.user },
    })),
    ...logs.map((log) => ({
      type: "activity" as const,
      id: log.id,
      timestamp: log.createdAt,
      data: { action: log.action, metadata: log.metadata, user: log.user },
    })),
  ].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  res.json({ data: items.slice(0, 200), meta: responseMeta(req) });
});

router.post("/:id/suggest-reply", async (req, res) => {
  const lead = await findScopedLead(req, String(req.params.id));
  const result = await suggestReply(lead.id, lead.organizationId);
  res.json({
    data: { ...result, disclaimer: "KI-Vorschlag – nicht geprüft" },
    meta: responseMeta(req),
  });
});

router.post("/:id/messages", async (req, res) => {
  const auth = assertAuthenticated(req);
  const lead = await findScopedLead(req, String(req.params.id));
  const body = parseBody(z.object({ content: z.string().min(1).max(1600) }), req.body);
  const content = validateMessageContent(body.content);
  const message = await sendManualMessage({
    organizationId: auth.organizationId,
    orgMode: auth.orgMode,
    leadId: lead.id,
    userId: auth.id,
    content,
  });
  res.status(201).json({ data: message, meta: responseMeta(req) });
});

export { OPEN_STATUSES };
export default router;
