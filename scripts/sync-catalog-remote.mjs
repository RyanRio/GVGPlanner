import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const [argRef, ...extraArgs] = process.argv.slice(2);
const projectRef = argRef ?? process.env.SUPABASE_PROJECT_REF?.trim();
if (!/^[a-z0-9]{20}$/.test(projectRef ?? "") || extraArgs.length) {
  throw new Error("Usage: npm run sync:catalog-remote -- <project-ref> (or set SUPABASE_PROJECT_REF)");
}

const { SUPABASE_ACCESS_TOKEN: accessToken, ...generatorEnv } = process.env;
const token = accessToken?.trim();
if (!token) {
  throw new Error("Set SUPABASE_ACCESS_TOKEN to a scoped Supabase personal access token with Database Read and write access.");
}

execFileSync(process.execPath, [fileURLToPath(new URL("./generate-sync-pairs-seed.mjs", import.meta.url))], {
  stdio: "inherit",
  env: generatorEnv
});
const catalogSql = await readFile(new URL("../supabase/seeds/sync_pairs_catalog.sql", import.meta.url), "utf8");
const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query: catalogSql, read_only: false }),
  signal: AbortSignal.timeout(60_000)
});

if (!response.ok) {
  const details = await response.json().catch(() => null);
  const message = typeof details?.message === "string" ? ` ${details.message}` : "";
  throw new Error(`Catalog sync failed for project ${projectRef} (HTTP ${response.status}).${message}`);
}

console.log(`Synced sync_pairs catalog in hosted Supabase project ${projectRef}.`);
