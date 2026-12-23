/**
 * Connects an existing Twilio phone number to a customer organization so that
 * webhooks, forwarding and SMS work in live mode.
 *
 * Usage:
 *   npm run phone:connect -- --email owner@kunde.de --number +4930123456 \
 *     [--label "Hauptnummer"] [--forwarding +491701234567] [--message-service MG...]
 *
 * In the Twilio console set:
 *   Voice webhook (HTTP POST):   {WEBHOOK_BASE_URL}/webhooks/twilio/voice
 *   Messaging webhook (POST):    {WEBHOOK_BASE_URL}/webhooks/twilio/message
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { env } from "../src/config/env.js";
import { normalizePhone } from "../src/lib/validation.js";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const usage =
  'Usage: npm run phone:connect -- --email owner@kunde.de --number +4930123456 [--label "Hauptnummer"] [--forwarding +491701234567] [--message-service MG...]';

const email = arg("email")?.trim().toLowerCase();
const rawNumber = arg("number")?.trim();
if (!email || !rawNumber) {
  console.error(usage);
  process.exit(1);
}

let number: string;
let forwarding: string | null = null;
try {
  number = normalizePhone(rawNumber);
  if (arg("forwarding")) forwarding = normalizePhone(arg("forwarding")!);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid phone number.");
  process.exit(1);
}

const user = await prisma.user.findUnique({ where: { email }, include: { organization: { select: { id: true, name: true, mode: true, deletedAt: true } } } });
if (!user || user.organization.deletedAt) {
  console.error("No user found for this email.");
  process.exit(1);
}
if (user.organization.mode !== "live") {
  console.error(`Organization "${user.organization.name}" is in demo mode. Only live organizations can connect real phone numbers.`);
  process.exit(1);
}

const existing = await prisma.phoneNumber.findUnique({ where: { number } });
if (existing && existing.organizationId !== user.organizationId) {
  console.error("This phone number is already connected to another organization.");
  process.exit(1);
}

const phone = await prisma.phoneNumber.upsert({
  where: { number },
  update: {
    label: arg("label")?.trim() || existing?.label || null,
    connectionStatus: "connected",
    active: true,
    messagingServiceId: arg("message-service")?.trim() || existing?.messagingServiceId || null,
  },
  create: {
    organizationId: user.organizationId,
    number,
    label: arg("label")?.trim() || null,
    provider: "twilio",
    connectionStatus: "connected",
    active: true,
    messagingServiceId: arg("message-service")?.trim() || null,
  },
});
if (forwarding) {
  await prisma.organization.update({ where: { id: user.organizationId }, data: { forwardingNumber: forwarding } });
}

console.log(`Connected ${phone.number} to ${user.organization.name}.`);
if (forwarding) console.log(`Calls are forwarded to ${forwarding} (timeout 20 s).`);
else console.log("No forwarding number set: missed calls are recorded immediately and the SMS follow-up runs. Set --forwarding to ring your team first.");
console.log(
  env.webhookBaseUrl
    ? `Twilio webhooks:\n  Voice:     ${env.webhookBaseUrl}/webhooks/twilio/voice\n  Messaging: ${env.webhookBaseUrl}/webhooks/twilio/message`
    : "Set WEBHOOK_BASE_URL and configure Twilio webhooks:\n  Voice:     {WEBHOOK_BASE_URL}/webhooks/twilio/voice\n  Messaging: {WEBHOOK_BASE_URL}/webhooks/twilio/message",
);

await prisma.$disconnect();
