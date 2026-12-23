/**
 * Demo seed for MissedLead.
 * Creates one organization in demo mode with realistic sample data for 90 days.
 * All records carry isDemo = true. No provider IDs are set (no fake Twilio data).
 *
 * Run: npm run db:seed        (skips when the demo organization already exists)
 *      npm run db:seed -- --reset   (deletes and recreates the demo organization)
 */
import "dotenv/config";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import type { CallStatus, LeadStatus, MessageStatus } from "@prisma/client";

const prisma = new PrismaClient();

const OWNER_EMAIL = "owner@demo.missedlead.de";
const DEMO_PASSWORD = "Demo1234!";

function mulberry32(seed: number) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261223);
const pick = <T,>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
const chance = (p: number) => rng() < p;
const int = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;
const minutes = (n: number) => n * 60 * 1000;
const hours = (n: number) => n * 60 * 60 * 1000;
const days = (n: number) => n * 24 * 60 * 60 * 1000;

const DE_TEMPLATE =
  "Guten Tag! Wir haben Ihren Anruf leider verpasst. Worum geht es bei Ihrer Anfrage? Wir melden uns schnellstmöglich bei Ihnen.";
const EN_TEMPLATE =
  "Hello! Sorry we missed your call. How can we help you? Our team will get back to you as soon as possible.";
const CALLBACK_TEMPLATE_DE =
  "Guten Tag! Wir haben Ihren Anruf verpasst und rufen Sie gerne zurück. Wann passt es Ihnen am besten?";

const FIRST_NAMES = [
  "Anna", "Markus", "Sabine", "Thomas", "Julia", "Michael", "Katrin", "Stefan", "Petra", "Andreas",
  "Nicole", "Daniel", "Claudia", "Christian", "Martina", "Jan", "Birgit", "Frank", "Sandra", "Martin",
  "Kerstin", "Oliver", "Petra", "Jörg", "Melanie", "Ralf", "Anja", "Holger", "Tanja", "Uwe",
];
const LAST_NAMES = [
  "Weber", "Hoffmann", "Schneider", "Wagner", "Becker", "Schulz", "Koch", "Richter", "Klein", "Wolf",
  "Neumann", "Schwarz", "Zimmermann", "Braun", "Krüger", "Hartmann", "Lange", "Werner", "Krause", "Meier",
];
const COMPANIES = [
  "Hausverwaltung Spreeblick", "Bäckerei Krumm", "Kanzlei Berger & Partner", "Praxis Dr. Sommer",
  "Restaurant Lindenhof", "Autohaus Ost", "Salon Haarwerk", "Kita Sonnenschein", null, null, null,
];
const INBOUND_TEXTS = [
  "Hallo, unsere Heizung ist ausgefallen. Können Sie morgen vorbeikommen?",
  "Guten Tag, die Therme macht kein warmes Wasser. Wann können Sie kommen?",
  "Bitte rufen Sie mich zurück, es ist dringend!",
  "Ich habe eine Frage zu Ihrem Angebot vom letzten Monat.",
  "Können Sie diese Woche noch einen Termin für die Wartung machen?",
  "Bei uns tropft der Wasserhahn im Bad. Was kostet die Reparatur ungefähr?",
  "Wir brauchen ein Angebot für einen neuen Heizkörper.",
  "Danke, morgen um 9 Uhr passt gut.",
  "Leider hat sich das erledigt, danke.",
];
const OUTBOUND_TEXTS = [
  "Guten Tag, danke für Ihre Nachricht. Wir rufen Sie in Kürze zurück.",
  "Gerne kommen wir morgen zwischen 8 und 10 Uhr vorbei.",
  "Wir haben Ihren Rückrufwunsch notiert und melden uns heute noch.",
];
const NOTE_TEXTS = [
  "Telefonisch erreicht. Termin für Donnerstag abgestimmt.",
  "Zweimal versucht, Mailbox. Rückruf morgen Vormittag.",
  "Kunde möchte ein Angebot per E-Mail.",
  "Anfrage passt nicht zum Leistungsumfang, höflich abgelehnt.",
  "Kunde ist Bestandskunde, jährliche Wartung.",
];

const DEFAULT_SETTINGS = {
  delaySeconds: 30,
  duplicatePrevention: true,
  maxMessagesPerNumberPerDay: 1,
  quietHours: { enabled: false, start: "20:00", end: "07:00" },
  respondOutsideWorkingHours: false,
};
const DEFAULT_WORKING_HOURS = {
  timezone: "Europe/Berlin",
  days: {
    mon: { open: "08:00", close: "17:00" },
    tue: { open: "08:00", close: "17:00" },
    wed: { open: "08:00", close: "17:00" },
    thu: { open: "08:00", close: "17:00" },
    fri: { open: "08:00", close: "17:00" },
    sat: null,
    sun: null,
  },
};

function randomCallerNumber(): string {
  const prefix = pick(["170", "160", "151", "176", "157", "152"]);
  const digits = String(int(1000000, 9999999));
  return `+49${prefix}${digits}`;
}

async function main() {
  const reset = process.argv.includes("--reset");

  const existing = await prisma.organization.findFirst({ where: { email: "kontakt@nordwind-haustechnik.example" } });
  if (existing) {
    if (!reset) {
      console.log("Demo organization already exists. Use --reset to recreate it.");
      return;
    }
    await prisma.organization.delete({ where: { id: existing.id } });
    console.log("Removed existing demo organization.");
    // Also remove test organizations created by the smoke script.
    const removed = await prisma.organization.deleteMany({ where: { email: { endsWith: "@test.example" } } });
    if (removed.count > 0) console.log(`Removed ${removed.count} smoke-test organization(s).`);
  }

  const now = new Date();
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const orgId = crypto.randomUUID();
  const templateDeId = crypto.randomUUID();
  const templateEnId = crypto.randomUUID();
  const templateCallbackId = crypto.randomUUID();
  const phoneNumberId = crypto.randomUUID();
  const automationId = crypto.randomUUID();
  const mainNumber = "+493055501230";

  const staff = [
    { id: crypto.randomUUID(), name: "Lena Brandt", email: OWNER_EMAIL, role: "owner" as const },
    { id: crypto.randomUUID(), name: "Tobias Krüger", email: "admin@demo.missedlead.de", role: "admin" as const },
    { id: crypto.randomUUID(), name: "Miriam Scholz", email: "employee@demo.missedlead.de", role: "employee" as const },
    { id: crypto.randomUUID(), name: "Daniel Öztürk", email: "employee2@demo.missedlead.de", role: "employee" as const },
  ];
  const owner = staff[0]!;
  const nonOwnerStaff = staff.slice(1);

  const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  await prisma.$transaction(async (tx) => {
    await tx.organization.create({
      data: {
        id: orgId,
        name: "Nordwind Haustechnik GmbH",
        email: "kontakt@nordwind-haustechnik.example",
        plan: "professional",
        subscriptionStatus: "active",
        mode: "demo",
        timezone: "Europe/Berlin",
        locale: "de",
        country: "DE",
      },
    });
    await tx.user.createMany({
      data: staff.map((member) => ({
        id: member.id,
        organizationId: orgId,
        name: member.name,
        email: member.email,
        role: member.role,
        passwordHash,
        emailVerified: true,
        isActive: true,
      })),
    });
    await tx.phoneNumber.create({
      data: {
        id: phoneNumberId,
        organizationId: orgId,
        number: mainNumber,
        label: "Hauptnummer Berlin",
        provider: "twilio",
        connectionStatus: "demo",
        active: true,
      },
    });
    await tx.messageTemplate.createMany({
      data: [
        { id: templateDeId, organizationId: orgId, name: "Verpasster Anruf – Deutsch", language: "de", body: DE_TEMPLATE, isDefault: true },
        { id: templateEnId, organizationId: orgId, name: "Missed call – English", language: "en", body: EN_TEMPLATE, isDefault: true },
        { id: templateCallbackId, organizationId: orgId, name: "Rückruf angeboten – Deutsch", language: "de", body: CALLBACK_TEMPLATE_DE, isDefault: false },
      ],
    });
    await tx.automation.create({
      data: {
        id: automationId,
        organizationId: orgId,
        name: "Missed-call follow-up",
        trigger: "call.missed",
        messageTemplateId: templateDeId,
        enabled: false,
        status: "needs_configuration",
        settings: DEFAULT_SETTINGS,
        workingHours: DEFAULT_WORKING_HOURS,
      },
    });
    await tx.subscription.create({
      data: { organizationId: orgId, plan: "professional", status: "active", currentPeriodEnd: new Date(now.getTime() + 21 * days(1)) },
    });
    await tx.usageCounter.create({
      data: { organizationId: orgId, period, smsSent: 0, callsProcessed: 0 },
    });
  });

  // ---- Calls, leads, messages, notes, activity (sample data) ----

  const callerPool = Array.from({ length: 45 }, () => ({ number: randomCallerNumber(), name: `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}` }));

  const callsData: Parameters<typeof prisma.call.createMany>[0]["data"] = [];
  const leadsData: Parameters<typeof prisma.lead.createMany>[0]["data"] = [];
  const messagesData: Parameters<typeof prisma.message.createMany>[0]["data"] = [];
  const notesData: Parameters<typeof prisma.leadNote.createMany>[0]["data"] = [];
  const activityData: Parameters<typeof prisma.activityLog.createMany>[0]["data"] = [];
  const notificationsData: Parameters<typeof prisma.notification.createMany>[0]["data"] = [];

  const activity = (at: Date, action: string, entityType: string, entityId: string, userId: string | null, metadata?: Record<string, unknown>) => {
    if (at.getTime() > now.getTime()) return;
    activityData.push({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId,
      action,
      entityType,
      entityId,
      metadata: metadata as never,
      createdAt: at,
    });
  };

  const pickLeadStatus = (ageDays: number, fromMissedCall: boolean): LeadStatus => {
    if (ageDays <= 2) {
      return pick<LeadStatus>(["new", "new", "contacted", "callback_scheduled"]);
    }
    if (!fromMissedCall) {
      return pick<LeadStatus>(["contacted", "interested", "converted", "lost", "converted"]);
    }
    const r = rng();
    if (r < 0.1) return "new";
    if (r < 0.28) return "contacted";
    if (r < 0.43) return "callback_scheduled";
    if (r < 0.57) return "interested";
    if (r < 0.78) return "converted";
    return "lost";
  };

  let sequence = 0;

  for (let offset = 89; offset >= 0; offset--) {
    const dayStart = new Date(now.getTime() - offset * days(1));
    dayStart.setUTCHours(0, 0, 0, 0);
    const dow = dayStart.getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const callCount = weekend ? int(1, 3) : int(3, 7);

    for (let c = 0; c < callCount; c++) {
      const startedAt = new Date(dayStart.getTime() + int(7, 18) * hours(1) + int(0, 59) * minutes(1));
      if (startedAt.getTime() > now.getTime()) continue;
      sequence += 1;

      const r = rng();
      let status: CallStatus;
      if (r < 0.62) status = "answered";
      else if (r < 0.92) status = "missed";
      else if (r < 0.96) status = "busy";
      else if (r < 0.99) status = "declined";
      else status = "failed";

      const duration = status === "answered" ? int(45, 540) : int(5, 25);
      const endedAt = new Date(startedAt.getTime() + duration * 1000);
      const caller = pick(callerPool);
      const callId = crypto.randomUUID();
      const ageDays = Math.floor((now.getTime() - startedAt.getTime()) / days(1));
      const fromMissedCall = status !== "answered";
      const createLead = fromMissedCall ? chance(0.8) : chance(0.2);

      let assignedUserId: string | null = null;
      if (createLead) {
        if (ageDays <= 1) assignedUserId = chance(0.45) ? pick(staff).id : null;
        else assignedUserId = chance(0.86) ? pick(nonOwnerStaff).id : null;
      } else if (status === "missed" && chance(0.6)) {
        assignedUserId = pick(nonOwnerStaff).id;
      }

      callsData.push({
        id: callId,
        organizationId: orgId,
        phoneNumberId,
        callerNumber: caller.number,
        callerName: createLead || chance(0.4) ? caller.name : null,
        direction: "inbound",
        status,
        duration,
        startedAt,
        endedAt,
        followUpStatus: fromMissedCall ? (createLead && chance(0.5) ? "called_back" : "open") : null,
        assignedUserId,
        isDemo: true,
        createdAt: startedAt,
        updatedAt: endedAt,
      });

      if (status === "missed") {
        activity(endedAt, "call.missed", "call", callId, null, { callerNumber: caller.number });
      }

      if (!createLead) continue;

      const leadId = crypto.randomUUID();
      const leadStatus = pickLeadStatus(ageDays, fromMissedCall);
      const createdAt = new Date(endedAt.getTime() + int(20, 50) * 1000);
      const company = chance(0.3) ? pick(COMPANIES) : null;
      const description = fromMissedCall
        ? pick(INBOUND_TEXTS)
        : null;

      const contactMade = ["contacted", "callback_scheduled", "interested", "converted"].includes(leadStatus);
      const lastContactAt = contactMade
        ? new Date(Math.min(now.getTime(), createdAt.getTime() + hours(int(1, 36))))
        : null;
      let nextCallbackAt: Date | null = null;
      if (leadStatus === "callback_scheduled") {
        const dayOffset = int(-2, 4);
        const cb = new Date(now.getTime() + dayOffset * days(1));
        cb.setUTCHours(int(7, 14), pick([0, 15, 30, 45]), 0, 0);
        nextCallbackAt = cb;
      }

      leadsData.push({
        id: leadId,
        organizationId: orgId,
        callId,
        name: caller.name,
        phone: caller.number,
        email: chance(0.35) ? `${caller.name.toLowerCase().replace(/[^a-z]/g, ".")}@example.de` : null,
        company,
        description,
        status: leadStatus,
        assignedUserId,
        lastContactAt,
        nextCallbackAt,
        isDemo: true,
        createdAt,
        updatedAt: lastContactAt ?? createdAt,
      });

      activity(createdAt, "lead.created", "lead", leadId, null, { source: fromMissedCall ? "missed_call" : "answered_call" });
      if (assignedUserId) {
        activity(new Date(createdAt.getTime() + minutes(int(1, 20))), "lead.assigned", "lead", leadId, owner.id, { to: assignedUserId });
        if (now.getTime() - createdAt.getTime() < days(7)) {
          notificationsData.push({
            id: crypto.randomUUID(),
            organizationId: orgId,
            userId: assignedUserId,
            type: "new_lead",
            message: `Ein neuer Lead wurde Ihnen zugewiesen: ${caller.name}`,
            entityType: "lead",
            entityId: leadId,
            read: !chance(0.4),
            createdAt: new Date(createdAt.getTime() + minutes(2)),
          });
        }
      }
      if (leadStatus !== "new" && lastContactAt) {
        activity(lastContactAt, "lead.status_changed", "lead", leadId, assignedUserId ?? owner.id, { from: "new", to: leadStatus });
      }

      // Automated follow-up SMS for missed calls (sample data).
      if (fromMissedCall) {
        const messageAt = new Date(endedAt.getTime() + 35 * 1000);
        let messageStatus: MessageStatus = "delivered";
        let errorCode: string | null = null;
        if (ageDays === 0) messageStatus = pick<MessageStatus>(["delivered", "delivered", "sent", "pending"]);
        else if (chance(0.05)) {
          messageStatus = "failed";
          errorCode = pick(["30003", "30005", "30007"]);
        }
        const messageId = crypto.randomUUID();
        messagesData.push({
          id: messageId,
          organizationId: orgId,
          leadId,
          callId,
          direction: "outbound",
          content: DE_TEMPLATE,
          status: messageStatus,
          errorCode,
          templateId: templateDeId,
          isAutomated: true,
          isDemo: true,
          sentAt: messageStatus === "pending" ? null : messageAt,
          createdAt: messageAt,
        });
        if (messageStatus !== "pending") {
          activity(messageAt, "message.sent", "message", messageId, null, { leadId, automated: true });
        }
        if (messageStatus === "failed") {
          activity(new Date(messageAt.getTime() + minutes(1)), "message.failed", "message", messageId, null, { leadId, errorCode });
          if (now.getTime() - messageAt.getTime() < days(7)) {
            notificationsData.push({
              id: crypto.randomUUID(),
              organizationId: orgId,
              userId: owner.id,
              type: "failed_delivery",
              message: `Zustellung fehlgeschlagen an ${caller.number} (Fehler ${errorCode}).`,
              entityType: "message",
              entityId: messageId,
              read: false,
              createdAt: new Date(messageAt.getTime() + minutes(1)),
            });
          }
        }

        // Customer reply
        if (chance(ageDays === 0 ? 0.4 : 0.36)) {
          const replyAt = new Date(messageAt.getTime() + minutes(int(3, 95)));
          if (replyAt.getTime() <= now.getTime()) {
            const inboundId = crypto.randomUUID();
            const read = ageDays >= 2 || (ageDays === 1 && chance(0.6));
            messagesData.push({
              id: inboundId,
              organizationId: orgId,
              leadId,
              callId,
              direction: "inbound",
              content: pick(INBOUND_TEXTS),
              status: "received",
              isAutomated: false,
              isDemo: true,
              readAt: read ? new Date(replyAt.getTime() + minutes(int(5, 120))) : null,
              createdAt: replyAt,
            });
            activity(replyAt, "message.received", "message", inboundId, null, { leadId });
            if (!read) {
              notificationsData.push({
                id: crypto.randomUUID(),
                organizationId: orgId,
                userId: assignedUserId ?? owner.id,
                type: "incoming_message",
                message: `Neue Antwort von ${caller.name}: ${caller.number}`,
                entityType: "lead",
                entityId: leadId,
                read: false,
                createdAt: replyAt,
              });
            }

            if (chance(0.55)) {
              const manualAt = new Date(replyAt.getTime() + minutes(int(10, 180)));
              if (manualAt.getTime() <= now.getTime()) {
                const manualId = crypto.randomUUID();
                messagesData.push({
                  id: manualId,
                  organizationId: orgId,
                  leadId,
                  callId,
                  direction: "outbound",
                  content: pick(OUTBOUND_TEXTS),
                  status: "delivered",
                  isAutomated: false,
                  isDemo: true,
                  sentAt: manualAt,
                  createdAt: manualAt,
                });
                activity(manualAt, "message.sent", "message", manualId, assignedUserId ?? owner.id, { leadId, automated: false });
              }
            }
          }
        }
      }

      // Internal note
      if (ageDays >= 2 && chance(0.28)) {
        const noteAt = new Date(Math.min(now.getTime(), createdAt.getTime() + hours(int(2, 30))));
        const noteId = crypto.randomUUID();
        notesData.push({
          id: noteId,
          organizationId: orgId,
          leadId,
          userId: assignedUserId ?? owner.id,
          body: pick(NOTE_TEXTS),
          createdAt: noteAt,
        });
        activity(noteAt, "lead.note_added", "lead", leadId, assignedUserId ?? owner.id);
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.call.createMany({ data: callsData });
    await tx.lead.createMany({ data: leadsData });
    await tx.message.createMany({ data: messagesData });
    await tx.leadNote.createMany({ data: notesData });
    await tx.activityLog.createMany({ data: activityData });
    await tx.notification.createMany({ data: notificationsData });
  });

  console.log("Demo seed finished.");
  console.log(`  Calls: ${callsData.length}, Leads: ${leadsData.length}, Messages: ${messagesData.length}, Notes: ${notesData.length}, Activity: ${activityData.length}`);
  console.log("Login accounts (password for all: " + DEMO_PASSWORD + "):");
  for (const member of staff) console.log(`  ${member.role.padEnd(8)} ${member.email}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
