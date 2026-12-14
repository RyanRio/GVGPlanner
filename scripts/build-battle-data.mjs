// Copies BattlePlanner's generated battle data into public/battle-data/ (gitignored) for the lazy-loaded
// damage check: a small pair index, one minified file per pair, and the mechanics catalog.
//   npm.cmd run battle:data          (runs automatically before dev and build)
// Without a BattlePlanner checkout it writes nothing and the damage check reports the engine as unavailable.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findBattlePlannerRoot } from "./lib/battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const out = join("public", "battle-data");
if (!root) {
  console.warn("battle:data: no BattlePlanner checkout (set BATTLEPLANNER_ROOT or add vendor/battleplanner); damage check disabled.");
  process.exit(0);
}
const normalized = join(root, "data", "normalized");
const read = (name) => readFileSync(join(normalized, name), "utf8");
const pairsRaw = read("structured-pairs.json");
const mechanicsRaw = read("mechanics-catalog.json");
const report = JSON.parse(read("structured-import-report.json"));
const pairs = JSON.parse(pairsRaw).pairs;
const mechanics = JSON.parse(mechanicsRaw);

let commit = null;
try { commit = execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* not a git checkout */ }
// The data version changes whenever either generated file changes (uncommitted BattlePlanner edits included).
const dataVersion = createHash("sha256").update(pairsRaw).update(mechanicsRaw).digest("hex").slice(0, 12);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "pairs"), { recursive: true });
for (const pair of pairs) writeFileSync(join(out, "pairs", `${pair.id}.json`), JSON.stringify(pair));
writeFileSync(join(out, "index.json"), JSON.stringify(pairs.map((p) => ({
  id: p.id, trackerPairId: p.trackerPairId, displayName: p.displayName, exAvailable: p.exAvailable, typeId: p.typeId, roleId: p.roleId,
}))));
writeFileSync(join(out, "mechanics.json"), JSON.stringify(mechanics));
writeFileSync(join(out, "manifest.json"), JSON.stringify({
  dataVersion, battlePlannerCommit: commit, gameDataVersion: report.sourceVersion ?? null, generatedAt: new Date().toISOString(), pairCount: pairs.length,
}, null, 2));
console.log(`battle:data: ${pairs.length} pairs, data ${dataVersion} (BattlePlanner ${commit ?? "unknown"}, game data ${report.sourceVersion ?? "?"}) -> ${out}`);
