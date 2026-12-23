import crypto from "node:crypto";
import { prisma } from "./prisma.js";
import { hashToken } from "./security.js";
import { env } from "../config/env.js";

export type InviteKind = "organization" | "team";

export function createInviteToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function inviteHash(token: string): string {
  return hashToken(token);
}

/**
 * Loads an invite by raw token. Returns null for unknown, revoked, used or expired invites
 * and for invites whose organization was deleted.
 */
export async function findValidInvite(token: string, kind?: InviteKind) {
  const invite = await prisma.invite.findUnique({
    where: { tokenHash: inviteHash(token) },
    include: { organization: { select: { id: true, name: true, deletedAt: true } } },
  });
  if (!invite) return null;
  if (invite.acceptedAt || invite.revokedAt || invite.expiresAt <= new Date()) return null;
  if (kind && invite.kind !== kind) return null;
  if (invite.kind === "team" && (!invite.organization || invite.organization.deletedAt)) return null;
  return invite;
}

export function inviteUrl(token: string): string {
  return `${env.webUrl}/invite/${token}`;
}
