/**
 * Stripe webhook handler. Mounted with express.raw before the JSON parser so the
 * signature is verified over the exact raw payload. Events are processed idempotently
 * (Stripe retries carry the same event id).
 */
import type { Request, Response } from "express";
import type { Prisma, SubscriptionStatus } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { isPlan, planForPriceId, verifyStripeSignature } from "../lib/stripe.js";
import { logActivity } from "../lib/activity.js";

interface StripeObject {
  id?: string;
  customer?: string;
  subscription?: string | null;
  status?: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  items?: { data?: { price?: { id?: string }; current_period_end?: number }[] };
}

interface StripeEvent {
  id?: string;
  type?: string;
  data?: { object?: StripeObject };
}

function mapStatus(stripeStatus: string | undefined): SubscriptionStatus {
  if (stripeStatus === "active") return "active";
  if (stripeStatus === "trialing") return "trialing";
  if (stripeStatus === "canceled" || stripeStatus === "incomplete_expired") return "canceled";
  if (stripeStatus === "past_due" || stripeStatus === "unpaid" || stripeStatus === "incomplete") return "past_due";
  return "past_due";
}

async function findSubscription(object: StripeObject) {
  if (object.id) {
    const bySubscription = await prisma.subscription.findUnique({ where: { stripeSubscriptionId: object.id } });
    if (bySubscription) return bySubscription;
  }
  if (object.customer) {
    const byCustomer = await prisma.subscription.findUnique({ where: { stripeCustomerId: object.customer } });
    if (byCustomer) return byCustomer;
  }
  const organizationId = object.metadata?.organizationId ?? object.client_reference_id;
  if (organizationId) {
    const byOrg = await prisma.subscription.findUnique({ where: { organizationId } });
    if (byOrg) return byOrg;
  }
  return null;
}

async function syncSubscription(object: StripeObject, forcedStatus?: SubscriptionStatus) {
  const existing = await findSubscription(object);
  if (!existing) return;
  const planFromMeta = isPlan(object.metadata?.plan) ? object.metadata!.plan : null;
  const planFromPrice = planForPriceId(object.items?.data?.[0]?.price?.id);
  const plan = planFromMeta ?? planFromPrice ?? existing.plan;
  const status = forcedStatus ?? mapStatus(object.status);
  const periodEndSeconds = object.current_period_end ?? object.items?.data?.[0]?.current_period_end;

  const data: Prisma.SubscriptionUpdateInput = {
    plan,
    status,
    stripeSubscriptionId: object.id ?? existing.stripeSubscriptionId,
    stripeCustomerId: object.customer ?? existing.stripeCustomerId,
    cancelAtPeriodEnd: object.cancel_at_period_end ?? false,
    ...(periodEndSeconds ? { currentPeriodEnd: new Date(periodEndSeconds * 1000) } : {}),
  };
  await prisma.subscription.update({ where: { id: existing.id }, data });
  await prisma.organization.update({
    where: { id: existing.organizationId },
    data: { plan, subscriptionStatus: status },
  });
  await logActivity(prisma, {
    organizationId: existing.organizationId,
    action: "billing.subscription_updated",
    entityType: "organization",
    entityId: existing.organizationId,
    metadata: { plan, status },
  });
}

async function handleStripeEvent(event: StripeEvent) {
  const object = event.data?.object ?? {};
  switch (event.type) {
    case "checkout.session.completed": {
      const organizationId = object.client_reference_id ?? object.metadata?.organizationId ?? null;
      if (organizationId) {
        const existing = await prisma.subscription.findUnique({ where: { organizationId } });
        const plan = isPlan(object.metadata?.plan) ? object.metadata!.plan : existing?.plan ?? "starter";
        if (existing) {
          await prisma.subscription.update({
            where: { id: existing.id },
            data: {
              plan,
              status: "active",
              stripeCustomerId: object.customer ?? existing.stripeCustomerId,
              stripeSubscriptionId: typeof object.subscription === "string" ? object.subscription : existing.stripeSubscriptionId,
            },
          });
          await prisma.organization.update({ where: { id: organizationId }, data: { plan, subscriptionStatus: "active" } });
          await logActivity(prisma, {
            organizationId,
            action: "billing.checkout_completed",
            entityType: "organization",
            entityId: organizationId,
            metadata: { plan },
          });
        }
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
      await syncSubscription(object);
      break;
    case "customer.subscription.deleted":
      await syncSubscription(object, "canceled");
      break;
    case "invoice.payment_failed": {
      const existing = object.customer ? await prisma.subscription.findUnique({ where: { stripeCustomerId: object.customer } }) : null;
      if (existing) {
        await prisma.subscription.update({ where: { id: existing.id }, data: { status: "past_due" } });
        await prisma.organization.update({ where: { id: existing.organizationId }, data: { subscriptionStatus: "past_due" } });
      }
      break;
    }
    default:
      break;
  }
}

export async function stripeWebhookHandler(req: Request, res: Response) {
  if (!env.stripeConfigured || !env.stripeWebhookSecret) {
    res.status(503).json({ error: { code: "BILLING_NOT_CONFIGURED", message: "Billing is not configured." } });
    return;
  }
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyStripeSignature(raw, req.header("stripe-signature"), env.stripeWebhookSecret)) {
    res.status(400).json({ error: { code: "INVALID_SIGNATURE", message: "Invalid Stripe signature." } });
    return;
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(raw.toString("utf8")) as StripeEvent;
  } catch {
    res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid payload." } });
    return;
  }
  if (!event.id || !event.type) {
    res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid event." } });
    return;
  }

  const eventKey = `stripe:${event.id}`;
  try {
    await prisma.webhookEvent.create({ data: { provider: "stripe", eventKey, status: "received" } });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") {
      res.json({ received: true, duplicate: true });
      return;
    }
    throw error;
  }

  try {
    await handleStripeEvent(event);
    await prisma.webhookEvent.update({ where: { eventKey }, data: { status: "processed", processedAt: new Date() } });
    res.json({ received: true });
  } catch (error) {
    await prisma.webhookEvent
      .update({ where: { eventKey }, data: { status: "failed", processedAt: new Date(), error: error instanceof Error ? error.message.slice(0, 300) : "error" } })
      .catch(() => {});
    throw error;
  }
}
