import crypto from "node:crypto";
import express from "express";
import asyncHandler from "express-async-handler";
import { z } from "zod";
import { prisma } from "../prisma/client.js";
import { notifyPendingPilotInquiries } from "../services/pilotInquiryService.js";

const router = express.Router();
const windows = new Map();
const RATE_WINDOW_MS = 15 * 60_000;
const RATE_LIMIT = 6;
const eventNames = ["demo_play", "pilot_form_started", "pilot_form_submitted"];

const attributionSchema = z.object({
  source: z.string().trim().max(100).nullable().optional(),
  medium: z.string().trim().max(100).nullable().optional(),
  campaign: z.string().trim().max(160).nullable().optional(),
  landingPath: z.string().trim().max(300).optional(),
}).strict();

const inquirySchema = z.object({
  name: z.string().trim().min(1).max(100),
  business: z.string().trim().min(1).max(160),
  website: z.string().trim().url().max(300),
  email: z.string().trim().email().max(254),
  callbackPhone: z.string().trim().max(30).optional().default(""),
  callbackRequested: z.boolean().optional().default(false),
  missedCallProcess: z.string().trim().max(1500).optional().default(""),
  company: z.string().max(0).optional().default(""),
  visitorId: z.string().trim().min(1).max(100),
  attribution: attributionSchema.optional(),
}).strict().superRefine((data, ctx) => {
  if (data.callbackPhone && !data.callbackRequested) ctx.addIssue({ code: "custom", path: ["callbackRequested"], message: "Confirm that you requested a callback." });
});

function clientKey(req) {
  const address = req.ip || req.socket.remoteAddress || "unknown";
  return crypto.createHmac("sha256", process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_SECRET || "local-dev").update(address).digest("hex");
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const key = clientKey(req);
  const active = (windows.get(key) || []).filter((time) => now - time < RATE_WINDOW_MS);
  if (active.length >= RATE_LIMIT) return res.status(429).json({ error: "Too many inquiry attempts. Please wait and try again." });
  active.push(now); windows.set(key, active); next();
}

function excludedFromAnalytics(req, visitorId) {
  const operatorToken = process.env.ANALYTICS_OPERATOR_TOKEN;
  if (operatorToken && req.get("x-leadrescue-operator") === operatorToken) return true;
  const excluded = new Set((process.env.ANALYTICS_EXCLUDED_VISITOR_IDS || "").split(",").map((value) => value.trim()).filter(Boolean));
  return excluded.has(visitorId);
}

router.post("/pilot-inquiries", rateLimit, asyncHandler(async (req, res) => {
  const data = inquirySchema.parse(req.body);
  const inquiry = await prisma.pilotInquiry.create({ data: { name: data.name, businessName: data.business, website: data.website, email: data.email.toLowerCase(), callbackPhone: data.callbackPhone || null, callbackRequested: Boolean(data.callbackPhone && data.callbackRequested), missedCallProcess: data.missedCallProcess || null, attribution: data.attribution } });
  notifyPendingPilotInquiries().catch((error) => console.error("[pilot-inquiry] Notification trigger failed:", error.message));
  return res.status(201).json({ inquiryId: inquiry.id, message: "Your inquiry was saved. We’ll reply using the contact details you provided." });
}));

router.post("/events", asyncHandler(async (req, res) => {
  const data = z.object({ eventName: z.enum(eventNames), visitorId: z.string().trim().min(1).max(100), dedupeKey: z.string().trim().min(1).max(220), attribution: attributionSchema.optional() }).strict().parse(req.body);
  if (excludedFromAnalytics(req, data.visitorId)) return res.status(202).json({ recorded: false });
  try {
    await prisma.publicAnalyticsEvent.create({ data });
    return res.status(201).json({ recorded: true });
  } catch (error) {
    if (error.code === "P2002") return res.status(200).json({ recorded: false, duplicate: true });
    throw error;
  }
}));

export default router;
