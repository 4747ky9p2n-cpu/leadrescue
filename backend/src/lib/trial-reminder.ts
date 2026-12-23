/**
 * Reminder e-mail to the owner about 30 minutes before the free trial ends.
 * Called by the scheduler. Without an e-mail provider nothing is sent and the
 * organization is not marked, so the reminder goes out once e-mail works.
 */
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";
import { sendEmail } from "./email.js";

export const TRIAL_REMINDER_MINUTES = 30;

export async function sendTrialReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  if (!env.emailConfigured) return result;

  const until = new Date(now.getTime() + TRIAL_REMINDER_MINUTES * 60_000);
  const organizations = await prisma.organization.findMany({
    where: {
      mode: "live",
      deletedAt: null,
      subscriptionStatus: "trialing",
      trialReminderSentAt: null,
      trialEndsAt: { gt: now, lte: until },
    },
    select: {
      id: true,
      name: true,
      trialEndsAt: true,
      users: { where: { role: "owner", isActive: true }, select: { email: true, name: true } },
    },
    take: 50,
  });

  for (const organization of organizations) {
    if (!organization.trialEndsAt || organization.users.length === 0) continue;
    const endsAt = new Intl.DateTimeFormat("de-DE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Berlin",
    }).format(organization.trialEndsAt);
    let allSent = true;
    for (const owner of organization.users) {
      const emailResult = await sendEmail({
        to: owner.email,
        subject: "MissedLead: Deine kostenlose Testphase endet in 30 Minuten",
        text:
          `Guten Tag ${owner.name},\n\n` +
          `die kostenlose Testphase Ihres Betriebs "${organization.name}" endet am ${endsAt} Uhr (in etwa 30 Minuten).\n\n` +
          `Damit Ihr Betrieb ohne Unterbrechung weiterarbeiten kann, wählen Sie bitte rechtzeitig einen Tarif:\n${env.webUrl}/billing\n\n` +
          `Nach Ablauf der Testphase sind Änderungen gesperrt, bis ein Tarif gebucht ist. Lesen und die Abrechnung bleiben möglich.\n\n` +
          `Wenn Sie bereits einen Tarif gebucht haben, können Sie diese E-Mail ignorieren.\n\nIhr MissedLead-Team`,
      });
      if (emailResult.sent) result.sent++;
      else {
        result.failed++;
        allSent = false;
      }
    }
    if (allSent) {
      await prisma.organization.update({ where: { id: organization.id }, data: { trialReminderSentAt: now } });
    }
  }
  return result;
}
