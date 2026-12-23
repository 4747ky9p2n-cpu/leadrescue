/**
 * Starts a local PostgreSQL server for development (no system Postgres needed).
 * Data is stored in backend/.pgdata. Connection: postgresql://postgres:postgres@localhost:5433/missedlead
 * Stop with Ctrl+C.
 */
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const dataDir = path.resolve(process.cwd(), ".pgdata");
const port = Number(process.env.PGDATA_PORT ?? 5433);
const database = process.env.PGDATA_DATABASE ?? "missedlead";

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "postgres",
  password: "postgres",
  port,
  persistent: true,
  autoRehydrateSymlinks: true,
  onLog: () => {},
  onError: (err) => {
    const text = String(err);
    if (!text.includes("already exists")) console.error("[dev-db]", text.slice(0, 300));
  },
});

const isFresh = !fs.existsSync(path.join(dataDir, "PG_VERSION"));
if (isFresh) {
  console.log("Initialising database cluster in .pgdata ...");
  await pg.initialise();
}

await pg.start();

try {
  await pg.createDatabase(database);
  console.log(`Database "${database}" created.`);
} catch {
  // Database already exists – fine.
}

console.log(`Postgres is running on localhost:${port} (user postgres, database ${database}).`);
console.log("Press Ctrl+C to stop.");

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await pg.stop();
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

// Keep the process alive.
await new Promise(() => {});
