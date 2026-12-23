import { z } from "zod";
import { badRequest } from "./errors.js";

export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw badRequest("Invalid request body.", result.error.flatten().fieldErrors);
  }
  return result.data;
}

export function parseQuery<T extends z.ZodTypeAny>(schema: T, query: unknown): z.infer<T> {
  const result = schema.safeParse(query);
  if (!result.success) {
    throw badRequest("Invalid query parameters.", result.error.flatten().fieldErrors);
  }
  return result.data;
}

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const dateRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const uuidSchema = z.string().uuid("Invalid id.");

/** Normalises a phone number to E.164-ish digits with leading +. Keeps non-numeric prefixes minimal. */
export function normalizePhone(input: string): string {
  const trimmed = input.trim().replace(/[\s()\-./]/g, "");
  if (/^00\d+$/.test(trimmed)) return `+${trimmed.slice(2)}`;
  if (/^\+[1-9]\d{6,14}$/.test(trimmed)) return trimmed;
  if (/^0[1-9]\d{5,13}$/.test(trimmed)) return `+49${trimmed.slice(1)}`;
  if (/^[1-9]\d{6,14}$/.test(trimmed)) return `+${trimmed}`;
  throw badRequest("Invalid phone number. Use an international format such as +491701234567.");
}

export function toPageMeta(total: number, page: number, pageSize: number) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function dayStart(date: Date): Date {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}
