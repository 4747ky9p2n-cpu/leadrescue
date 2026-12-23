import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { disconnectPrisma } from "./lib/prisma.js";
import { processDueRuns } from "./lib/automation.js";

const app = createApp();
const server = app.listen(env.port, "0.0.0.0", () => {
  console.log(`MissedLead backend listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

// Local development only: process delayed automation runs in this process.
// In production the internal cron endpoint is called by an external scheduler.
const localWorker =
  !env.isProduction && process.env.DISABLE_LOCAL_WORKER !== "true"
    ? setInterval(() => {
        processDueRuns().catch((error) => console.error("[worker]", error instanceof Error ? error.message : "error"));
      }, 15000)
    : null;
localWorker?.unref();

async function shutdown(signal: string) {
  console.log(`\n[${signal}] shutting down`);
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
