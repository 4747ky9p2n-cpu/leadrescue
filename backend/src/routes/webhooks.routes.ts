/**
 * Public Twilio webhooks. Every request must carry a valid X-Twilio-Signature
 * (validated against TWILIO_AUTH_TOKEN). Processing is idempotent: Twilio retries
 * and duplicate deliveries are acknowledged but handled only once.
 */
import express, { Router, type Request, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { escapeXml, isValidTwilioSignature, twilioPublicUrl } from "../lib/twilio.js";
import { handleMissedCall } from "../lib/automation.js";
import { logActivity, notify } from "../lib/activity.js";

const router = Router();
router.use(express.urlencoded({ extended: false, limit: "100kb" }));

function twiml(res: Response, status: number, body = "<Response/>") {
  res.status(status).type("text/xml").send(body);
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

/** Returns the WebhookEvent id when this event is new, or null for a duplicate delivery. */
async function claimEvent(eventKey: string): Promise<string | null> {
  try {
    const event = await prisma.webhookEvent.create({ data: { provider: "twilio", eventKey, status: "received" } });
    return event.id;
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

async function markEvent(id: string, status: "processed" | "ignored" | "failed", error?: string) {
  await prisma.webhookEvent
    .update({ where: { id }, data: { status, processedAt: new Date(), error: error?.slice(0, 300) ?? null } })
    .catch(() => {});
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

router.use((_req, res, next) => {
  if (!env.twilioConfigured) {
    res.status(503).json({ error: { code: "PROVIDER_NOT_CONFIGURED", message: "Twilio is not configured." } });
    return;
  }
  next();
});

/* ----------------------------- Incoming call ----------------------------- */

router.post("/voice", async (req: Request, res: Response) => {
  if (!isValidTwilioSignature(req)) return twiml(res, 403);
  const callSid = text(req.body.CallSid);
  const from = text(req.body.From);
  const to = text(req.body.To);
  if (!callSid || !from || !to) return twiml(res, 400);

  const eventId = await claimEvent(`twilio:voice:${callSid}:incoming`);
  if (!eventId) return twiml(res, 200);

  const phone = await prisma.phoneNumber.findFirst({
    where: { number: to, active: true },
    include: { organization: { select: { id: true, mode: true, deletedAt: true, forwardingNumber: true } } },
  });
  if (!phone || phone.organization.deletedAt || phone.organization.mode !== "live" || phone.connectionStatus !== "connected") {
    await markEvent(eventId, "ignored", "no live phone number");
    return twiml(res, 200);
  }

  const callerName = text(req.body.CallerName).slice(0, 120) || null;
  // Final status (answered / missed) arrives with voice-status.
  await prisma.call.upsert({
    where: { providerCallId: callSid },
    update: {},
    create: {
      organizationId: phone.organizationId,
      phoneNumberId: phone.id,
      callerNumber: from,
      callerName,
      direction: "inbound",
      status: "missed",
      startedAt: new Date(),
      providerCallId: callSid,
      isDemo: false,
    },
  });

  const forwarding = phone.organization.forwardingNumber;
  if (forwarding) {
    const action = twilioPublicUrl(req).replace(/\/voice$/, "/voice-status");
    await markEvent(eventId, "processed");
    return twiml(
      res,
      200,
      `<Response><Dial timeout="20" action="${escapeXml(action)}" method="POST">${escapeXml(forwarding)}</Dial></Response>`,
    );
  }

  // No forwarding number: treat the call as missed immediately so the SMS follow-up can run.
  await markEvent(eventId, "processed");
  const missedEvent = await claimEvent(`twilio:missed:${callSid}`);
  if (missedEvent) {
    try {
      const call = await prisma.call.findUniqueOrThrow({ where: { providerCallId: callSid }, select: { id: true } });
      await handleMissedCall(call.id);
      await markEvent(missedEvent, "processed");
    } catch (error) {
      await markEvent(missedEvent, "failed", error instanceof Error ? error.message : "error");
    }
  }
  return twiml(res, 200);
});

/* -------------------------- Forwarding result ---------------------------- */

router.post("/voice-status", async (req: Request, res: Response) => {
  if (!isValidTwilioSignature(req)) return twiml(res, 403);
  const callSid = text(req.body.CallSid);
  const dialStatus = text(req.body.DialCallStatus);
  const duration = Number(req.body.DialCallDuration ?? 0) || 0;
  if (!callSid || !dialStatus) return twiml(res, 400);

  const call = await prisma.call.findUnique({ where: { providerCallId: callSid } });
  if (!call) return twiml(res, 200);

  const answered = dialStatus === "completed";
  await prisma.call.update({
    where: { id: call.id },
    data: { status: answered ? "answered" : "missed", duration: answered ? duration : 0, endedAt: new Date() },
  });

  if (!answered) {
    // One follow-up per call, even when Twilio retries the status callback.
    const missedEvent = await claimEvent(`twilio:missed:${callSid}`);
    if (missedEvent) {
      try {
        await handleMissedCall(call.id);
        await markEvent(missedEvent, "processed");
      } catch (error) {
        await markEvent(missedEvent, "failed", error instanceof Error ? error.message : "error");
      }
    }
  }
  return twiml(res, 200);
});

/* ----------------------------- Inbound SMS ------------------------------- */

const STOP_WORDS = ["STOP", "STOPP", "ABMELDEN", "ABMELDUNG", "UNSUBSCRIBE", "QUIT"];

router.post("/message", async (req: Request, res: Response) => {
  if (!isValidTwilioSignature(req)) return twiml(res, 403);
  const messageSid = text(req.body.MessageSid);
  const from = text(req.body.From);
  const to = text(req.body.To);
  const body = text(req.body.Body).slice(0, 1600);
  if (!messageSid || !from || !to) return twiml(res, 400);

  const eventId = await claimEvent(`twilio:message:${messageSid}:inbound`);
  if (!eventId) return twiml(res, 200);

  const phone = await prisma.phoneNumber.findFirst({
    where: { number: to, active: true },
    include: { organization: { select: { id: true, mode: true, deletedAt: true } } },
  });
  if (!phone || phone.organization.deletedAt || phone.organization.mode !== "live") {
    await markEvent(eventId, "ignored", "no live phone number");
    return twiml(res, 200);
  }

  const now = new Date();
  let lead = await prisma.lead.findFirst({
    where: { organizationId: phone.organizationId, phone: from },
    orderBy: { createdAt: "desc" },
  });
  if (!lead) {
    lead = await prisma.lead.create({
      data: { organizationId: phone.organizationId, phone: from, status: "new", lastContactAt: now, isDemo: false },
    });
  }

  const message = await prisma.message.create({
    data: {
      organizationId: phone.organizationId,
      leadId: lead.id,
      direction: "inbound",
      content: body,
      providerMessageId: messageSid,
      status: "received",
      isDemo: false,
    },
  });
  await prisma.lead.update({ where: { id: lead.id }, data: { lastContactAt: now } });

  const optedOut = STOP_WORDS.includes(body.toUpperCase());
  if (optedOut) {
    // A STOP applies to the phone number, so every lead of that number is blocked.
    await prisma.lead.updateMany({ where: { organizationId: phone.organizationId, phone: from }, data: { optedOutAt: now } });
    await prisma.excludedNumber.upsert({
      where: { organizationId_number: { organizationId: phone.organizationId, number: from } },
      create: { organizationId: phone.organizationId, number: from, reason: "SMS STOP" },
      update: {},
    });
  }

  await logActivity(prisma, {
    organizationId: phone.organizationId,
    action: "message.received",
    entityType: "lead",
    entityId: lead.id,
    metadata: { messageId: message.id },
  });
  await notify(prisma, {
    organizationId: phone.organizationId,
    userId: lead.assignedUserId,
    type: "incoming_message",
    message: "Neue SMS-Antwort eingegangen.",
    entityType: "lead",
    entityId: lead.id,
  });
  await markEvent(eventId, "processed");
  // Empty TwiML: no automatic content reply.
  return twiml(res, 200);
});

/* --------------------------- Outbound SMS status ------------------------- */

router.post("/message-status", async (req: Request, res: Response) => {
  if (!isValidTwilioSignature(req)) return twiml(res, 403);
  const messageSid = text(req.body.MessageSid);
  const status = text(req.body.MessageStatus);
  const errorCode = text(req.body.ErrorCode) || null;
  if (!messageSid || !status) return res.status(400).end();

  const message = await prisma.message.findUnique({ where: { providerMessageId: messageSid } });
  if (!message) return res.status(204).end();

  if (status === "delivered") {
    await prisma.message.update({ where: { id: message.id }, data: { status: "delivered" } });
  } else if (status === "failed" || status === "undelivered") {
    await prisma.message.update({ where: { id: message.id }, data: { status: "failed", errorCode } });
    await notify(prisma, {
      organizationId: message.organizationId,
      type: "failed_delivery",
      message: "Eine SMS konnte nicht zugestellt werden.",
      entityType: "lead",
      entityId: message.leadId ?? undefined,
    });
  }
  return res.status(204).end();
});

export default router;
