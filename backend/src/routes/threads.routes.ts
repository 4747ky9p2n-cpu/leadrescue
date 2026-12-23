import { Router, type Request } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, isEmployee, responseMeta } from "../middleware/auth.js";
import { notFound } from "../lib/errors.js";
import { paginationSchema, parseBody, parseQuery, toPageMeta, uuidSchema } from "../lib/validation.js";
import { sendManualMessage, validateMessageContent } from "../lib/messaging.js";

const router = Router();
router.use(authenticate);

function leadScope(req: Request): Prisma.LeadWhereInput {
  const auth = assertAuthenticated(req);
  return isEmployee(req)
    ? { organizationId: auth.organizationId, assignedUserId: auth.id }
    : { organizationId: auth.organizationId };
}

async function findScopedLead(req: Request, id: string) {
  if (!uuidSchema.safeParse(id).success) throw notFound("Conversation not found.");
  const lead = await prisma.lead.findFirst({
    where: { id, ...leadScope(req) },
    select: {
      id: true,
      name: true,
      phone: true,
      status: true,
      assignedUserId: true,
      assignedUser: { select: { id: true, name: true } },
    },
  });
  if (!lead) throw notFound("Conversation not found.");
  return lead;
}

const listQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  unread: z.enum(["true", "false"]).optional(),
});

router.get("/", async (req, res) => {
  const query = parseQuery(listQuerySchema, req.query);
  const where: Prisma.LeadWhereInput = { ...leadScope(req), messages: { some: {} } };

  if (query.q) {
    const q = query.q;
    const digits = q.replace(/[^\d+]/g, "");
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      ...(digits ? [{ phone: { contains: digits } }] : []),
    ];
  }
  if (query.unread === "true") {
    where.messages = { some: { direction: "inbound", readAt: null } };
  }

  const leads = await prisma.lead.findMany({
    where,
    include: {
      assignedUser: { select: { id: true, name: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, direction: true, content: true, status: true, createdAt: true },
      },
      _count: { select: { messages: { where: { direction: "inbound", readAt: null } } } },
    },
  });

  // Newest conversation first. Sorting happens here because it depends on the latest message.
  const threads = leads
    .filter((lead) => lead.messages.length > 0)
    .map((lead) => ({
      lead: {
        id: lead.id,
        name: lead.name,
        phone: lead.phone,
        status: lead.status,
        assignedUser: lead.assignedUser,
      },
      lastMessage: lead.messages[0],
      unreadCount: lead._count.messages,
    }))
    .sort((a, b) => b.lastMessage!.createdAt.getTime() - a.lastMessage!.createdAt.getTime());

  const total = threads.length;
  const start = (query.page - 1) * query.pageSize;
  const pageItems = threads.slice(start, start + query.pageSize);

  res.json({
    data: pageItems,
    meta: responseMeta(req, toPageMeta(total, query.page, query.pageSize)),
  });
});

const messagesQuerySchema = z.object({
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

router.get("/:leadId/messages", async (req, res) => {
  const lead = await findScopedLead(req, String(req.params.leadId));
  const query = parseQuery(messagesQuerySchema, req.query);

  const messages = await prisma.message.findMany({
    where: {
      organizationId: req.user!.organizationId,
      leadId: lead.id,
      ...(query.before ? { createdAt: { lt: query.before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: query.limit + 1,
    select: {
      id: true,
      direction: true,
      content: true,
      status: true,
      errorCode: true,
      isAutomated: true,
      createdAt: true,
      readAt: true,
    },
  });

  const hasMore = messages.length > query.limit;
  const page = messages.slice(0, query.limit).reverse();

  res.json({
    data: { lead, messages: page },
    meta: responseMeta(req, { hasMore }),
  });
});

router.post("/:leadId/read", async (req, res) => {
  const auth = assertAuthenticated(req);
  const lead = await findScopedLead(req, String(req.params.leadId));
  const result = await prisma.message.updateMany({
    where: { organizationId: auth.organizationId, leadId: lead.id, direction: "inbound", readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ data: { updated: result.count }, meta: responseMeta(req) });
});

router.post("/:leadId/messages", async (req, res) => {
  const auth = assertAuthenticated(req);
  const lead = await findScopedLead(req, String(req.params.leadId));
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

export default router;
