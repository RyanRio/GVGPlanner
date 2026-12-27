// The gym's default gear sets (shared/gear-sets.mjs gymGearSet) against BattlePlanner's gear catalog and rules.
//   npm.cmd run test:gym-gear
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { GEAR_TYPE_NAMES, gearSuitsType, gymGearSet, gymGearTypeId, newGearSet, teamGearChoice, type GearSet } from "../../shared/gear-sets.mjs";
import { reportedGear } from "../../src/lib/reported-gear";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const file = root ? join(root, "data", "gear", "gear-catalog.json") : "";
const skip = file && existsSync(file) ? false : "needs a BattlePlanner checkout";
const load = async () => {
  const [domain, gear] = await Promise.all(["domain", "engine"].map((d) => import(pathToFileURL(join(root!, "src", d, "gear.ts")).href)));
  return { gear, catalog: domain.loadGearCatalog(JSON.parse(readFileSync(file, "utf8"))) };
};
const WTZ: Record<string, object> = {
  Fire: { weather: "sun" }, Water: { weather: "rain" }, Electric: { terrain: "electric" }, Grass: { terrain: "grassy" }, Psychic: { terrain: "psychic" },
};

test("every type has a moves and a sync set: valid rolls that total 30% under its weather, terrain or zone", { skip }, async () => {
  const { gear, catalog } = await load();
  for (const [i, name] of GEAR_TYPE_NAMES.entries()) {
    const typeId = i + 1;
    for (const kind of ["moves", "sync"] as const) {
      const set = gymGearSet(typeId, kind)!;
      assert.deepEqual(gear.teamGearSetProblems(catalog, set.slots), [], set.name);
      const own = gear.resolvePairGear(catalog, set.slots, { typeId, teamSkills: [{ themeId: 20010000 + typeId }] }, { attackTypeId: typeId });
      const family = kind === "moves" ? "moveDamage" : "syncMoveDamage";
      assert.ok(own.damageEffects.every((e: { family: string }) => e.family === family));
      const allowed = [WTZ[name] ?? { zoneTypeId: typeId }, { field: "anyWeatherTerrainZone" }, { moveTypeId: typeId }].map((c) => JSON.stringify(c));
      assert.ok(own.damageEffects.every((e: { condition: object }) => allowed.includes(JSON.stringify(e.condition))), set.name);
      assert.equal(own.damageEffects.reduce((sum: number, e: { percent: number }) => sum + e.percent, 0), 30, set.name);
      assert.deepEqual([own.attack, own.specialAttack, own.stats.hp], [100, 100, 100]);
      const other = gear.resolvePairGear(catalog, set.slots, { typeId: typeId === 1 ? 2 : 1, teamSkills: [{ themeId: 20020001 }] }, { attackTypeId: typeId });
      assert.deepEqual([other.attack, other.damageEffects.length], [0, 0]);
    }
  }
});

const slots = (...ids: string[]) => ids.map((pairId) => ({ pairId }));
const types: Record<string, number> = { rock1: 13, rock2: 13, fly1: 10, fly2: 10, elec: 4 };
const pairTypeId = (id: string) => types[id] ?? null;

test("a team's type: its own, the battle's when it has several, or the one its pairs share", () => {
  assert.equal(gymGearTypeId({ types: ["Rock"], slots: slots("fly1", "fly2", "elec") }, { leaderTypeId: 2, pairTypeId }), 13);
  assert.equal(gymGearTypeId({ types: ["Rock", "Flying"], slots: slots("rock1", "rock2", "elec") }, { leaderTypeId: 10, pairTypeId }), 10);
  // Off-type teams keep attacking with their own type, whatever the opponent is weak to.
  assert.equal(gymGearTypeId({ types: [], slots: slots("elec", "fly1", "fly2") }, { leaderTypeId: 13, pairTypeId }), 10);
  assert.equal(gymGearTypeId({ types: [], slots: slots("elec", "fly1", "rock1") }, { leaderTypeId: 13, pairTypeId }), null);
});

test("the gym default fills in only where the member has no gear of their own for the team", () => {
  const rockTeam = { id: "r", types: ["Rock"], slots: slots("rock1") }, fireTeam = { id: "f", types: ["Fire"], slots: slots("elec") };
  const rock: GearSet = { ...newGearSet("ann", "Rock Gear"), isDefault: true, slots: gymGearSet(13)!.slots };
  const choose = (team: Parameters<typeof teamGearChoice>[0]["team"], over = {}) => {
    const c = teamGearChoice({ team, sets: [], choices: [], memberSlug: "ann", pairTypeId, ...over });
    return c.kind === "set" ? `${c.via}: ${c.set.id === rock.id ? "Rock Gear" : c.set.id}` : `manual: ${c.via}`;
  };
  assert.equal(choose(rockTeam), "gym: gym-13-moves");
  assert.equal(choose({ ...rockTeam, defaultGear: "sync" }), "gym: gym-13-sync");
  assert.equal(choose(rockTeam, { sets: [rock] }), "default: Rock Gear");
  assert.equal(choose(fireTeam, { sets: [rock] }), "gym: gym-2-moves", "a Rock set does nothing for a Fire team");
  assert.equal(choose(fireTeam, { sets: [rock], choices: [{ memberSlug: "ann", teamId: "f", gearSetId: rock.id }] }), "team: Rock Gear");
  assert.equal(choose(rockTeam, { choices: [{ memberSlug: "ann", teamId: "r", gearSetId: null }] }), "manual: team");
  assert.equal(choose(rockTeam, { manualNumbers: true }), "manual: none");
  // Three different types: what the rotation attacks with decides.
  assert.equal(choose({ id: "x", slots: slots("elec", "fly1", "rock1") }, { leaderTypeId: 13 }), "gym: gym-13-moves");
  assert.equal(choose({ id: "x", slots: slots("elec", "fly1", "rock1") }), "manual: none");
  // Gear that is only known from a report counts for that type, unless they saved a set that suits.
  const seen: GearSet = { ...newGearSet("ann", "Seen"), id: "seen", reportedTypeId: 13 };
  assert.equal(choose(rockTeam, { sets: [seen] }), "report: seen");
  assert.equal(choose(rockTeam, { sets: [seen, rock] }), "default: Rock Gear");
  assert.equal(choose(fireTeam, { sets: [seen] }), "gym: gym-2-moves");
  assert.equal(choose(rockTeam, { sets: [{ ...seen, memberSlug: "bob" }] }), "gym: gym-13-moves");
  assert.ok(gearSuitsType({ slots: { Bandana: { kind: "type", typeId: null }, Bracelet: null, Pin: null } }, 2));
});

test("a report's rotation says what gear its player has, unless several members played that rotation", () => {
  const gear = { name: "45%", slots: gymGearSet(13)!.slots }, builds = ["a", "b", "c"].map((pairId) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null }));
  const rotation = (id: string, over = {}) => ({ id, recipe: { steps: [], builds, enemySetup: {}, found: false, gear, ...over } }) as never, challenge = { leaders: [{ slotNumber: 1, weaknessType: "Rock" }] } as never;
  const report = (memberId: string, rotationSimulationId: string | null, over = {}) => ({ memberId, leaderSlot: 1, status: "completed" as const, uncertain: false, rotationSimulationId, team: ["a", "b", "c"], day: 1, ...over });
  const found = (reports: ReturnType<typeof report>[], rotations = [rotation("r")]) => reportedGear(reports, rotations, challenge).map((s) => [s.memberSlug, s.name, s.reportedTypeId]);
  assert.deepEqual(found([report("ann", "r"), report("bob", null)]), [["ann", "45%", 13]]);
  assert.deepEqual(found([report("ann", "r"), report("bob", "r")]), []);
  assert.deepEqual(found([report("ann", "r", { uncertain: true })]), []);
  assert.deepEqual(found([report("ann", "r")], [rotation("r", { gear: undefined })]), []);
  assert.deepEqual(found([report("ann", "s", { day: 2 }), report("ann", "r")], [rotation("r"), rotation("s", { gear: { ...gear, name: "Newer" }, shared: { attackType: "Fire" } })]), [["ann", "45%", 13], ["ann", "Newer", 2]]);
});
