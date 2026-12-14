import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELD_DR_FRACTION, buildPairCrosswalk, engineBuild, enemyFromUnit, mapEnemyPassive, startingSyncBuffs, type BuildSettings, type EnginePairRef, type EngineGridCell } from "./battle-engine-bridge.ts";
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
  weakness: "Fighting", focus: "Physical Moves", passives: ["Unbending"], adjustments: ["Trained Body (Remove)"], damageReduction: null,
};

test("enemy maps defenses, weakness and stated setup; passives are reported, not modelled", () => {
  const { enemy, weaknessTypeId, unmodelled } = enemyFromUnit(unit, { defenseRank: -2, rebuffRanks: 3 });
  assert.equal(weaknessTypeId, 7);
  assert.deepEqual(enemy, { defense: 83, specialDefense: 83, defenseRank: -2, specialDefenseRank: 0, typeRebuffRanks: { 7: -3 } });
  assert.deepEqual(unmodelled, ["passive: Unbending", "adjustment: Trained Body (Remove)"]);
  assert.throws(() => enemyFromUnit({ ...unit, defense: null }), /no Def/);
  assert.throws(() => enemyFromUnit(unit, { rebuffRanks: 4 }), /outside 0..3/);
});

test("starting sync buffs come from the challenge ticket table", () => {
  const tickets = [{ tickets: 1, seconds: 60, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 180, syncBuff: null }];
  assert.equal(startingSyncBuffs(tickets, 2), 2);
  assert.throws(() => startingSyncBuffs(tickets, 3), /no sync-buff value/);
});

test("enemy passives: only unambiguous texts are modelled; the rest keep their text as unmodelled", () => {
  assert.deepEqual(mapEnemyPassive("Sterner Stuff 3")?.enemy, { damageReductions: [{ category: "physical", fraction: 0.3 }] });
  assert.deepEqual(mapEnemyPassive("Sterner Stuff 9")?.enemy, { damageReductions: [{ category: "physical", fraction: 0.7 }] });
  assert.equal(mapEnemyPassive("Survivor Mentality"), null); // only while in a pinch: conditional
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Physical DR on Field")?.enemy, { damageReductions: [{ category: "physical", fraction: FIELD_DR_FRACTION }] });
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Special DR on Field")?.enemy, { damageReductions: [{ category: "special", fraction: FIELD_DR_FRACTION }] });
  assert.match(mapEnemyPassive("Debut: Continuous Special DR on Field")!.effect.modelled, /placeholder/);
  assert.equal(mapEnemyPassive("Debut: Continuous Ghost Zone"), null);
  assert.deepEqual(mapEnemyPassive("Debut: Continuous Sun")?.field, { kind: "weather", id: "Sun", side: "opponents", remainingActions: null });
  const r = enemyFromUnit({ ...unit, passives: ["Sterner Stuff 2", "Debut: Endure", "Debut: Continuous Sandstorm", "Unbending"], adjustments: [], damageReduction: "All Enemy - Level 4" });
  assert.deepEqual(r.enemy.damageReductions, [{ category: "physical", fraction: 0.2 }]);
  assert.equal(r.enemy.enduring, true);
  assert.deepEqual(r.fields.map((f) => f.id), ["Sandstorm"]);
  assert.deepEqual(r.modelled.map((m) => m.protection ?? null), ["damage-reduction-passives", "enduring", null]);
  assert.deepEqual(r.unmodelled, ["passive: Unbending", "damage reduction: All Enemy - Level 4"]);
});
