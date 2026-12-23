#!/usr/bin/env node
// Copy the MissedLead database from one PostgreSQL/Neon database to another.
// Used for the region move to the EU (Frankfurt). See docs/NEON-UMZUG.md.
//
// Usage:
//   SOURCE_DATABASE_URL="postgresql://..." TARGET_DATABASE_URL="postgresql://..." \
//     node scripts/migrate-db.mjs --dry-run    Read-only check; writes nothing.
//   SOURCE_DATABASE_URL="postgresql://..." TARGET_DATABASE_URL="postgresql://..." \
//     node scripts/migrate-db.mjs              Real copy; writes to the target only.
//
// Both URLs must be UNPOOLED (direct) connection strings.
// Checks run in both modes: Postgres major version, Vercel function region (fra1),
// target schema and target emptiness. The real run needs a fresh backup from
// backup-db.mjs that matches the current source row counts, then creates the target schema
// with `prisma db push`, copies all tables in one transaction, resets sequences and
// verifies row counts. Source connections are read-only in both modes.

import { execFileSync } from "node:child_process";
import {
  backendDir,
  checkVercelRegion,
  clientFor,
  columnSignature,
  columnsOf,
  enumCount,
  fail,
  hostOf,
  insertRows,
  listBackupFiles,
  makeReadOnly,
  orderTables,
  parseDbUrl,
  publicTables,
  readBackup,
  resetSequences,
  serverVersion,
  tableCounts,
} from "./lib/pg-tools.mjs";

const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "1";
const sourceUrl = process.env.SOURCE_DATABASE_URL;
const targetUrl = process.env.TARGET_DATABASE_URL;

if (!sourceUrl || !targetUrl) fail("Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL (both unpooled).");
if (sourceUrl === targetUrl) fail("SOURCE_DATABASE_URL and TARGET_DATABASE_URL are identical.");
parseDbUrl("SOURCE_DATABASE_URL", sourceUrl);
parseDbUrl("TARGET_DATABASE_URL", targetUrl);

const source = clientFor(sourceUrl);
const target = clientFor(targetUrl);
const sourceHost = hostOf(sourceUrl);
const targetHost = hostOf(targetUrl);

// A real copy refuses to start without a recent backup of this exact source that matches its row counts.
function ensureFreshBackup(counts) {
  const maxAgeHours = Number(process.env.BACKUP_MAX_AGE_HOURS || 24);
  const candidates = [];
  for (const entry of listBackupFiles()) {
    try {
      const backup = readBackup(entry.file);
      if (backup.sourceHost === sourceHost) candidates.push({ ...entry, backup });
    } catch {
      // Damaged files are ignored here; backup-db.mjs verifies what it writes.
    }
  }
  if (candidates.length === 0) {
    fail(`No backup of ${sourceHost} found in backend/backups. Run "npm run db:backup-region" before the copy.`);
  }
  const latest = candidates[0];
  const ageHours = (Date.now() - new Date(latest.backup.createdAt).getTime()) / 36e5;
  if (!(ageHours <= maxAgeHours)) {
    fail(
      `Newest backup ${latest.name} is ${ageHours.toFixed(1)} hours old (limit ${maxAgeHours} h). ` +
        'Run "npm run db:backup-region" again right before the copy.',
    );
  }
  const backupCounts = latest.backup.counts || {};
  const diffs = [];
  for (const [t, n] of Object.entries(counts)) {
    if (backupCounts[t] !== n) diffs.push(`${t}: backup ${backupCounts[t] ?? "missing"}, source ${n}`);
  }
  for (const t of Object.keys(backupCounts)) {
    if (!(t in counts)) diffs.push(`${t}: backup has this table, source does not`);
  }
  if (diffs.length > 0) {
    fail(
      `Source data changed since backup ${latest.name}: ${diffs.join("; ")}. ` +
        'Stop writes to the app and run "npm run db:backup-region" again before the copy.',
    );
  }
  console.log(`Backup: ${latest.name} (${ageHours.toFixed(1)} h old) matches current source row counts.`);
}

// Schema and emptiness checks on the target. `afterPush` is false before prisma db push (real run)
// or always in dry-run mode, and true right after prisma db push.
async function checkTargetSchema(columnsByTable, tables, afterPush) {
  const targetTables = await publicTables(target);
  const targetSet = new Set(targetTables);
  const missingInTarget = tables.filter((t) => !targetSet.has(t));
  const missingCols = [];
  for (const t of tables) {
    if (!targetSet.has(t)) continue;
    const tCols = (await columnsOf(target, t)).rows;
    if (columnSignature(tCols) !== columnSignature(columnsByTable[t])) {
      missingCols.push(`${t} (source: ${columnSignature(columnsByTable[t])}; target: ${columnSignature(tCols)})`);
    }
  }
  if (missingCols.length > 0) fail(`Target schema does not match source: ${missingCols.join("; ")}`);
  if (afterPush && missingInTarget.length > 0) fail(`Tables missing in target after prisma db push: ${missingInTarget.join(", ")}`);

  const existingTargetTables = tables.filter((t) => targetSet.has(t));
  const targetCounts = await tableCounts(target, existingTargetTables);
  const nonEmptyTarget = Object.entries(targetCounts)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => `${t}=${n}`);
  if (nonEmptyTarget.length > 0 && process.env.ALLOW_NONEMPTY_TARGET !== "1") {
    fail(
      `Target tables are not empty: ${nonEmptyTarget.join(", ")}. Refusing to mix data. ` +
        "Drop/recreate the target database or set ALLOW_NONEMPTY_TARGET=1 for a fresh retry after a failed copy.",
    );
  }
  return {
    missingInTarget,
    existingTargetTables,
    nonEmptyTarget,
    enums: await enumCount(target),
  };
}

async function main() {
  console.log(`Mode: ${dryRun ? "DRY RUN (read-only, nothing is written)" : "COPY (writes to target)"}`);
  console.log(`Source: ${sourceHost}`);
  console.log(`Target: ${targetHost}`);
  if (!dryRun && /us-east-1/.test(targetHost)) {
    console.log("WARN: Target host contains us-east-1. Check that this is the new EU database.");
  }
  if (dryRun && !/eu-central|europe|\.eu\b|eu-/i.test(targetHost)) {
    console.log("WARN: Target host does not look like an EU region. Check that it is in Frankfurt (eu-central-1).");
  }

  await source.connect();
  await target.connect();
  // The source connection is always read-only. The target is read-only in dry-run mode.
  // prisma db push uses its own connection.
  await makeReadOnly(source);
  if (dryRun) await makeReadOnly(target);

  const srcVersion = await serverVersion(source);
  const tgtVersion = await serverVersion(target);
  console.log(`Postgres version: source ${srcVersion.split(" ")[0]}, target ${tgtVersion.split(" ")[0]}`);
  if (srcVersion.split(".")[0] !== tgtVersion.split(".")[0]) {
    fail("Postgres major versions differ. Create the target with the same major version as the source.");
  }

  await checkVercelRegion();

  const tables = await publicTables(source);
  if (tables.length === 0) fail("Source database has no tables.");
  const countsSource = await tableCounts(source, tables);
  const totalSource = Object.values(countsSource).reduce((a, b) => a + b, 0);
  const srcEnums = await enumCount(source);
  const ordered = await orderTables(source, tables);
  const columnsByTable = {};
  for (const t of tables) columnsByTable[t] = (await columnsOf(source, t)).rows;

  if (dryRun) {
    const info = await checkTargetSchema(columnsByTable, tables, false);
    if (info.missingInTarget.length > 0) {
      console.log(
        `Target schema: fresh database, ${info.missingInTarget.length} of ${tables.length} tables not created yet. ` +
          'A real run creates them with "prisma db push" first.',
      );
    } else {
      console.log(`Target schema: matches source (${tables.length} tables and columns, ${info.enums} enums). Target is empty.`);
    }
    console.log(
      `Would copy ${totalSource} rows from ${tables.length} tables (enums: source ${srcEnums}, target ${info.enums}). ` +
        `Backup required by the real run: yes (matched against source row counts).`,
    );
    await source.end();
    await target.end();
    console.log("DRY RUN OK: nothing was written to the source or target database.");
    return;
  }

  // Real copy: preflight before any write.
  const preflight = await checkTargetSchema(columnsByTable, tables, false);
  if (preflight.missingInTarget.length > 0) {
    console.log(`Target schema: fresh database, ${preflight.missingInTarget.length} of ${tables.length} tables will be created.`);
  } else {
    console.log(`Target schema: matches source (${tables.length} tables and columns, ${preflight.enums} enums).`);
  }
  ensureFreshBackup(countsSource);

  // Use `prisma db push` so the target schema matches the current Prisma schema exactly.
  console.log("Applying Prisma schema to target (prisma db push)...");
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: targetUrl, DIRECT_URL: targetUrl },
    stdio: "inherit",
  });
  await checkTargetSchema(columnsByTable, tables, true);

  // One transaction on the target so a failure leaves it clean.
  await target.query("begin");
  try {
    if (preflight.nonEmptyTarget.length > 0) {
      // Retry after an interrupted copy (ALLOW_NONEMPTY_TARGET=1): start clean inside the transaction.
      await target.query(`truncate table ${ordered.map((t) => `"${t}"`).reverse().join(", ")} restart identity cascade`);
    }
    for (const table of ordered) {
      const rows = await source.query(`select ${columnsByTable[table].map((c) => `"${c.column_name}"`).join(", ")} from "${table}"`);
      await insertRows(target, table, columnsByTable[table], rows.rows);
      console.log(`  copied ${table}: ${countsSource[table]} rows`);
    }
    await resetSequences(target, ordered, columnsByTable);
    await target.query("commit");
  } catch (err) {
    await target.query("rollback").catch(() => {});
    throw err;
  }

  // Verify row counts in the committed target.
  const targetCounts = await tableCounts(target, tables);
  const mismatches = tables
    .filter((t) => targetCounts[t] !== countsSource[t])
    .map((t) => `${t}: source ${countsSource[t]}, target ${targetCounts[t]}`);
  const tgtEnums = await enumCount(target);
  console.log(`Tables: ${tables.length}, enums: source ${srcEnums}, target ${tgtEnums}, total rows: ${totalSource}`);
  if (mismatches.length > 0) fail("Row count mismatch: " + mismatches.join("; "));
  if (srcEnums !== tgtEnums) fail("Enum count differs between source and target.");

  await source.end();
  await target.end();
  console.log("MIGRATION OK: target matches source row counts.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
