// Prototype (phase 1 of exports/battleplanner-integration-proposal.md): first-action damage for a
// three-pair GVGPlanner team against one challenge battle, computed by BattlePlanner's engine.
// Read-only: reads a challenge export and BattlePlanner's generated data; writes only to exports/.
//
//   npm.cmd run engine:preview -- --challenge <gvg-challenge.json> --circuit 1 --slot 1 --pairs <id>,<id>,<id>
//     [--move-levels 5,5,5] [--ex 1,0,0] [--tickets 1|2|3] [--unit center|sides]
//     [--def=-N] [--spdef=-N] [--rebuff 0-3] [--affected] [--bp-root <BattlePlanner checkout>] [--crosswalk]
//
// --affected: the enemy has a status condition or interference (lifts the "zero damage when unaffected" rule).
// --crosswalk prints how the challenge's important/rebuff/setup pair ids join to BattlePlanner pairs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { ChallengeExport } from "../shared/challenge-export.d.mts";
import { buildPairCrosswalk, engineBuild, enemyFromUnit, startingSyncBuffs, type EngineGridCell, type EnginePairRef } from "./lib/battle-engine-bridge.ts";
import { resolveBuild } from "../src/lib/battle-builds.ts";

const { values } = parseArgs({ options: {
  challenge: { type: "string" }, circuit: { type: "string", default: "1" }, slot: { type: "string", default: "1" },
  pairs: { type: "string" }, "move-levels": { type: "string", default: "5,5,5" }, ex: { type: "string", default: "0,0,0" },
  tickets: { type: "string", default: "1" }, unit: { type: "string", default: "center" },
  def: { type: "string", default: "0" }, spdef: { type: "string", default: "0" }, rebuff: { type: "string", default: "0" },
  "bp-root": { type: "string" }, crosswalk: { type: "boolean", default: false }, affected: { type: "boolean", default: false },
} });

/** BATTLEPLANNER_ROOT, else the first ancestor with a sibling BattlePlanner checkout (works from worktrees). */
function findBattlePlanner(): string {
  const explicit = values["bp-root"] ?? process.env.BATTLEPLANNER_ROOT;
  if (explicit) return resolve(explicit);
  for (let dir = process.cwd(); dirname(dir) !== dir; dir = dirname(dir)) {
    const candidate = join(dirname(dir), "BattlePlanner");
    if (existsSync(join(candidate, "src", "engine", "scenario.ts"))) return candidate;
  }
  throw new Error("BattlePlanner checkout not found: pass --bp-root or set BATTLEPLANNER_ROOT.");
}

const bpRoot = findBattlePlanner();
const engine = async (file: string) => import(pathToFileURL(join(bpRoot, "src", "engine", file)).href);
const [{ actionsForBuilds, evaluateActionDamage, enemyStatRanks }, { applyTeamEntryMechanics, initialBattleState }, { mechanicsByTeam }, { resolvePassiveMechanics }] =
  await Promise.all([engine("action-damage.ts"), engine("battle-state.ts"), engine("pair-mechanics.ts"), engine("resolve-passives.ts")]);

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
type EnginePair = EnginePairRef & { grid: EngineGridCell[]; teamSkills: Array<{ theme: string }> };
const enginePairs = (readJson(join(bpRoot, "data", "normalized", "structured-pairs.json")) as { pairs: EnginePair[] }).pairs;
const rawMechanics = readJson(join(bpRoot, "data", "normalized", "mechanics-catalog.json"));
const mechanics = {
  passives: resolvePassiveMechanics(rawMechanics.passives),
  gridAbilities: new Map(rawMechanics.gridAbilities.map((entry: { abilityId: string; mechanic: unknown }) => [entry.abilityId, entry.mechanic])),
};

if (!values.challenge) throw new Error("Pass --challenge <file> (npm.cmd run agent -- challenge-export writes one).");
const doc = readJson(values.challenge) as ChallengeExport;
// Reviewed fixes for ids the BattlePlanner importer derives differently (empty until the user confirms them).
const overrides: Record<string, string> = {};

if (values.crosswalk) {
  const ids = [...new Set([...doc.leaders.flatMap((l) => [...l.importantPairs, ...l.rebuffPairs]), ...doc.setupPairs].map((p) => p.pairId))];
  const walk = buildPairCrosswalk(ids, enginePairs, overrides);
  const label = new Map([...doc.leaders.flatMap((l) => [...l.importantPairs, ...l.rebuffPairs]), ...doc.setupPairs].map((p) => [p.pairId, p.label]));
  console.log(`Challenge pairs: ${ids.length}; joined ${walk.byGvgId.size}; no battle data ${walk.noBattleData.length}; ambiguous ${walk.ambiguous.length}`);
  for (const id of walk.noBattleData) console.log(`  no battle data ${id}  ${label.get(id)}`);
  for (const a of walk.ambiguous) console.log(`  ambiguous ${a.gvgId}  ${label.get(a.gvgId)} -> ${a.candidates.join(", ")}`);
  process.exit(0);
}

const gvgIds = (values.pairs ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (gvgIds.length !== 3 || new Set(gvgIds).size !== 3) throw new Error("Pass --pairs with three different GVGPlanner pair ids.");
const walk = buildPairCrosswalk(gvgIds, enginePairs, overrides);
if (walk.noBattleData.length || walk.ambiguous.length)
  throw new Error(`No BattlePlanner pair for ${[...walk.noBattleData, ...walk.ambiguous.map((a) => a.gvgId)].join(", ")}.`);
const levels = values["move-levels"]!.split(",").map(Number);
const exFlags = values.ex!.split(",").map((s) => s.trim() === "1");
const byId = new Map(enginePairs.map((p) => [p.id, p]));
// --move-levels takes SyncPairsTracker levels (1-10: 6-10 = move level 5 + superawakening 1-5); no saved builds here.
const bridged = gvgIds.map((gvgId, i) => {
  const pair = byId.get(walk.byGvgId.get(gvgId)!)!;
  const resolved = resolveBuild(pair.displayName, { rawValue: `${levels[i]! - 1}|0|5|0|0`, syncLevel: Math.min(5, levels[i]!), isEx: exFlags[i]! }, null);
  return { build: engineBuild(pair, resolved.settings), assumptions: resolved.assumptions };
});
const builds = bridged.map((b) => b.build);

const battle = doc.battles.find((b) => b.circuit === Number(values.circuit) && b.slot === Number(values.slot));
if (!battle) throw new Error(`Circuit ${values.circuit} / leader ${values.slot} is not in the challenge export.`);
const unit = battle.units.find((u) => u.position === values.unit);
if (!unit) throw new Error(`No ${values.unit} unit in that battle.`);
const { enemy, weaknessTypeId, assumptions: enemyAssumptions, unmodelled } = enemyFromUnit(unit,
  { defenseRank: Number(values.def), specialDefenseRank: Number(values.spdef), rebuffRanks: Number(values.rebuff), affected: values.affected }, battle);
const ticketCount = Number(values.tickets) as 1 | 2 | 3;
const syncBuffRanks = startingSyncBuffs(doc.tickets, ticketCount);

const byPair = mechanicsByTeam(builds, mechanics);
let state = { ...initialBattleState(builds.map((b) => b.pair.id)), opponentsOnField: 3, syncBuffRanks };
state = applyTeamEntryMechanics(state, builds.map((b) => ({ pairId: b.pair.id, themes: (b.pair as EnginePair).teamSkills.map((s) => s.theme), mechanics: [...(byPair.get(b.pair.id) ?? [])] })),
  [{ targetId: "enemy", weaknessTypeId, typeRebuffRanks: enemy.typeRebuffRanks, statRanks: enemyStatRanks(enemy), conditions: [],
    statDropImmunities: enemy.statDropImmunities, conditionImmunities: enemy.conditionImmunities }]);
const context = { builds, mechanics, enemy, weaknessTypeId, opponentCount: 3 as const, targetId: "enemy" };

const rows = [];
for (const action of actionsForBuilds(builds)) {
  const result = evaluateActionDamage(state, action, context);
  if (!result) continue;
  const rolls = result.scoreRolls.map((r: { damage: number }) => r.damage / Math.max(1, result.targetsHit));
  rows.push({ actor: byId.get(action.actorPairId)?.displayName, action: action.label, exact: result.exact,
    // The engine's flag covers the team's mechanics; unmodelled enemy effects also block an exact claim.
    exactForBattle: result.exact && unmodelled.length === 0,
    min: Math.min(...rolls), max: Math.max(...rolls), assumptions: result.assumptions, warnings: result.warnings, trace: result.damage.trace });
}
const bridgeAssumptions = [...bridged.flatMap((b) => b.assumptions), ...enemyAssumptions,
  `${ticketCount} ticket(s): ${syncBuffRanks} starting sync buffs (challenge ticket table).`,
  "Three opponents on the field; first action from the battle-start state after entry effects (no prior moves). Ranges are per target."];

console.log(`${doc.challenge.name} - C${battle.circuit} ${battle.battleName ?? `leader ${battle.slot}`} (${unit.position}); rule: ${battle.rule ?? "none"}`);
for (const r of rows) console.log(`  ${(r.actor ?? "").padEnd(32)} ${String(r.action).padEnd(28)} ${String(r.min).padStart(8)}-${String(r.max).padEnd(8)} ${r.exactForBattle ? "exact" : r.exact ? "engine-exact; enemy effects unmodelled" : "NOT exact"}`);
console.log("Bridge assumptions:"); for (const a of bridgeAssumptions) console.log(`  - ${a}`);
const out = resolve("exports", "battle-engine-preview.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ challenge: doc.challenge, battle: { circuit: battle.circuit, slot: battle.slot, unit: unit.position }, bridgeAssumptions, rows }, null, 2)}\n`);
console.log(`Full results with engine assumptions and traces: ${out}`);
