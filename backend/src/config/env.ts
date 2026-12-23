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
  twilioConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
};

if (env.isProduction && env.jwtSecret.startsWith("local-dev")) {
  throw new Error("JWT_SECRET must be set in production.");
}
