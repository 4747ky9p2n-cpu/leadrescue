import "dotenv/config";

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";
const webhookBase = (process.env.WEBHOOK_BASE_URL ?? "").replace(/\/+$/, "");

export const env = {
  nodeEnv,
  port: Number(process.env.PORT ?? 4100),
  corsOrigins: (process.env.CORS_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  jwtSecret: required("JWT_SECRET", "local-dev-only-secret-change-me"),
  accessTokenTtlMinutes: Number(process.env.ACCESS_TOKEN_TTL_MINUTES ?? 15),
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30),
  isProduction,
  // Production defaults: demo data cannot be changed by visitors and sign-up is closed.
  // Local development keeps both open for tests and the seed script.
  demoReadOnly: (process.env.DEMO_READ_ONLY ?? String(isProduction)) === "true",
  allowRegistration: (process.env.ALLOW_REGISTRATION ?? String(!isProduction)) === "true",
  // Public base URL of the web app, used for links in emails.
  webUrl: (process.env.WEB_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, ""),
  // Email via Resend (simple HTTP API). Without a key, no email is sent.
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "MissedLead <onboarding@resend.dev>",
  emailConfigured: Boolean(process.env.RESEND_API_KEY),
  // Overridable for tests with a local mock (never set in production).
  resendApiBase: (process.env.RESEND_API_BASE_URL ?? "https://api.resend.com").replace(/\/+$/, ""),
  // Telephony and SMS via Twilio. Without credentials, no call or SMS is handled.
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN ?? "",
  twilioMessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID ?? "",
  // Base URL for the Twilio REST API (override only for tests with a local mock).
  twilioApiBase: (process.env.TWILIO_API_BASE_URL ?? "https://api.twilio.com").replace(/\/+$/, ""),
  // Public base URL of this API for Twilio status callbacks, e.g. https://missedlead-api.vercel.app
  webhookBaseUrl: (process.env.WEBHOOK_BASE_URL ?? "").replace(/\/+$/, ""),
  twilioConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
  // Shared secret for the background worker endpoint that sends delayed messages.
  cronSecret: process.env.CRON_SECRET ?? "",
  // Stripe billing. Without keys, billing endpoints answer 409 BILLING_NOT_CONFIGURED.
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripePriceStarter: process.env.STRIPE_PRICE_STARTER ?? "",
  stripePriceProfessional: process.env.STRIPE_PRICE_PROFESSIONAL ?? "",
  stripePriceBusiness: process.env.STRIPE_PRICE_BUSINESS ?? "",
  stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
  // Overridable for tests with a local mock (never set in production).
  stripeApiBase: (process.env.STRIPE_API_BASE_URL ?? "https://api.stripe.com").replace(/\/+$/, ""),
  // Optional AI suggestions. Without a key, the manual workflow stays unchanged.
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  openaiModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  openaiApiBase: (process.env.OPENAI_API_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
  aiConfigured: Boolean(process.env.OPENAI_API_KEY),
  // Google account connection (Gmail read-only) for customer request summaries.
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI ?? `${webhookBase}/api/v1/integrations/google/callback`,
  googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
  // Overridable for tests with a local mock (never set in production).
  googleAuthBase: (process.env.GOOGLE_AUTH_BASE_URL ?? "https://accounts.google.com").replace(/\/+$/, ""),
  googleOAuthBase: (process.env.GOOGLE_OAUTH_BASE_URL ?? "https://oauth2.googleapis.com").replace(/\/+$/, ""),
  googleOpenIdBase: (process.env.GOOGLE_OPENID_BASE_URL ?? "https://openidconnect.googleapis.com").replace(/\/+$/, ""),
  googleApiBase: (process.env.GOOGLE_API_BASE_URL ?? "https://gmail.googleapis.com").replace(/\/+$/, ""),
  // Optional key for token encryption at rest; falls back to a key derived from JWT_SECRET.
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY ?? "",
};

if (env.isProduction && env.jwtSecret.startsWith("local-dev")) {
  throw new Error("JWT_SECRET must be set in production.");
}
