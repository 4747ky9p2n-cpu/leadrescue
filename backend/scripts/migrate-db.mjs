#!/usr/bin/env node
// Copy the MissedLead database from one PostgreSQL/Neon database to another.
// Used for the region move to the EU (Frankfurt). See docs/NEON-UMZUG.md.
//
// Usage:
//   SOURCE_DATABASE_URL="postgresql://..." TARGET_DATABASE_URL="postgresql://..." \
//     node scripts/migrate-db.mjs
//
// Both URLs must be UNPOOLED (direct) connection strings.
// The target schema is created with `prisma db push`. The target tables must be empty.
// Nothing is written to the source. The target copy runs in one transaction.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..");

const sourceUrl = process.env.SOURCE_DATABASE_URL;
const targetUrl = process.env.TARGET_DATABASE_URL;

function fail(message) {
  console.error("ERROR: " + message);
  process.exit(1);
}

if (!sourceUrl || !targetUrl) fail("Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL (both unpooled).");
if (sourceUrl === targetUrl) fail("SOURCE_DATABASE_URL and TARGET_DATABASE_URL are identical.");
for (const [name, value] of [["SOURCE_DATABASE_URL", sourceUrl], ["TARGET_DATABASE_URL", targetUrl]]) {
  let host = "";
  try { host = new URL(value).hostname; } catch { fail(name + " is not a valid URL."); }
  if (host.includes("-pooler")) fail(name + " is a pooled connection string. Use the unpooled/direct string.");
}

function clientFor(url) {
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  return new pg.Client({ connectionString: url, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
}

const source = clientFor(sourceUrl);
const target = clientFor(targetUrl);

function label(url) {
  try { return new URL(url).hostname; } catch { return "?"; }
}

async function publicTables(client) {
  const res = await client.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations' order by tablename",
  );
  return res.rows.map((r) => r.tablename);
}

// Topological order: referenced tables (parents) before referencing tables (children).
async function orderTables(client, tables) {
  const fk = await client.query(`
    select child.relname as child, parent.relname as parent
    from pg_constraint c
    join pg_class child on child.oid = c.conrelid
    join pg_class parent on parent.oid = c.confrelid
    join pg_namespace cn on cn.oid = child.relnamespace
    join pg_namespace pn on pn.oid = parent.relnamespace
    where c.contype = 'f' and cn.nspname = 'public' and pn.nspname = 'public'
      and child.relname <> parent.relname
  `);
  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const row of fk.rows) {
    if (deps.has(row.child) && deps.has(row.parent)) deps.get(row.child).add(row.parent);
  }
  const ordered = [];
  const remaining = new Set(tables);
  while (remaining.size > 0) {
    const ready = [...remaining].filter((t) => [...deps.get(t)].every((p) => !remaining.has(p))).sort();
    if (ready.length === 0) fail("Foreign-key cycle detected; cannot order tables safely.");
    for (const t of ready) {
      ordered.push(t);
      remaining.delete(t);
    }
  }
  return ordered;
}

function columnsOf(client, table) {
  return client.query(
    `select column_name, data_type from information_schema.columns
     where table_schema = 'public' and table_name = $1 order by ordinal_position`,
    [table],
  );
}

async function sequenceInfo(client, table, columns) {
  const out = [];
  for (const col of columns) {
    if (!/int|numeric|decimal/i.test(col.data_type) || col.data_type === "double precision" || col.data_type === "real") continue;
    const res = await client.query("select pg_get_serial_sequence($1, $2) as seq", [`public."${table}"`, col.column_name]);
    const seq = res.rows[0]?.seq;
    if (seq) out.push({ column: col.column_name, seq });
  }
  return out;
}

async function copyTable(table, columns) {
  const names = columns.map((c) => c.column_name);
  const colList = names.map((name) => `"${name}"`).join(", ");
  const select = await source.query(`select ${colList} from "${table}"`);
  if (select.rows.length === 0) return 0;
  const batchSize = 200;
  for (let i = 0; i < select.rows.length; i += batchSize) {
    const batch = select.rows.slice(i, i + batchSize);
    const params = [];
    const tuples = batch.map((row) => {
      const placeholders = names.map((name) => {
        params.push(row[name]);
        return `$${params.length}`;
      });
      return `(${placeholders.join(", ")})`;
    });
    // ON CONFLICT DO NOTHING makes a rerun after an interrupted copy harmless.
    await target.query(
      `insert into "${table}" (${colList}) values ${tuples.join(", ")} on conflict do nothing`,
      params,
    );
  }
  return select.rows.length;
}

async function main() {
  console.log(`Source: ${label(sourceUrl)}`);
  console.log(`Target: ${label(targetUrl)}`);

  await source.connect();
  await target.connect();

  const srcVersion = (await source.query("show server_version")).rows[0].server_version;
  const tgtVersion = (await target.query("show server_version")).rows[0].server_version;
  console.log(`Postgres version: source ${srcVersion.split(" ")[0]}, target ${tgtVersion.split(" ")[0]}`);
  if (srcVersion.split(".")[0] !== tgtVersion.split(".")[0]) {
    fail("Postgres major versions differ. Create the target with the same major version as the source.");
  }

  // Use `prisma db push` so the target schema matches the current Prisma schema exactly.
  console.log("Applying Prisma schema to target (prisma db push)...");
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: targetUrl, DIRECT_URL: targetUrl },
    stdio: "inherit",
  });

  const tables = await publicTables(source);
  const targetTables = new Set(await publicTables(target));
  for (const t of tables) if (!targetTables.has(t)) fail(`Table ${t} is missing in target.`);

  const countsSource = {};
  for (const t of tables) {
    countsSource[t] = (await source.query(`select count(*)::int as n from "${t}"`)).rows[0].n;
  }
  const nonEmptyTarget = [];
  for (const t of tables) {
    const n = (await target.query(`select count(*)::int as n from "${t}"`)).rows[0].n;
    if (n > 0) nonEmptyTarget.push(`${t}=${n}`);
  }
  if (nonEmptyTarget.length > 0 && process.env.ALLOW_NONEMPTY_TARGET !== "1") {
    fail(`Target tables are not empty: ${nonEmptyTarget.join(", ")}. Refusing to mix data. Drop/recreate the target database or set ALLOW_NONEMPTY_TARGET=1 for a fresh retry after a failed copy.`);
  }

  const ordered = await orderTables(source, tables);
  const columnsByTable = {};
  for (const t of tables) columnsByTable[t] = (await columnsOf(source, t)).rows;

  // One transaction on the target so a failure leaves it clean.
  await target.query("begin");
  try {
    if (Object.values(countsSource).some((n) => n > 0) && nonEmptyTarget.length > 0) {
      // Retry after an interrupted copy: start clean inside the transaction.
      await target.query(`truncate table ${ordered.map((t) => `"${t}"`).reverse().join(", ")} restart identity cascade`);
    }
    for (const table of ordered) {
      const cols = columnsByTable[table];
      await copyTable(table, cols);
      console.log(`  copied ${table}: ${countsSource[table]} rows`);
    }
    // Reset sequences so the next generated id continues above the copied rows.
    for (const table of ordered) {
      const cols = columnsByTable[table];
      for (const seq of await sequenceInfo(target, table, cols)) {
        await target.query(
          `select setval($1::regclass, coalesce((select max("${seq.column}") from "${table}"), 0) + 1, false)`,
          [seq.seq],
        );
      }
    }
    await target.query("commit");
  } catch (err) {
    await target.query("rollback").catch(() => {});
    throw err;
  }

  // Verify row counts in the committed target.
  let ok = true;
  const mismatches = [];
  for (const t of tables) {
    const n = (await target.query(`select count(*)::int as n from "${t}"`)).rows[0].n;
    if (n !== countsSource[t]) {
      ok = false;
      mismatches.push(`${t}: source ${countsSource[t]}, target ${n}`);
    }
  }
  const srcEnums = (await source.query("select count(*)::int n from pg_type t join pg_namespace ns on ns.oid = t.typnamespace where ns.nspname = 'public' and t.typtype = 'e'")).rows[0].n;
  const tgtEnums = (await target.query("select count(*)::int n from pg_type t join pg_namespace ns on ns.oid = t.typnamespace where ns.nspname = 'public' and t.typtype = 'e'")).rows[0].n;
  console.log(`Tables: ${tables.length}, enums: source ${srcEnums}, target ${tgtEnums}, total rows: ${Object.values(countsSource).reduce((a, b) => a + b, 0)}`);
  if (!ok) fail("Row count mismatch: " + mismatches.join("; "));
  if (srcEnums !== tgtEnums) fail("Enum count differs between source and target.");

  await source.end();
  await target.end();
  console.log("MIGRATION OK: target matches source row counts.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
