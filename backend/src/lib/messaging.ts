import type { OrgMode } from "@prisma/client";
import { env } from "../config/env.js";
import { conflict } from "./errors.js";
import { prisma } from "./prisma.js";
import { twilioSendSms } from "./twilio.js";
import { logActivity } from "./activity.js";
import { monthPeriod } from "./automation.js";

const MAX_SMS_LENGTH = 1600;

export function validateMessageContent(raw: string): string {
  const content = raw.trim();
  if (content.length === 0) throw conflict("EMPTY_MESSAGE", "Message text must not be empty.");
  if (content.length > MAX_SMS_LENGTH) {
    throw conflict("MESSAGE_TOO_LONG", `Message text must not exceed ${MAX_SMS_LENGTH} characters.`);
  }
  return content;
}

/**
 * Manual outbound SMS.
 * Demo mode never sends. In live mode the message goes through Twilio and is stored
 * with its provider id; delivery status arrives via the Twilio status webhook.
 */
export async function sendManualMessage(input: {
  organizationId: string;
  orgMode: OrgMode;
  leadId: string;
  userId: string;
  content: string;
}) {
  if (input.orgMode === "demo") {
    throw conflict(
      "MESSAGING_NOT_CONFIGURED",
      "Demo mode: no message was sent. Connect a telephony and messaging provider to send real SMS.",
    );
  }
  if (!env.twilioConfigured) {
    throw conflict("PROVIDER_NOT_CONFIGURED", "No messaging provider is configured.");
  }

  const [lead, phone] = await Promise.all([
    prisma.lead.findFirst({ where: { id: input.leadId, organizationId: input.organizationId } }),
    prisma.phoneNumber.findFirst({
      where: { organizationId: input.organizationId, active: true, connectionStatus: "connected" },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  if (!lead) throw conflict("LEAD_NOT_FOUND", "Lead not found.");
  if (lead.optedOutAt) throw conflict("OPTED_OUT", "This contact has opted out of SMS.");
  if (!phone) {
    throw conflict("NO_SENDER", "No connected phone number is available to send SMS.");
  }

  const messagingServiceSid = phone.messagingServiceId ?? (env.twilioMessagingServiceSid || undefined);
  const statusCallbackUrl = env.webhookBaseUrl ? `${env.webhookBaseUrl}/webhooks/twilio/message-status` : undefined;
  const result = await twilioSendSms({
    to: lead.phone,
    body: input.content,
    ...(messagingServiceSid ? { messagingServiceSid } : { from: phone.number }),
    statusCallbackUrl,
  });

  const now = new Date();
  const period = monthPeriod(now);
  const [message] = await prisma.$transaction([
    prisma.message.create({
      data: {
        organizationId: input.organizationId,
        leadId: lead.id,
        direction: "outbound",
        content: input.content,
        providerMessageId: result.sid,
        status: "sent",
        isAutomated: false,
        isDemo: false,
        sentAt: now,
      },
      select: {
        id: true,
        direction: true,
        content: true,
        status: true,
        isAutomated: true,
        createdAt: true,
        sentAt: true,
        errorCode: true,
      },
    }),
    prisma.lead.update({ where: { id: lead.id }, data: { lastContactAt: now } }),
    prisma.usageCounter.upsert({
      where: { organizationId_period: { organizationId: input.organizationId, period } },
      create: { organizationId: input.organizationId, period, smsSent: 1 },
      update: { smsSent: { increment: 1 } },
    }),
  ]);
  await logActivity(prisma, {
    organizationId: input.organizationId,
    userId: input.userId,
    action: "message.sent",
    entityType: "lead",
    entityId: lead.id,
    metadata: { messageId: message.id },
  });
  return message;
}
