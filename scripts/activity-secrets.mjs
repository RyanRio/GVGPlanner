// Set the Discord Activity Worker's secrets (docs/DISCORD-ACTIVITY.md) from bot/.env, in one `wrangler secret bulk` call.
//   npm.cmd run activity:secrets               preview: which secrets would be set and from which bot/.env key (never values)
//   npm.cmd run activity:secrets -- --apply    send them to Cloudflare (values go to wrangler over stdin only)
//   --env-file <path>                          read another env file instead of bot/.env
// Values are never printed, written to disk or passed as command arguments.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

// Worker secret ← bot/.env key. The client secret is only used by the Worker; add it to bot/.env once
// (Discord developer portal › OAuth2 › Client Secret).
const SECRETS = {
  DISCORD_CLIENT_ID: "RAMPARDOS_APPLICATION_ID",
  DISCORD_CLIENT_SECRET: "RAMPARDOS_CLIENT_SECRET",
  DISCORD_GUILD_ID: "RAMPARDOS_GUILD_ID",
  SUPABASE_URL: "RAMPARDOS_SUPABASE_URL",
  SUPABASE_SERVICE_ROLE_KEY: "RAMPARDOS_SUPABASE_SERVICE_ROLE_KEY",
};

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const fileArg = argv.indexOf("--env-file");
const envFile = resolve(fileArg >= 0 ? argv[fileArg + 1] ?? "" : "bot/.env");
for (const a of argv) if (a.startsWith("--") && !["--apply", "--env-file"].includes(a)) fail(`Unknown option ${a}. Options: --apply, --env-file <path>`);
if (!existsSync(envFile)) fail(`No env file at ${envFile}.`);

const values = parseEnv(readFileSync(envFile, "utf8"));
const problems = [];
const secrets = {};
for (const [secret, key] of Object.entries(SECRETS)) {
  const value = values[key]?.trim();
  if (!value) { problems.push(`${key} is missing in ${envFile} (needed for ${secret}).`); continue; }
  secrets[secret] = value;
}
// The Worker runs on Cloudflare: it must reach the hosted project, never a local one.
if (secrets.SUPABASE_URL && !/^https:\/\//.test(secrets.SUPABASE_URL)) problems.push("RAMPARDOS_SUPABASE_URL isn't an https URL (a local Supabase can't be reached from Cloudflare).");
if (values.RAMPARDOS_USE_LOCAL_SUPABASE === "true") problems.push("RAMPARDOS_USE_LOCAL_SUPABASE=true: this env file targets local Supabase; use the hosted bot env (--env-file).");
for (const id of ["DISCORD_CLIENT_ID", "DISCORD_GUILD_ID"]) if (secrets[id] && !/^[0-9]{17,20}$/.test(secrets[id])) problems.push(`${SECRETS[id]} isn't a Discord id.`);

console.log(`Worker secrets from ${envFile}:`);
for (const [secret, key] of Object.entries(SECRETS)) console.log(`  ${secrets[secret] ? "✓" : "✗"} ${secret.padEnd(26)} ← ${key}`);
if (problems.length) fail(problems.join("\n"));
if (!apply) {
  console.log("\nPREVIEW ONLY. Re-run with --apply to upload them to the gvgplanner Worker (wrangler secret bulk).");
  process.exit(0);
}

const child = spawn("npx", ["wrangler", "secret", "bulk"], { stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
child.stdin.end(JSON.stringify(secrets));
child.on("exit", (code) => {
  if (code) fail(`wrangler secret bulk exited with ${code}.`);
  console.log("\nSecrets set. They apply to the deployed Worker right away; no redeploy needed.");
});

function fail(message) {
  console.error(`\nactivity:secrets: ${message}`);
  process.exit(1);
}
