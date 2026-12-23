import type { OrgMode } from "@prisma/client";
import { env } from "../config/env.js";
import { ApiError, conflict } from "./errors.js";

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
 * Manual outbound message.
 * Phase 1 has no messaging provider connected, so nothing is sent and nothing is stored as "sent".
 * Phase 3 replaces the body of this function with the real provider call and persistence.
 */
export async function sendManualMessage(_input: {
  organizationId: string;
  orgMode: OrgMode;
  leadId: string;
  userId: string;
  content: string;
}): Promise<never> {
  if (_input.orgMode === "demo") {
    throw conflict(
      "MESSAGING_NOT_CONFIGURED",
      "Demo mode: no message was sent. Connect a telephony and messaging provider to send real SMS.",
    );
  }
  if (!env.twilioConfigured) {
    throw conflict("PROVIDER_NOT_CONFIGURED", "No messaging provider is configured for this organization.");
  }
  throw new ApiError(501, "NOT_IMPLEMENTED", "Sending messages is enabled in a later phase (Phase 3).");
}
