import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELD_DR_FRACTION, buildPairCrosswalk, engineBuild, enemyFromUnit, mapBattleRule, mapEnemyPassive, needsAffectedTarget, startingSyncBuffs, type BuildSettings, type EnginePairRef, type EngineGridCell } from "./battle-engine-bridge.ts";
import type { ExportUnit } from "../../shared/challenge-export.mjs";

const pair = (id: string, trackerPairId: string, extra: Partial<EnginePairRef> = {}): EnginePairRef & { grid: EngineGridCell[] } => ({
  id, trackerPairId, displayName: `Pair ${id}`, exAvailable: true,
  grid: [{ cellId: 1, requiredMoveLevel: 1 }, { cellId: 2, requiredMoveLevel: 3 }], ...extra,
});
const settings = (over: Partial<BuildSettings> = {}): BuildSettings => ({
  moveLevel: 5, isEx: false, exRoleUnlocked: false, superawakening: 0, potential: 0, level: 200, luckySkillId: null, gridCellIds: [],
  gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 }, ...over,
});

test("crosswalk joins on tracker id only; unmapped engine pairs are never joined", () => {
  const engine = [pair("a", "001|0001"), pair("v1", "157|0892"), pair("v2", "157|0892|2"), pair("x", "unmapped:18000020871"), pair("d1", "200|0001"), pair("d2", "200|0001")];
  const walk = buildPairCrosswalk(["001|0001", "157|0892", "157|0892|2", "001|0869", "unmapped:18000020871", "200|0001"], engine);
  assert.equal(walk.byGvgId.get("001|0001"), "a");
  assert.equal(walk.byGvgId.get("157|0892"), "v1");
  assert.equal(walk.byGvgId.get("157|0892|2"), "v2");
  assert.deepEqual(walk.noBattleData, ["001|0869", "unmapped:18000020871"]);
  assert.deepEqual(walk.ambiguous, [{ gvgId: "200|0001", candidates: ["d1", "d2"] }]);
  assert.equal(buildPairCrosswalk(["200|0001"], engine, { "200|0001": "d2" }).byGvgId.get("200|0001"), "d2");
  assert.throws(() => buildPairCrosswalk([], engine, { "1|1": "missing" }), /no BattlePlanner pair/);
});

test("engine build carries every setting and refuses what the engine would ignore", () => {
  const p = pair("a", "001|0001");
  const b = engineBuild(p, settings({ moveLevel: 3, isEx: true, exRoleUnlocked: true, superawakening: 2, potential: 20, luckySkillId: 13016403, gridCellIds: [1, 2] }));
  assert.deepEqual([b.moveLevel, b.isEx, b.exRoleUnlocked, b.superawakeningLevel, b.potential, b.level, b.luckySkillId, b.selectedGridCellIds], [3, true, true, 2, 20, 200, 13016403, [1, 2]]);
  assert.throws(() => engineBuild(p, settings({ moveLevel: 2, gridCellIds: [2] })), /needs move level 3/);
  assert.throws(() => engineBuild(p, settings({ gridCellIds: [9] })), /not on this pair's grid/);
  assert.throws(() => engineBuild(p, settings({ exRoleUnlocked: true })), /EX role needs EX/);
  assert.throws(() => engineBuild(pair("b", "x", { exAvailable: false }), settings({ isEx: true })), /no EX/);
  assert.throws(() => engineBuild(p, settings({ potential: 21 })), /potential/);
});

const unit: ExportUnit = {
  position: "center", hp: 500500, attack: 960, defense: 83, specialAttack: 960, specialDefense: 83, speed: 67,
  weakness: "Fighting", focus: "Physical Moves", passives: ["Chase Down 5"], adjustments: ["Trained Body (Remove)"], damageReduction: null,
};

test("enemy maps defenses, weakness and stated setup; passives are reported, not modelled", () => {
  const { enemy, weaknessTypeId, unmodelled } = enemyFromUnit(unit, { defenseRank: -2, rebuffRanks: 3 });
  assert.equal(weaknessTypeId, 7);
  assert.deepEqual(enemy, { defense: 83, specialDefense: 83, defenseRank: -2, specialDefenseRank: 0, typeRebuffRanks: { 7: -3 }, statReductionMitigations: { defense: 0, specialDefense: 0.5 } });
  assert.deepEqual(unmodelled, ["passive: Chase Down 5"]);
  assert.throws(() => enemyFromUnit({ ...unit, defense: null }), /no Def/);
  assert.deepEqual(enemyFromUnit(unit, { rebuffRanks: 1, otherRebuffs: { 4: 2 } }).enemy.typeRebuffRanks, { 4: -2, 7: -1 });
  assert.deepEqual(enemyFromUnit(unit, { cheer: true }).enemy.damageRules, [{ kind: "cheer", additive: 0.5 }]);
  assert.throws(() => enemyFromUnit(unit, { rebuffRanks: 4 }), /outside 0..3/);
  assert.throws(() => enemyFromUnit(unit, { otherRebuffs: { 4: 4 } }), /outside 0..3/);
});

test("starting sync buffs come from the challenge ticket table", () => {
  const tickets = [{ tickets: 1, seconds: 60, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 180, syncBuff: null }];
  assert.equal(startingSyncBuffs(tickets, 2), 2);
  assert.throws(() => startingSyncBuffs(tickets, 3), /no sync-buff value/);
});

test("enemy passives: only unambiguous texts are modelled; the rest keep their text as unmodelled", () => {
  assert.deepEqual(mapEnemyPassive("Sterner Stuff 3")?.enemy, { damageReductions: [{ category: "physical", fraction: 0.3, scope: "move" }] });
  assert.deepEqual(mapEnemyPassive("Sterner Stuff 9")?.enemy, { damageReductions: [{ category: "physical", fraction: 0.7, scope: "move" }] });
  assert.equal(mapEnemyPassive("Survivor Mentality"), null); // only while in a pinch: conditional
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Physical DR on Field")?.enemy, { damageReductions: [{ category: "physical", fraction: FIELD_DR_FRACTION, source: "field" }] });
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Special DR on Field")?.enemy, { damageReductions: [{ category: "special", fraction: FIELD_DR_FRACTION, source: "field" }] });
  assert.equal(FIELD_DR_FRACTION, 0.5); // user-confirmed
  assert.equal(mapEnemyPassive("Debut: Continuous Ghost Zone"), null);
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Sun")?.field, { kind: "weather", id: "Sun", side: "opponents", remainingActions: null });
  const r = enemyFromUnit({ ...unit, passives: ["Sterner Stuff 2", "Debut: Endure", "Debut: Continuous Sandstorm", "Chase Down 5"], adjustments: [], damageReduction: "All Enemy - Level 4" });
  assert.deepEqual(r.enemy.damageReductions, [{ category: "physical", fraction: 0.2, scope: "move" }]);
  assert.equal(r.enemy.enduring, true);
  assert.deepEqual(r.fields.map((f) => f.id), ["Sandstorm"]);
  assert.deepEqual(r.modelled.map((m) => m.protection ?? null), [null, null, "damage-reduction-passives", "enduring", null]);
  assert.deepEqual(r.unmodelled, ["passive: Chase Down 5"]);
});

test("immunities: Def that cannot be lowered is calculated at 0, whatever rank was entered", () => {
  const r = enemyFromUnit({ ...unit, passives: ["Unbending"], adjustments: [] }, { defenseRank: -6, specialDefenseRank: -6 });
  assert.deepEqual([r.enemy.defenseRank, r.enemy.specialDefenseRank], [0, -6]);
  assert.deepEqual(r.enemy.statDropImmunities, ["defense"]);
  assert.ok(r.assumptions.some((a) => /Def -6 was entered but this enemy's Def cannot be lowered/.test(a)));
  assert.deepEqual(r.unmodelled, []);
  assert.deepEqual(enemyFromUnit({ ...unit, passives: ["Antitoxin", "Lithe"] }).enemy.conditionImmunities, ["poisoned", "badly poisoned", "paralyzed"]);
});

test("battle rules: each clause of the rule label maps, and an unknown clause stays unmodelled", () => {
  const rules = (rule: string | null, setup = {}) => enemyFromUnit({ ...unit, passives: [], adjustments: [] }, setup, { rule, units: [] });
  assert.equal(rules("No rules").enemy.damageRules, undefined);
  assert.equal(rules(null).enemy.damageRules, undefined);
  assert.deepEqual(rules("Zero special damage; Normal or supereffective only; ally supereffective power ↑5").enemy.damageRules, [
    { kind: "no-damage-from-category", category: "special" }, { kind: "super-effective-only", exceptTypeIds: [1] }, { kind: "super-effective-power-bonus", additive: 0.5 }]);
  assert.deepEqual(rules("Zero physical damage").enemy.damageRules, [{ kind: "no-damage-from-category", category: "physical" }]);
  assert.deepEqual(rules("Zero damage when not super effective").enemy.damageRules, [{ kind: "super-effective-only" }]);
  const gauge = rules("Ally move gauge max -2");
  assert.deepEqual([gauge.enemy.damageRules, gauge.unmodelled], [undefined, []]);
  // No. 6 (in-game notice) combines these; the labels are the ones No. 3 and No. 4 used for the same rules.
  const no6 = rules("P-move power ↑ 5; zero damage when not super effective");
  assert.deepEqual([no6.enemy.damageRules, no6.unmodelled], [[{ kind: "super-effective-only" }], []]);
  assert.deepEqual(rules("Zero physical damage; zero damage when not super effective").enemy.damageRules,
    [{ kind: "no-damage-from-category", category: "physical" }, { kind: "super-effective-only" }]);
  assert.deepEqual(rules("Zero damage when unaffected; zero damage when not super effective").enemy.damageRules,
    [{ kind: "no-damage-unless-affected" }, { kind: "super-effective-only" }]);
  assert.deepEqual(rules("Something new; Zero special damage").unmodelled, ["rule: Something new"]);
  assert.equal(mapBattleRule("Zero damage"), null);
});

test("conditions an earlier run left are on the enemy from the start, unless it can't have them", () => {
  const left = (conditions: string[], passives: string[] = []) => enemyFromUnit({ ...unit, passives, adjustments: [] }, { conditions });
  assert.deepEqual(left(["badly poisoned", "Paralyzed", "Confused", "Tickled"]).enemy.conditions, ["Badly Poisoned", "Confused"]); // one status condition at a time
  const immune = left(["Badly Poisoned"], ["Antitoxin"]);
  assert.equal(immune.enemy.conditions, undefined);
  assert.ok(immune.assumptions.some((x) => /Badly Poisoned was entered but this enemy cannot have it/.test(x)));
  // BattlePlanner checks the rule against the conditions itself, so it stays.
  assert.deepEqual(enemyFromUnit({ ...unit, passives: [] }, { conditions: ["Paralyzed"] }, { rule: "Zero damage when unaffected", units: [] }).enemy.damageRules, [{ kind: "no-damage-unless-affected" }]);
});

test("the unaffected rule zeroes damage until the user states the enemy is affected", () => {
  const rule = "Zero damage when unaffected; Normal or supereffective only";
  const run = (affected: boolean) => enemyFromUnit({ ...unit, passives: [] }, { affected }, { rule, units: [] });
  assert.deepEqual(run(false).enemy.damageRules?.map((r) => r.kind), ["no-damage-unless-affected", "super-effective-only"]);
  assert.deepEqual(run(true).enemy.damageRules?.map((r) => r.kind), ["super-effective-only"]);
  assert.ok(run(true).assumptions.some((a) => /is stated to have a status condition/.test(a)));
  assert.deepEqual([needsAffectedTarget(rule), needsAffectedTarget("Zero special damage"), needsAffectedTarget(null)], [true, false, false]);
});

test("the center's field effects reach the sides once; its own passives do not", () => {
  const center: ExportUnit = { ...unit, passives: ["Debut: Continuous Physical DR on Field", "Debut: Continuous Sun", "Sterner Stuff 2", "Lithe"], adjustments: [] };
  const side: ExportUnit = { ...unit, position: "sides", passives: ["Flameproof"], adjustments: [] };
  const battle = { rule: null, units: [center, side] };
  const s = enemyFromUnit(side, {}, battle);
  assert.deepEqual(s.enemy.damageReductions, [{ category: "physical", fraction: FIELD_DR_FRACTION, source: "field" }]);
  assert.deepEqual(s.fields.map((f) => f.id), ["Sun"]);
  assert.deepEqual(s.enemy.conditionImmunities, ["burned"]);
  assert.equal(enemyFromUnit(center, {}, battle).enemy.damageReductions?.length, 2);
});

test("Sunscreen 5 and Trained Mind 3 use the confirmed amounts; other ranks stay unmodelled", () => {
  const r = enemyFromUnit({ ...unit, passives: ["Sunscreen 5"], adjustments: ["Trained Mind 3"] });
  assert.deepEqual(r.enemy.damageReductions, [{ category: "all", fraction: 0.5, scope: "move", weather: "sun" }]);
  assert.deepEqual(r.enemy.statReductionMitigations, { defense: 0.5, specialDefense: 0.3 });
  assert.deepEqual(r.unmodelled, []);
  assert.deepEqual([mapEnemyPassive("Sunscreen 4"), mapEnemyPassive("Trained Mind 9"), mapEnemyPassive("Trained Mind 3 (Remove)")], [null, null, null]);
});

test("Level 4 enemies soften Def and Sp. Def drops by 50% unless an adjustment changes it", () => {
  const softening = (adjustments: string[], damageReduction: string | null = "All Enemies - Level 4 (GvG)") => {
    const r = enemyFromUnit({ ...unit, passives: [], adjustments, damageReduction });
    return [r.enemy.statReductionMitigations, r.unmodelled];
  };
  assert.deepEqual(softening([]), [{ defense: 0.5, specialDefense: 0.5 }, []]);
  assert.deepEqual(softening(["Trained Body (Remove)"]), [{ defense: 0, specialDefense: 0.5 }, []]);
  assert.deepEqual(softening(["Trained Mind 3"]), [{ defense: 0.5, specialDefense: 0.3 }, []]);
  assert.deepEqual(softening([], "All Enemies - Level 3 (GvG)"), [undefined, ["damage reduction: All Enemies - Level 3 (GvG)"]]);
  assert.deepEqual(softening([], "All Enemy - Level 4"), [{ defense: 0.5, specialDefense: 0.5 }, []]);
  // Not stored by older imports: Level 4 is assumed, and said so.
  assert.deepEqual(softening([], null), [{ defense: 0.5, specialDefense: 0.5 }, []]);
  assert.ok(enemyFromUnit({ ...unit, damageReduction: null }).assumptions.some((a) => /Level 4 is assumed/.test(a)));
  assert.ok(!enemyFromUnit({ ...unit, damageReduction: "All Enemy - Level 4" }).assumptions.some((a) => /is assumed/.test(a)));
});
