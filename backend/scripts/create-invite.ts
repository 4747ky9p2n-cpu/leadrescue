/**
 * Creates an invitation for a new customer organization.
 *
 * Usage: npm run invite:create -- --email owner@kunde.de [--org "Firma GmbH"] [--days 14]
 * Prints the sign-up link once. When RESEND_API_KEY is set, the link is also emailed.
 * The database keeps only a hash of the token.
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { createInviteToken, inviteUrl } from "../src/lib/invites.js";
import { sendEmail } from "../src/lib/email.js";
import { env } from "../src/config/env.js";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const email = arg("email")?.trim().toLowerCase();
const organizationName = arg("org")?.trim();
const days = Number(arg("days") ?? 14);

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run invite:create -- --email owner@kunde.de [--org "Firma GmbH"] [--days 14]');
  process.exit(1);
}
if (!Number.isFinite(days) || days < 1 || days > 90) {
  console.error("--days must be between 1 and 90.");
  process.exit(1);
}

const existing = await prisma.user.findUnique({ where: { email } });
if (existing) {
  console.error("A user with this email already exists.");
  process.exit(1);
}

const { token, hash } = createInviteToken();
const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
await prisma.invite.create({
  data: {
    kind: "organization",
    email,
    role: "owner",
    organizationName: organizationName || null,
    tokenHash: hash,
    expiresAt,
  },
});

const url = inviteUrl(token);
console.log(`Invitation created for ${email} (valid until ${expiresAt.toISOString()}).`);
console.log(`Sign-up link: ${url}`);

const result = await sendEmail({
  to: email,
  subject: "Einladung zu MissedLead",
  text: `Guten Tag,\n\nhier ist Ihre Einladung zu MissedLead. Mit diesem Link können Sie Ihren Betrieb einrichten (${days} Tage gültig):\n${url}\n\nWenn Sie das nicht erwarten, ignorieren Sie diese E-Mail.`,
});
console.log(result.sent ? "Invitation email sent." : `Email not sent (email provider ${env.emailConfigured ? "failed" : "not configured"}). Share the link directly.`);

await prisma.$disconnect();
