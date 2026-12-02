import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  REMOTE_IMPORTER_SQL,
  buildRemoteImportSql,
  catalogFromRows,
  isSyncPairsTrackerExport,
  parseRoster
} from "./lib/roster-import.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = `Usage: npm run import:rosters -- [--project-ref <ref>] [--local-only | --remote-only] [--apply] [directory]

Imports every SyncPairsTracker .json export under <directory> (default: mastersofdiscord/)
into local Supabase and the hosted project. Without --apply it only previews.
Hosted import needs SUPABASE_ACCESS_TOKEN (Database read/write) and a project ref
(--project-ref or SUPABASE_PROJECT_REF).`;

function parseArgs(argv) {
  const options = { apply: false, local: true, remote: true, projectRef: process.env.SUPABASE_PROJECT_REF?.trim() || null, inputDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--local-only") options.remote = false;
    else if (arg === "--remote-only") options.local = false;
    else if (arg === "--project-ref") options.projectRef = argv[++i];
    else if (arg.startsWith("--project-ref=")) options.projectRef = arg.slice("--project-ref=".length);
    else if (arg === "--help" || arg === "-h") { console.log(USAGE); process.exit(0); }
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}\n\n${USAGE}`);
    else if (!options.inputDir) options.inputDir = arg;
    else throw new Error(`Unexpected argument ${arg}\n\n${USAGE}`);
  }
  if (!options.local && !options.remote) throw new Error("--local-only and --remote-only cannot be combined.");
  if (options.remote && !/^[a-z0-9]{20}$/.test(options.projectRef ?? "")) {
    throw new Error(`Hosted import needs a 20-character project ref via --project-ref or SUPABASE_PROJECT_REF (or pass --local-only).\n\n${USAGE}`);
  }
  options.inputDir = path.resolve(options.inputDir ?? path.resolve(projectRoot, "mastersofdiscord"));
  return options;
}

function parseDotEnv(text) {
  const env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    env[line.slice(0, eqIndex).trim()] = line.slice(eqIndex + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return env;
}

async function loadEnv() {
  try {
    return parseDotEnv(await readFile(path.resolve(projectRoot, ".env.local"), "utf8"));
  } catch {
    return {};
  }
}

async function walkJsonFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];
  const ignoredDirs = new Set(["node_modules", ".git", "dist", "supabase"]);
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirs.has(entry.name)) files.push(...(await walkJsonFiles(fullPath)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) {
      files.push(fullPath);
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

async function loadRosterFiles(inputDir) {
  const rosters = [];
  for (const filePath of await walkJsonFiles(inputDir)) {
    const payload = JSON.parse(await readFile(filePath, "utf8"));
    if (!isSyncPairsTrackerExport(payload)) {
      console.log(`Skipped ${filePath} (not a SyncPairsTracker export)`);
      continue;
    }
    rosters.push({ filePath, displayName: path.basename(filePath, path.extname(filePath)), payload });
  }
  return rosters;
}

// ---- local target (supabase-js as the provisioned local member) ----
async function connectLocal() {
  const env = await loadEnv();
  const url = env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321";
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) {
    throw new Error(`.env.local VITE_SUPABASE_URL (${url}) is not a local Supabase URL; refusing to treat it as the local target.`);
  }
  const client = createClient(url, env.VITE_SUPABASE_ANON_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH");
  const { error } = await client.auth.signInWithPassword({
    email: env.LOCAL_MEMBER_EMAIL ?? "member@gvgplanner.local",
    password: env.LOCAL_MEMBER_PASSWORD ?? "GauntletMember123!"
  });
  if (error) throw new Error(`Local sign-in failed: ${error.message}`);
  const { data, error: catalogError } = await client.from("sync_pairs").select("id, display_label, premium_category, image_paths");
  if (catalogError) throw new Error(`Local catalog read failed: ${catalogError.message}`);
  return {
    name: "local",
    catalog: catalogFromRows(data),
    async importRoster(roster, payload) {
      const { error: rpcError } = await client.rpc("import_member_roster", {
        p_member_slug: roster.memberSlug,
        p_display_name: roster.displayName,
        p_raw_payload: payload,
        p_imported_pairs: roster.importedPairs,
        p_unmatched_keys: roster.unmatchedKeys
      });
      if (rpcError) throw new Error(rpcError.message);
    }
  };
}

// ---- hosted target (Management API SQL, like sync:catalog-remote) ----
async function connectRemote(projectRef) {
  const token = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("Set SUPABASE_ACCESS_TOKEN to a Supabase personal access token with Database read and write access (or pass --local-only).");

  async function query(sql, readOnly) {
    const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql, read_only: readOnly }),
      signal: AbortSignal.timeout(60_000)
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message = typeof body?.message === "string" ? ` ${body.message}` : "";
      throw new Error(`HTTP ${response.status}.${message}`);
    }
    return body;
  }

  const rows = await query("select id, display_label, premium_category, image_paths from public.sync_pairs;", true)
    .catch((error) => { throw new Error(`Hosted catalog read failed for ${projectRef}: ${error.message}`); });
  const [importer] = await query(REMOTE_IMPORTER_SQL, true)
    .catch((error) => { throw new Error(`Hosted importer lookup failed for ${projectRef}: ${error.message}`); });
  if (!importer) throw new Error(`Hosted project ${projectRef} has no admin gym member to record as the importer.`);

  return {
    name: `hosted ${projectRef}`,
    catalog: catalogFromRows(rows),
    importer,
    async importRoster(roster, payload) {
      await query(buildRemoteImportSql(importer.id, roster, payload), false);
    }
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rosters = await loadRosterFiles(options.inputDir);
  if (!rosters.length) {
    console.log(`No SyncPairsTracker JSON files found in ${options.inputDir}`);
    return;
  }

  // Connect (read-only) to every target before writing anything.
  const targets = [];
  if (options.local) targets.push(await connectLocal());
  if (options.remote) targets.push(await connectRemote(options.projectRef));

  for (const target of targets) {
    const importerNote = target.importer ? ` as ${target.importer.display_name} into gym "${target.importer.gym_name}"` : "";
    console.log(`\n== ${target.name}${importerNote} (${target.catalog.size} catalog pairs)`);
    let imported = 0;
    let failed = 0;
    for (const { filePath, displayName, payload } of rosters) {
      const roster = parseRoster(displayName, payload, target.catalog);
      const summary = `${roster.displayName} (${roster.importedPairs.length} matched, ${roster.unmatchedKeys.length} unmatched)`;
      if (!options.apply) {
        console.log(`Would import ${summary}`);
        continue;
      }
      try {
        await target.importRoster(roster, payload);
        imported += 1;
        console.log(`Imported ${summary}`);
      } catch (error) {
        failed += 1;
        console.error(`Failed to import ${filePath}: ${error.message}`);
      }
    }
    if (options.apply) {
      console.log(`Finished ${target.name}: ${imported} imported, ${failed} failed.`);
      if (failed) process.exitCode = 1;
    }
  }

  if (!options.apply) console.log(`\nPreview only: ${rosters.length} roster file(s). Re-run with --apply to write.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
