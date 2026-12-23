/**
 * Encrypts provider tokens (for example the Google refresh token) at rest
 * with AES-256-GCM. The key comes from TOKEN_ENCRYPTION_KEY; without it a key
 * derived from JWT_SECRET is used so development and tests work unchanged.
 */
import crypto from "node:crypto";
import { env } from "../config/env.js";

const PREFIX = "v1";

function encryptionKey(): Buffer {
  const raw = env.tokenEncryptionKey.trim();
  if (raw) {
    if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
    const base64 = Buffer.from(raw, "base64");
    if (base64.length === 32) return base64;
    return crypto.createHash("sha256").update(raw, "utf8").digest();
  }
  return crypto.createHash("sha256").update(`missedlead-token-key:${env.jwtSecret}`, "utf8").digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

/** Legacy rows without the "v1:" prefix are treated as plaintext and can be re-saved encrypted. */
export function decryptSecret(stored: string): string {
  if (!stored.startsWith(`${PREFIX}:`)) return stored;
  const [, ivText, tagText, dataText] = stored.split(":");
  if (!ivText || !tagText || !dataText) throw new Error("Stored secret has an invalid format.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8");
}
