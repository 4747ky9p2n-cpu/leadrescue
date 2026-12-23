/**
 * Permanently removes data that is no longer needed.
 *
 * Usage: npm run db:purge [-- --days 30]
 *
 * - Organizations that were deleted (soft-delete via the app) more than N days ago:
 *   removed completely, including all leads, calls, messages, notes and users (cascade).
 * - Expired auth artifacts: old throttle rows, password reset tokens, invites and webhook events.
 * Run it regularly (for example daily in the scheduler or by hand) and document the run.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const days = Number(arg("days") ?? 30);
if (!Number.isFinite(days) || days < 1 || days > 365) {
  console.error("--days must be between 1 and 365.");
  process.exit(1);
}
const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

const deletedOrgs = await prisma.organization.findMany({
  where: { deletedAt: { lt: cutoff } },
  select: { id: true, name: true },
});
for (const org of deletedOrgs) {
  await prisma.organization.delete({ where: { id: org.id } });
}

const [throttle, resetTokens, invites, webhookEvents, orphanInvites] = await Promise.all([
  prisma.authThrottle.deleteMany({ where: { resetAt: { lt: cutoff } } }),
  prisma.passwordResetToken.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { not: null }, createdAt: { lt: cutoff } }] } }),
  prisma.invite.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } }),
  prisma.webhookEvent.deleteMany({ where: { receivedAt: { lt: cutoff } } }),
  prisma.invite.deleteMany({ where: { acceptedAt: { lt: cutoff } } }),
]);

console.log(`Retention purge (older than ${days} days, before ${cutoff.toISOString()}):`);
console.log(`  organizations permanently deleted: ${deletedOrgs.length}`);
if (deletedOrgs.length > 0) {
  for (const org of deletedOrgs) console.log(`    - ${org.id}`);
}
console.log(
  `  auth rows removed: throttle=${throttle.count}, resetTokens=${resetTokens.count}, invites=${invites.count + orphanInvites.count}, webhookEvents=${webhookEvents.count}`,
);

await prisma.$disconnect();
