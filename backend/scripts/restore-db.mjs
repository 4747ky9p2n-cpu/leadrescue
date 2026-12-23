#!/usr/bin/env node
// Restore a backup file from backup-db.mjs into an empty PostgreSQL/Neon database.
// Used as a fallback for the region move to the EU (Frankfurt). See docs/NEON-UMZUG.md.
//
// Usage:
//   TARGET_DATABASE_URL="postgresql://..." \
//     node scripts/restore-db.mjs backups/missedlead-backup-....json.gz
//
// The target URL (TARGET_DATABASE_URL) must be UNPOOLED (direct). The target must be empty,
// unless ALLOW_NONEMPTY_TARGET=1 is set (then existing rows in the backup tables are replaced).
// The script creates the schema with `prisma db push`, inserts all rows in one transaction,
// resets sequences and verifies row counts.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  backendDir,
  clientFor,
  columnsOf,
  enumCount,
  fail,
  hostOf,
  insertRows,
  orderTables,
  parseDbUrl,
  publicTables,
  readBackup,
  resetSequences,
  serverVersion,
  tableCounts,
} from "./lib/pg-tools.mjs";

const fileArg = process.argv[2];
if (!fileArg) fail("Usage: TARGET_DATABASE_URL=... node scripts/restore-db.mjs <backup-file.json.gz>");
const file = path.resolve(process.cwd(), fileArg);
if (!fs.existsSync(file)) fail(`Backup file not found: ${fileArg}`);
const targetUrl = process.env.TARGET_DATABASE_URL;
parseDbUrl("TARGET_DATABASE_URL", targetUrl);
const target = clientFor(targetUrl);

let backup;
try {
  backup = readBackup(file);
} catch (err) {
  fail(`Cannot read backup ${fileArg}: ${err.message}`);
}
const tables = Object.keys(backup.tables || {}).sort();
if (tables.length === 0) fail("Backup has no tables.");
for (const t of tables) {
  const rows = backup.tables[t];
  if (!Array.isArray(rows) || rows.length !== backup.counts?.[t]) fail(`Backup counts are inconsistent for table ${t}.`);
  if (rows.length > 0) {
    const keys = Object.keys(rows[0]).sort().join(",");
    for (const row of rows) {
      if (Object.keys(row).sort().join(",") !== keys) fail(`Backup rows of table ${t} have different columns.`);
    }
  }
}

async function main() {
  console.log(
    `Backup: ${path.basename(file)} (created ${backup.createdAt}, source ${backup.sourceHost}, ${backup.totalRows} rows)`,
  );
  console.log(`Target: ${hostOf(targetUrl)}`);
  await target.connect();

  const tgtVersion = (await serverVersion(target)).split(" ")[0];
  if (backup.postgresVersion && backup.postgresVersion.split(".")[0] !== tgtVersion.split(".")[0]) {
    fail(`Postgres major version differs: backup ${backup.postgresVersion}, target ${tgtVersion}.`);
  }

  const existing = await publicTables(target);
  let targetHadRows = false;
  if (existing.length > 0) {
    const existingCounts = await tableCounts(target, existing);
    const nonEmpty = Object.entries(existingCounts)
      .filter(([, n]) => n > 0)
      .map(([t, n]) => `${t}=${n}`);
    if (nonEmpty.length > 0) {
      if (process.env.ALLOW_NONEMPTY_TARGET !== "1") {
        fail(
          `Target tables are not empty: ${nonEmpty.join(", ")}. Restore only into an empty database ` +
            "(or set ALLOW_NONEMPTY_TARGET=1 to replace the data).",
        );
      }
      targetHadRows = true;
    }
  }

  console.log("Applying Prisma schema to target (prisma db push)...");
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: targetUrl, DIRECT_URL: targetUrl },
    stdio: "inherit",
  });

  const targetTables = new Set(await publicTables(target));
  for (const t of tables) if (!targetTables.has(t)) fail(`Table ${t} is missing in target after prisma db push.`);

  const ordered = await orderTables(target, tables);
  const allColumnsByTable = {};
  const insertColumnsByTable = {};
  for (const t of tables) {
    const tCols = (await columnsOf(target, t)).rows;
    const targetNames = new Set(tCols.map((c) => c.column_name));
    const rows = backup.tables[t];
    const keys = rows.length > 0 ? Object.keys(rows[0]) : [];
    for (const k of keys) if (!targetNames.has(k)) fail(`Column ${t}.${k} from the backup is missing in target.`);
    allColumnsByTable[t] = tCols;
    insertColumnsByTable[t] = tCols.filter((c) => keys.includes(c.column_name));
  }

  await target.query("begin");
  try {
    if (targetHadRows) {
      await target.query(
        `truncate table ${ordered
          .slice()
          .reverse()
          .map((t) => `"${t}"`)
          .join(", ")} restart identity cascade`,
      );
    }
    for (const table of ordered) {
      const rows = backup.tables[table];
      if (rows.length > 0) await insertRows(target, table, insertColumnsByTable[table], rows);
      console.log(`  restored ${table}: ${rows.length} rows`);
    }
    await resetSequences(target, ordered, allColumnsByTable);
    await target.query("commit");
  } catch (err) {
    await target.query("rollback").catch(() => {});
    throw err;
  }

  const counts = await tableCounts(target, tables);
  const mismatches = tables
    .filter((t) => counts[t] !== backup.counts[t])
    .map((t) => `${t}: backup ${backup.counts[t]}, target ${counts[t]}`);
  console.log(
    `Tables: ${tables.length}, enums: ${await enumCount(target)}, total rows: ${Object.values(counts).reduce((a, b) => a + b, 0)}`,
  );
  if (mismatches.length > 0) fail("Row count mismatch: " + mismatches.join("; "));

  await target.end();
  console.log("RESTORE OK: target matches backup row counts.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
