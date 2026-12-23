import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, assertAuthenticated, responseMeta, requireRole } from "../middleware/auth.js";
import { conflict, notFound } from "../lib/errors.js";
import { parseBody, uuidSchema } from "../lib/validation.js";
import { logActivity } from "../lib/activity.js";

const router = Router();
router.use(authenticate);

async function findTemplate(req: Request, id: string) {
  const auth = assertAuthenticated(req);
  if (!uuidSchema.safeParse(id).success) throw notFound("Template not found.");
  const template = await prisma.messageTemplate.findFirst({ where: { id, organizationId: auth.organizationId } });
  if (!template) throw notFound("Template not found.");
  return template;
}

router.get("/", async (req, res) => {
  const auth = assertAuthenticated(req);
  const templates = await prisma.messageTemplate.findMany({
    where: { organizationId: auth.organizationId },
    orderBy: [{ language: "asc" }, { isDefault: "desc" }, { name: "asc" }],
  });
  res.json({ data: templates, meta: responseMeta(req) });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  language: z.enum(["de", "en"]).default("de"),
  body: z.string().trim().min(1).max(1600),
  isDefault: z.boolean().default(false),
});

router.post("/", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const body = parseBody(createSchema, req.body);

  const template = await prisma.$transaction(async (tx) => {
    if (body.isDefault) {
      await tx.messageTemplate.updateMany({
        where: { organizationId: auth.organizationId, language: body.language, isDefault: true },
        data: { isDefault: false },
      });
    }
    const template = await tx.messageTemplate.create({
      data: { organizationId: auth.organizationId, ...body },
    });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "template.created",
      entityType: "message_template",
      entityId: template.id,
    });
    return template;
  });

  res.status(201).json({ data: template, meta: responseMeta(req) });
});

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    language: z.enum(["de", "en"]).optional(),
    body: z.string().trim().min(1).max(1600).optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

router.patch("/:id", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const existing = await findTemplate(req, String(req.params.id));
  const body = parseBody(patchSchema, req.body);
  const language = body.language ?? existing.language;

  const template = await prisma.$transaction(async (tx) => {
    if (body.isDefault) {
      await tx.messageTemplate.updateMany({
        where: { organizationId: auth.organizationId, language, isDefault: true, id: { not: existing.id } },
        data: { isDefault: false },
      });
    }
    const template = await tx.messageTemplate.update({ where: { id: existing.id }, data: body });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "template.updated",
      entityType: "message_template",
      entityId: template.id,
    });
    return template;
  });

  res.json({ data: template, meta: responseMeta(req) });
});

router.delete("/:id", requireRole("owner", "admin"), async (req, res) => {
  const auth = assertAuthenticated(req);
  const existing = await findTemplate(req, String(req.params.id));

  const usedByAutomation = await prisma.automation.count({
    where: { organizationId: auth.organizationId, messageTemplateId: existing.id },
  });
  if (usedByAutomation > 0) {
    throw conflict("TEMPLATE_IN_USE", "This template is used by an automation. Select another template first.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.messageTemplate.delete({ where: { id: existing.id } });
    await logActivity(tx, {
      organizationId: auth.organizationId,
      userId: auth.id,
      action: "template.deleted",
      entityType: "message_template",
      entityId: existing.id,
    });
  });

  res.status(204).end();
});

export default router;
