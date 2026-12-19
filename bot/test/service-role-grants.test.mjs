// Hosted Supabase doesn't grant service_role table access by default (local Docker does), so every table the bot
// reads directly needs an explicit `grant select ... to service_role` in a migration. Local integration tests can't
// catch a missing grant; this check does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("every table bot/src reads (directly or embedded) has a service_role select grant in a migration", () => {
  const sources = readdirSync(new URL("bot/src/", root)).filter((f) => f.endsWith(".mjs")).map((f) => read(`bot/src/${f}`)).join("\n");
  const tables = new Set([...sources.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]));
  // Embedded resources in selects ("member_slug,member_current_roster(pair_id)", "gym_roster_members!inner(...)")
  // are read with the same role, so they need the grant too.
  for (const select of sources.matchAll(/\.select\((["`])([^"`]*)\1/g))
    for (const m of select[2].matchAll(/([a-z_]+)(?:![a-z_]+)?\(/g)) tables.add(m[1]);
  assert.ok(tables.size > 5, "expected the bot to read tables via client.from(...)");

  const migrationsDir = fileURLToPath(new URL("supabase/migrations/", root));
  const granted = new Set();
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"))) {
    const sql = read(`supabase/migrations/${file}`).replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(/grant\s+([a-z,\s]+?)\s+on\s+(?!function\b|all\b|schema\b)([^;]+?)\s+to\s+([^;]+);/gi)) {
      if (!/\b(select|all)\b/i.test(m[1]) || !/\bservice_role\b/i.test(m[3])) continue;
      for (const name of m[2].split(",")) granted.add(name.trim().replace(/^table\s+/i, "").replace(/^public\./, ""));
    }
  }
  const missing = [...tables].filter((t) => !granted.has(t)).sort();
  assert.deepEqual(missing, [], `add "grant select on public.<table> to service_role;" in a migration for: ${missing.join(", ")}`);
});
