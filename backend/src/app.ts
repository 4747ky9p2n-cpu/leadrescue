import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import authRoutes from "./routes/auth.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import callsRoutes from "./routes/calls.routes.js";
import leadsRoutes from "./routes/leads.routes.js";
import threadsRoutes from "./routes/threads.routes.js";
import templatesRoutes from "./routes/templates.routes.js";
import teamRoutes from "./routes/team.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import automationsRoutes from "./routes/automations.routes.js";
import internalRoutes from "./routes/internal.routes.js";
import twilioWebhookRoutes from "./routes/webhooks.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import billingRoutes from "./routes/billing.routes.js";
import integrationsRoutes from "./routes/integrations.routes.js";
import requestsRoutes from "./routes/requests.routes.js";
import { stripeWebhookHandler } from "./routes/stripe-webhook.js";
import { securityHeaders } from "./middleware/headers.js";
import { requestLog } from "./middleware/request-log.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(securityHeaders);
  app.use(requestLog);
  app.use(
    cors({
      origin: env.corsOrigins,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );
  // Stripe needs the raw body for signature verification, so it is mounted before the JSON parser.
  app.post("/webhooks/stripe", express.raw({ type: "application/json", limit: "256kb" }), stripeWebhookHandler);
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "missedlead-backend", phase: 1, twilioConfigured: env.twilioConfigured });
  });

  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/dashboard", dashboardRoutes);
  app.use("/api/v1/calls", callsRoutes);
  app.use("/api/v1/leads", leadsRoutes);
  app.use("/api/v1/threads", threadsRoutes);
  app.use("/api/v1/templates", templatesRoutes);
  app.use("/api/v1/team", teamRoutes);
  app.use("/api/v1/settings", settingsRoutes);
  app.use("/api/v1/automations", automationsRoutes);
  app.use("/api/v1/analytics", analyticsRoutes);
  app.use("/api/v1/billing", billingRoutes);
  app.use("/api/v1/integrations", integrationsRoutes);
  app.use("/api/v1/requests", requestsRoutes);
  app.use("/api/v1/internal", internalRoutes);
  // Public provider webhooks: authenticated by Twilio signature, not by JWT.
  app.use("/webhooks/twilio", twilioWebhookRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
