/**
 * Optional AI reply suggestions. Sends only redacted message texts and the lead status
 * to the model: no phone numbers, names, email addresses or company data.
 * The suggestion is stored separately on the lead and never sent automatically.
 */
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";
import { conflict, notFound } from "./errors.js";

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s()/.-]{6,}\d/g;

export function redactPersonalData(text: string, names: string[] = []): string {
  let redacted = text.replace(EMAIL_RE, "[E-Mail]").replace(PHONE_RE, "[Rufnummer]");
  for (const name of names) {
    const trimmed = name.trim();
    if (trimmed.length < 2) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    redacted = redacted.replace(new RegExp(escaped, "gi"), "[Name]");
  }
  return redacted;
}

const REQUEST_CATEGORIES = ["offer", "appointment", "complaint", "invoice", "other"] as const;

/** Summarizes a customer e-mail for the team. Returns null when AI is not configured or fails. */
export async function analyzeCustomerRequest(input: { subject?: string | null; body: string }): Promise<{
  summary: string;
  category: string;
  priority: number;
} | null> {
  if (!env.openaiApiKey) return null;
  // E-mail addresses, phone numbers and names never reach the model.
  const content = redactPersonalData(`Betreff: ${input.subject ?? ""}\n\n${input.body}`).slice(0, 4000);
  const system =
    "Du fasst Kundenanfragen für einen Handwerksbetrieb zusammen. Antworte nur mit JSON in der Form {\"summary\": string, \"category\": string, \"priority\": 1|2|3}. summary: höchstens 240 Zeichen auf Deutsch: was der Kunde will und welche Angaben fehlen. category: einer von offer, appointment, complaint, invoice, other. priority: 3 = dringend, 2 = normal, 1 = niedrig. Erfinde keine Preise, Termine oder Zusagen.";
  try {
    const res = await fetch(`${env.openaiApiBase}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.openaiApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.openaiModel,
        messages: [
          { role: "system", content: system },
          { role: "user", content },
        ],
        max_tokens: 250,
        temperature: 0.2,
        response_format: { type: "json_object" },
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
    const raw = json?.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { summary?: unknown; category?: unknown; priority?: unknown };
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 400) : "";
    if (!summary) return null;
    const category = REQUEST_CATEGORIES.includes(parsed.category as (typeof REQUEST_CATEGORIES)[number])
      ? (parsed.category as string)
      : "other";
    const priorityNum = Number(parsed.priority);
    const priority = [1, 2, 3].includes(priorityNum) ? priorityNum : 2;
    return { summary, category, priority };
  } catch {
    return null;
  }
}

export async function suggestReply(leadId: string, organizationId: string) {
  if (!env.openaiApiKey) {
    throw conflict("AI_NOT_CONFIGURED", "AI suggestions are not configured on this server.");
  }
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, organizationId },
    select: {
      id: true,
      status: true,
      name: true,
      company: true,
      description: true,
      messages: { orderBy: { createdAt: "desc" }, take: 10, select: { direction: true, content: true } },
    },
  });
  if (!lead) throw notFound("Lead not found.");

  // Names, phone numbers and email addresses never reach the model.
  const names = [lead.name ?? "", lead.company ?? ""];
  const lines = [...lead.messages].reverse().map((message) => `${message.direction === "inbound" ? "Kunde" : "Betrieb"}: ${redactPersonalData(message.content, names)}`);
  if (lead.description) lines.unshift(`Anliegen: ${redactPersonalData(lead.description, names)}`);
  const conversation = (lines.join("\n") || "Keine Nachrichten vorhanden.").slice(0, 4000);

  const system =
    "Du hilfst einem Handwerksbetrieb, auf eine Kundenanfrage zu antworten. Schreibe einen kurzen, höflichen Antwortvorschlag als SMS auf Deutsch, höchstens 300 Zeichen. Erfinde keine Preise, Termine oder Zusagen. Gib nur den Nachrichtentext aus.";

  const res = await fetch(`${env.openaiApiBase}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.openaiApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: env.openaiModel,
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Status: ${lead.status}\n${conversation}` },
      ],
      max_tokens: 200,
      temperature: 0.4,
    }),
  });
  const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
  const text = json?.choices?.[0]?.message?.content?.trim();
  if (!res.ok || !text) {
    throw new Error(`AI request failed (${res.status}).`);
  }

  const suggestion = text.slice(0, 500);
  const now = new Date();
  await prisma.lead.update({
    where: { id: lead.id },
    data: { aiSuggestedAction: suggestion, aiGeneratedAt: now },
  });
  return { suggestion, generatedAt: now, model: env.openaiModel };
}
