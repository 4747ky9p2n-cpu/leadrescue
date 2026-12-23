#!/usr/bin/env node
// Back up one PostgreSQL/Neon database to a compressed JSON file in backend/backups/.
// Used before the region move to the EU (Frankfurt). See docs/NEON-UMZUG.md.
//
// Usage:
//   SOURCE_DATABASE_URL="postgresql://..." node scripts/backup-db.mjs
//
// The connection string must be UNPOOLED (direct). The source connection is read-only.
// The backup file contains all tables and rows, the row counts and the source host name
// (never the password). It is written with mode 600, read back and verified.
// Restore with restore-db.mjs into an empty database.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  backupsDir,
  clientFor,
  columnsOf,
  fail,
  hostOf,
  makeReadOnly,
  parseDbUrl,
  publicTables,
  readBackup,
  serverVersion,
  tableCounts,
} from "./lib/pg-tools.mjs";

const sourceUrl = process.env.SOURCE_DATABASE_URL;
parseDbUrl("SOURCE_DATABASE_URL", sourceUrl);
const source = clientFor(sourceUrl);
const sourceHost = hostOf(sourceUrl);

async function main() {
  console.log(`Source: ${sourceHost}`);
  await source.connect();
  await makeReadOnly(source);

  const version = (await serverVersion(source)).split(" ")[0];
  const tables = await publicTables(source);
  if (tables.length === 0) fail("Source database has no tables.");

  const tablesData = {};
  const counts = {};
  for (const t of tables) {
    const cols = (await columnsOf(source, t)).rows.map((c) => c.column_name);
    const colList = cols.map((n) => `"${n}"`).join(", ");
    const res = await source.query(`select ${colList} from "${t}"`);
    tablesData[t] = res.rows;
    counts[t] = res.rows.length;
    console.log(`  backed up ${t}: ${res.rows.length} rows`);
  }

  // If a write slipped in while the backup was running, the backup is not consistent. Stop and ask for a quiet moment.
  const countsAfter = await tableCounts(source, tables);
  const changed = tables.filter((t) => countsAfter[t] !== counts[t]);
  if (changed.length > 0) {
    fail(
      "Source changed while the backup was running: " +
        changed.map((t) => `${t} ${counts[t]} -> ${countsAfter[t]}`).join("; ") +
        ". Stop writes to the app and run the backup again.",
    );
  }
  await source.end();

  const createdAt = new Date().toISOString();
  const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
  const payload = { version: 1, createdAt, sourceHost, postgresVersion: version, counts, totalRows, tables: tablesData };

  fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  const stamp = createdAt.replace(/[-:]/g, "").replace(/\..*/, "");
  let file = path.join(backupsDir, `missedlead-backup-${stamp}.json.gz`);
  if (fs.existsSync(file)) file = path.join(backupsDir, `missedlead-backup-${stamp}-${Date.now()}.json.gz`);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 6 });
  fs.writeFileSync(file, gz, { mode: 0o600 });

  // Read the written file back and verify every table count.
  let back;
  try {
    back = readBackup(file);
  } catch (err) {
    fail(`Backup file ${file} cannot be read back: ${err.message}`);
  }
  for (const t of tables) {
    const n = Array.isArray(back.tables?.[t]) ? back.tables[t].length : -1;
    if (n !== counts[t]) fail(`Backup verification failed for table ${t}: expected ${counts[t]} rows, file has ${n}.`);
  }
  if (back.totalRows !== totalRows) fail(`Backup verification failed: expected ${totalRows} rows in total.`);

  console.log(`Tables: ${tables.length}, total rows: ${totalRows}, file: ${(gz.length / 1024).toFixed(1)} KB`);
  console.log(`BACKUP OK: ${path.relative(process.cwd(), file)}`);
  console.log("The backup contains personal data. Keep it private and delete it after the old database is deleted.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
