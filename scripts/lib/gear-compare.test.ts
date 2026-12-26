// src/lib/gear-compare.ts against BattlePlanner's engine and the gym's "Skill Gear Comparison Tool" sheet.
//   npm.cmd run test:gear-compare
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { BattleKit, DamageCheckSlot, EngineIndexPair, EnginePair } from "../../src/lib/battle-engine";
import { buildPairCrosswalk } from "../../src/lib/battle-engine-bridge";
import { DEFAULT_SITUATION, compareGear, verdict, winnerOf, type GearSituation } from "../../src/lib/gear-compare";
import { gearSetProblems, newGearSet, normalizeGearSlots, type GearSlots, type SkillGearPieceData } from "../../shared/gear-sets.mjs";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const dataDir = join("public", "battle-data");
const skip = root && existsSync(join(dataDir, "gear-catalog.json")) ? false : "needs a BattlePlanner checkout and npm.cmd run battle:data";
const json = (file: string) => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

async function testKit(): Promise<BattleKit> {
  const mod = (file: string) => import(pathToFileURL(join(root!, "src", file)).href);
  const parts = await Promise.all(["engine/action-damage.ts", "engine/battle-state.ts", "engine/pair-mechanics.ts", "engine/resolve-passives.ts", "engine/grid.ts",
    "engine/gear.ts", "engine/terrain.ts", "domain/gear.ts"].map(mod));
  const engine = Object.assign({ available: true }, ...parts.map((p) => ({ ...p })));
  const index = json("index.json") as EngineIndexPair[];
  const raw = json("mechanics.json");
  return {
    engine, index, manifest: json("manifest.json"),
    mechanics: { passives: engine.resolvePassiveMechanics(raw.passives), gridAbilities: new Map(raw.gridAbilities.map((g: { abilityId: string; mechanic: unknown }) => [g.abilityId, g.mechanic])) },
    passiveNames: new Map(), gridMechanics: new Map(),
    crosswalk: (ids) => buildPairCrosswalk(ids, index),
    loadPair: async (id) => json(`pairs/${id}.json`) as EnginePair,
    gearCatalog: async () => engine.loadGearCatalog(json("gear-catalog.json")),
  };
}
const kit = skip ? null : await testKit();

/** Pairs of one type with a buddy attack, so every kind of attack is compared. */
function pairsOf(typeId: number, count = 3): EnginePair[] {
  const out: EnginePair[] = [];
  for (const p of kit!.index) {
    if (out.length === count) break;
    if (p.typeId !== typeId || p.trackerPairId.startsWith("unmapped:") || kit!.crosswalk([p.trackerPairId]).byGvgId.get(p.trackerPairId) !== p.id) continue;
    const pair = json(`pairs/${p.id}.json`) as EnginePair & { moves: Array<{ group: string; basePower: number }> };
    if (pair.moves.some((m) => m.group === "Buddy" && m.basePower > 0)) out.push(pair);
  }
  assert.equal(out.length, count);
  return out;
}
const slot = (p: EnginePair): DamageCheckSlot => ({ pairId: p.trackerPairId, label: p.displayName, build: null,
  roster: { pairId: p.trackerPairId, label: p.displayName, syncLevel: 5, isEx: false, rawValue: "" } as DamageCheckSlot["roster"] });
const effect = (family: number, group: number, percent: number) => Number(`30${[family, group, percent].map((n) => String(n).padStart(2, "0")).join("")}`);
const typeTheme = (typeId: number) => 20010000 + typeId;
const piece = (typeId: number, stats: SkillGearPieceData["stats"], effectIds: number[]): SkillGearPieceData => ({ kind: "skill", featherId: null, themeIds: [typeTheme(typeId)], stats, effectIds });
const set = (over: Partial<GearSlots>): GearSlots => ({ Bandana: null, Bracelet: null, Pin: null, ...over });
const at = (over: Partial<GearSituation>): GearSituation => ({ ...DEFAULT_SITUATION, ...over });

test("the sheet's Offensive tab example gives the same answer in the engine", { skip }, async () => {
  const { calculateDamage } = await import(pathToFileURL(join(root!, "src", "engine", "damage.ts")).href);
  // Offensive stat 679, move power 505, defense 83. Gear A: +20, moves 1%. Gear B: +0, moves 4%.
  const damage = (stat: number, percent: number) => calculateDamage({ basePower: 505, moveLevel: 1, gridPower: 0, additivePowerBoosts: [], conditionalMoveMultiplier: 1,
    attackStat: 679, attackRank: 0, additiveAttack: stat, attackStatMultipliers: [], defenseStat: 83, defenseRank: 0, critical: false,
    // A large multiplier keeps whole-number rounding out of a 0.02% difference.
    environmentMultipliers: [{ label: "scale", value: 1000 }], gearDamageMultiplier: 1 + percent / 100 }).rolls.at(-1).damage;
  assert.ok(Math.abs((damage(0, 4) / damage(20, 1) - 1) * 100 - 0.02407966118) < 0.001, "moves: B is 0.024% better");
  assert.ok(Math.abs((damage(20, 0) / damage(0, 0) - 1) * 100 - 2.9455081) < 0.001, "syncs: A is 2.95% better");
});

test("every attack's difference is the sheet's formula: (stat with gear) × (1 + gear %)", { skip }, async () => {
  let checked = 0;
  const groups = new Set<string>();
  for (const typeId of [2, 3, 5, 11, 16]) {
    const slots = pairsOf(typeId).map(slot);
    const a = set({ Bandana: piece(typeId, [{ stat: "specialAttack", value: 80 }], [effect(2, 1, 3)]), Bracelet: piece(typeId, [{ stat: "attack", value: 80 }], [effect(2, 1, 3)]) });
    const b = set({ Bandana: piece(typeId, [{ stat: "specialAttack", value: 40 }], [effect(1, 1, 3), effect(1, 2, 3), effect(1, 3, 3)]), Bracelet: piece(typeId, [{ stat: "attack", value: 40 }], [effect(2, 3, 3)]) });
    for (const situation of [at({ attackTypeId: typeId }), at({ attackTypeId: typeId, maxed: false, critical: false })]) {
      const result = await compareGear({ slots, a, b, situation, kit: kit! });
      for (const r of result.rows) {
        const sheet = ((r.b.stat * (1 + r.b.percent / 100)) / (r.a.stat * (1 + r.a.percent / 100)) - 1) * 100;
        // Flooring moves the engine by up to 1 damage in each figure and 1 in each stat.
        const tolerance = 100 * (2 / r.a.damage + 2 / r.a.stat);
        assert.ok(Math.abs(r.change - sheet) <= tolerance, `${r.pair} ${r.action}: engine ${r.change}, sheet ${sheet}`);
        groups.add(r.group);
        checked++;
      }
    }
  }
  assert.ok(checked > 60, `${checked} attacks`);
  assert.deepEqual([...groups].sort(), ["buddy", "move", "sync"]);
});

test("boosts don't change which gear is better; conditions do", { skip }, async () => {
  const slots = pairsOf(2).map(slot);
  const plain = set({ Bracelet: piece(2, [{ stat: "attack", value: 60 }], []), Bandana: piece(2, [{ stat: "specialAttack", value: 60 }], []) });
  const burn = set({ Bracelet: piece(2, [{ stat: "attack", value: 60 }], [effect(1, 4, 5)]), Bandana: piece(2, [{ stat: "specialAttack", value: 60 }], [effect(2, 4, 5)]) });
  const run = (over: Partial<GearSituation>) => compareGear({ slots, a: plain, b: burn, situation: at({ attackTypeId: 2, ...over }), kit: kit! });
  const none = await run({});
  assert.ok(none.rows.every((r) => winnerOf(r.change) === "equal"));
  assert.match(verdict(none.rows), /same damage/);
  assert.match(none.rows[0]!.b.notApplied.join(), /Burned/i);
  const burned = await run({ targetCondition: "Burned" });
  assert.ok(burned.rows.every((r) => Math.abs(r.change - 5) < 0.1), burned.rows.map((r) => r.change).join());
  assert.match(verdict(burned.rows), /^Gear B hits harder with all \d+ attacks\.$/);
  const start = await run({ targetCondition: "Burned", maxed: false });
  for (const [i, r] of start.rows.entries()) assert.ok(Math.abs(r.change - burned.rows[i]!.change) < 0.4 && burned.rows[i]!.a.damage > r.a.damage);
});

test("skill gear with a theme the pair lacks gives it nothing; a pair off the roster is compared at 5/5 and says so", { skip }, async () => {
  const slots = pairsOf(3).map(slot);
  const other = set({ Bracelet: piece(2, [{ stat: "attack", value: 80 }], [effect(1, 1, 3)]) });
  const result = await compareGear({ slots: [{ ...slots[0]!, roster: null }, slots[1]!, slots[2]!], a: set({}), b: other, situation: at({ attackTypeId: 3 }), kit: kit! });
  assert.ok(result.rows.every((r) => r.change === 0 && r.a.damage === r.none));
  assert.ok(result.assumptions.some((t) => t.startsWith(slots[0]!.label) && /not on the roster/.test(t)));
});

test("weather, terrain, zone and HP turn on the matching effects", { skip }, async () => {
  const slots = pairsOf(16).map(slot);
  const check = async (group: number, percent: number, over: Partial<GearSituation>) => {
    const b = set({ Pin: piece(16, [], [effect(1, group, percent)]) });
    const result = await compareGear({ slots, a: set({}), b, situation: at({ attackTypeId: 16, ...over }), kit: kit! });
    const moves = result.rows.filter((r) => r.group !== "sync");
    assert.ok(moves.length && moves.every((r) => r.b.percent === percent), `group ${group}: ${moves.map((r) => r.b.percent)}`);
    assert.ok(result.rows.filter((r) => r.group === "sync").every((r) => r.b.percent === 0));
  };
  await check(16, 4, { weather: "rain" });
  await check(19, 4, { ground: "Electric Terrain" });
  await check(32, 4, { ground: "Dark Zone" });
  await check(54, 5, { user: "pinch" });
  await check(56, 5, { user: "status" });
  for (const terrain of Object.keys(kit!.engine.TERRAIN_TYPE_IDS)) if (terrain === "Psychic Terrain") await check(21, 4, { ground: terrain });
});

test("verdict names both sets when it depends on the attack", () => {
  const row = (change: number) => ({ change }) as Parameters<typeof verdict>[0][number];
  assert.equal(verdict([row(2), row(-1), row(0)], "Old", "New"), "It depends on the attack: Old hits harder with 1 of 3, New with 1, 1 equal.");
  assert.equal(verdict([]), "These pairs have no attacks to compare.");
});

test("an effect that a piece rolled twice is allowed and counts twice", { skip }, async () => {
  const gc = (await kit!.gearCatalog())!, physical = effect(1, 1, 3), gear = (ids: number[]) => set({ Bracelet: piece(2, [{ stat: "attack", value: 80 }], ids) });
  const twice = gear([physical, physical]);
  assert.deepEqual(gearSetProblems({ ...newGearSet("m"), slots: twice }), []);
  assert.deepEqual(normalizeGearSlots(twice), twice);
  assert.deepEqual(kit!.engine.teamGearSetProblems(gc, twice), []);
  const { rows } = await compareGear({ slots: pairsOf(2).map(slot), a: gear([physical]), b: twice, situation: at({ attackTypeId: 2 }), kit: kit! });
  const helped = rows.filter((r) => r.a.percent);
  assert.ok(helped.length > 0 && helped.every((r) => r.a.percent === 3 && r.b.percent === 6 && r.b.damage > r.a.damage));
});
