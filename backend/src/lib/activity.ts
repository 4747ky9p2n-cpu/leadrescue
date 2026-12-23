import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export async function logActivity(
  db: Db,
  input: {
    organizationId: string;
    userId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Prisma.InputJsonValue;
  },
) {
  await db.activityLog.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata,
    },
  });
}

export async function notify(
  db: Db,
  input: {
    organizationId: string;
    userId?: string | null;
    type: "new_lead" | "incoming_message" | "failed_delivery" | "callback_due" | "automation_error" | "team_invite";
    message: string;
    entityType?: string;
    entityId?: string;
  },
) {
  await db.notification.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId ?? null,
      type: input.type,
      message: input.message,
      entityType: input.entityType,
      entityId: input.entityId,
    },
  });
}
