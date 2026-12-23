// Shared helpers for backup-db.mjs, restore-db.mjs and migrate-db.mjs.
// Used for the region move to the EU (Frankfurt). See docs/NEON-UMZUG.md.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
export const backendDir = path.resolve(here, "..", "..");
export const backupsDir = path.join(backendDir, "backups");

export function fail(message) {
  console.error("ERROR: " + message);
  process.exit(1);
}

// Returns the parsed URL. Refuses pooled strings: copies and backups need a direct connection.
export function parseDbUrl(name, value) {
  if (!value) fail(`Set ${name} (unpooled connection string).`);
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(name + " is not a valid URL.");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) fail(name + " must be a postgresql:// URL.");
  if (url.hostname.includes("-pooler")) fail(name + " is a pooled connection string. Use the unpooled/direct string.");
  return url;
}

export function hostOf(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return "?";
  }
}

export function clientFor(url) {
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  return new pg.Client({ connectionString: url, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
}

export async function makeReadOnly(client) {
  await client.query("set default_transaction_read_only = on");
}

export async function serverVersion(client) {
  return (await client.query("show server_version")).rows[0].server_version;
}

export async function publicTables(client) {
  const res = await client.query(
    "select tablename from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations' order by tablename",
  );
  return res.rows.map((r) => r.tablename);
}

// Topological order: referenced tables (parents) before referencing tables (children).
export async function orderTables(client, tables) {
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

export function columnsOf(client, table) {
  return client.query(
    `select column_name, data_type from information_schema.columns
     where table_schema = 'public' and table_name = $1 order by ordinal_position`,
    [table],
  );
}

// Order-insensitive: prisma db push keeps the column order of an existing table, so compare as a set.
export function columnSignature(columns) {
  return columns
    .map((c) => `${c.column_name}:${c.data_type}`)
    .sort()
    .join(", ");
}

export async function sequenceInfo(client, table, columns) {
  const out = [];
  for (const col of columns) {
    if (!/int|numeric|decimal/i.test(col.data_type) || col.data_type === "double precision" || col.data_type === "real") continue;
    const res = await client.query("select pg_get_serial_sequence($1, $2) as seq", [`public."${table}"`, col.column_name]);
    const seq = res.rows[0]?.seq;
    if (seq) out.push({ column: col.column_name, seq });
  }
  return out;
}

export async function tableCounts(client, tables) {
  const counts = {};
  for (const t of tables) {
    counts[t] = (await client.query(`select count(*)::int as n from "${t}"`)).rows[0].n;
  }
  return counts;
}

export async function enumCount(client) {
  return (
    await client.query(
      "select count(*)::int n from pg_type t join pg_namespace ns on ns.oid = t.typnamespace where ns.nspname = 'public' and t.typtype = 'e'",
    )
  ).rows[0].n;
}

// Reset sequences so the next generated id continues above the copied rows.
export async function resetSequences(client, ordered, columnsByTable) {
  for (const table of ordered) {
    const cols = columnsByTable[table];
    for (const seq of await sequenceInfo(client, table, cols)) {
      await client.query(
        `select setval($1::regclass, coalesce((select max("${seq.column}") from "${table}"), 0) + 1, false)`,
        [seq.seq],
      );
    }
  }
}

// Insert rows in batches. columns is the list from columnsOf(); row keys must match column names.
// ON CONFLICT DO NOTHING makes a rerun after an interrupted copy harmless; counts are verified afterwards.
export async function insertRows(client, table, columns, rows) {
  const names = columns.map((c) => c.column_name);
  const colList = names.map((name) => `"${name}"`).join(", ");
  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const params = [];
    const tuples = batch.map((row) => {
      const placeholders = names.map((name) => {
        params.push(row[name]);
        return `$${params.length}`;
      });
      return `(${placeholders.join(", ")})`;
    });
    await client.query(
      `insert into "${table}" (${colList}) values ${tuples.join(", ")} on conflict do nothing`,
      params,
    );
  }
  return rows.length;
}

export function listBackupFiles() {
  if (!fs.existsSync(backupsDir)) return [];
  return fs
    .readdirSync(backupsDir)
    .filter((f) => f.endsWith(".json.gz"))
    .map((name) => {
      const file = path.join(backupsDir, name);
      return { name, file, mtime: fs.statSync(file).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

export function readBackup(file) {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8"));
}

// Checks the Vercel function region of the API project: the project setting and the latest
// production deployment must both be fra1 (Frankfurt). Exits when the check cannot be done or fails.
// Reads backend/.vercel/project.json (from `vercel link`) or VERCEL_PROJECT_ID / VERCEL_TEAM_ID.
export async function checkVercelRegion() {
  if (process.env.SKIP_VERCEL_CHECK === "1") {
    console.log("Vercel function region: skipped (SKIP_VERCEL_CHECK=1)");
    return;
  }
  const token = process.env.VERCEL_TOKEN;
  let projectId = process.env.VERCEL_PROJECT_ID;
  let teamId = process.env.VERCEL_TEAM_ID;
  const linkFile = path.join(backendDir, ".vercel", "project.json");
  if ((!projectId || !teamId) && fs.existsSync(linkFile)) {
    try {
      const link = JSON.parse(fs.readFileSync(linkFile, "utf8"));
      projectId = projectId || link.projectId;
      teamId = teamId || link.orgId;
    } catch {
      // Handled below.
    }
  }
  if (!token) fail("Vercel function region not checked: set VERCEL_TOKEN, or SKIP_VERCEL_CHECK=1 to skip this check.");
  if (!projectId || !teamId) {
    fail(
      'Vercel function region not checked: backend/.vercel/project.json is missing. Run "vercel link" in backend/ or set VERCEL_PROJECT_ID and VERCEL_TEAM_ID.',
    );
  }

  async function api(url) {
    let res;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    } catch (err) {
      fail(`Vercel API request failed: ${err.message}`);
    }
    if (!res.ok) fail(`Vercel API request failed (${res.status}): ${url.split("?")[0]}`);
    return res.json();
  }

  const project = await api(`https://api.vercel.com/v9/projects/${projectId}?teamId=${teamId}`);
  const projectRegion = project.serverlessFunctionRegion || "(not set)";
  const list = await api(`https://api.vercel.com/v6/deployments?projectId=${projectId}&teamId=${teamId}&target=production&limit=1`);
  const latest = list.deployments && list.deployments[0];
  let deployRegions = null;
  if (latest) {
    const detail = await api(`https://api.vercel.com/v13/deployments/${latest.uid}?teamId=${teamId}`);
    deployRegions = Array.isArray(detail.regions) ? detail.regions : [];
  }
  const deployText = latest
    ? `${latest.url || latest.uid}: ${deployRegions && deployRegions.length ? deployRegions.join(", ") : "(not reported)"}`
    : "no production deployment found";
  console.log(`Vercel function region: project ${projectRegion}; latest production deployment ${deployText}`);

  const projectOk = project.serverlessFunctionRegion === "fra1";
  const deployOk = !latest || (deployRegions && deployRegions.length > 0 && deployRegions.every((r) => r === "fra1"));
  if (!projectOk || !deployOk) {
    fail(
      "Vercel function region must be fra1 (Frankfurt) on the project and on the latest production deployment. " +
        `Current: project ${projectRegion}, latest production deployment ${deployText}. ` +
        "Set Settings → Functions → Function Regions → Frankfurt, then redeploy (docs/NEON-UMZUG.md step 2).",
    );
  }
}
