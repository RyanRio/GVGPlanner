// The damage check with everything prepared (runIdealCheck), against BattlePlanner's engine and the bot's /compare numbers.
//   npm.cmd run test:ideal-damage
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { battleAttacks, bestMoves, DAMAGE_CAP, DEFAULT_SETUP, evaluateIdeal, idealDamage, maxedBuild, usesOf } from "../../shared/ideal-damage.mjs";
import { newBuild } from "../../src/lib/battle-builds";
import { gridCutText, runIdealCheck, runTeamScore, type BattleKit, type DamageCheckSlot, type EngineIndexPair, type EnginePair } from "../../src/lib/battle-engine";
import { buildPairCrosswalk } from "../../src/lib/battle-engine-bridge";
import { differences, playerInput, slotLevels } from "../../src/lib/player-damage";
import { atLevel } from "../../src/lib/rotation-compare";
import type { ImportedMember, ImportedPair, PairCatalog } from "../../src/types";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const dataDir = join("public", "battle-data");
const skip = root && existsSync(join(dataDir, "manifest.json")) ? false : "needs a BattlePlanner checkout and npm.cmd run battle:data";
const json = (file: string) => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

async function testKit(): Promise<BattleKit> {
  const files = ["action-damage", "battle-state", "pair-mechanics", "resolve-passives", "grid", "gear", "proc-chance", "scenario", "optimize-grid", "forms", "multistrike", "pair-moves", "move-uses"];
  const parts = await Promise.all(files.map((f) => import(pathToFileURL(join(root!, "src", "engine", `${f}.ts`)).href)));
  const engine = Object.assign({ available: true }, ...parts.map((p) => ({ ...p })));
  const index = json("index.json") as EngineIndexPair[];
  const raw = json("mechanics.json");
  return {
    engine, index, manifest: json("manifest.json"),
    mechanics: { passives: engine.resolvePassiveMechanics(raw.passives), gridAbilities: new Map(raw.gridAbilities.map((g: { abilityId: string; mechanic: unknown }) => [g.abilityId, g.mechanic])) },
    passiveNames: new Map(), passiveTexts: new Map(raw.passives.map((p: { id: number }) => [p.id, p])), gridMechanics: new Map(),
    crosswalk: (ids) => buildPairCrosswalk(ids, index),
    loadPair: async (id) => json(`pairs/${id}.json`) as EnginePair,
    gearCatalog: async () => null,
  };
}
const kit = skip ? null : await testKit();

// Sabi & Rhyperior attacks (physical Ground), with Rika & Great Tusk and Red (1996).
const IDS = ["247|0464", "201|0984", "084|0025|2"];
const unit = (over: Partial<ExportUnit> = {}): ExportUnit => ({ position: "center", hp: 9_000_000, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null, ...over });
// Only Sabi has superawakening.
const slots = (level = 10): DamageCheckSlot[] => IDS.map((pairId) => ({ pairId, label: pairId, owner: "Ryan", roster: atLevel(null, pairId, pairId === IDS[0] ? level : Math.min(5, level)) as ImportedPair,
  build: { ...newBuild(pairId, null), potential: 20, luckySkillId: 13016403, gear: { attack: 100, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent: 20 } } }));
const check = (over: Partial<ExportUnit> = {}, rule: string | null = null, level = 10) =>
  runIdealCheck({ slots: slots(level), unit: unit(over), battle: { rule, units: [unit(over)] }, syncBuffs: 5 }, kit!);
const sabi = (r: Awaited<ReturnType<typeof check>>) => r.pairs.find((p) => p.pairId === IDS[0])!.attacks;

test("the same builds and boss give the number of the bot's card", { skip }, async () => {
  const [sync] = sabi(await check());
  const pairs = await Promise.all(IDS.map((id) => kit!.loadPair(kit!.crosswalk(IDS).byGvgId.get(id)!)));
  const card = evaluateIdeal(kit as never, pairs.map((p) => maxedBuild(p as never)) as never, pairs[0]!.syncMove as never, { ...DEFAULT_SETUP });
  assert.equal(sync!.attack.kind, "sync");
  assert.equal(sync!.first!.max, card.max);
  assert.ok(sync!.conditions.includes("EX Ground Zone"));
});
test("buffs to cap is the first count at which the lowest roll caps", { skip }, async () => {
  const [sync] = sabi(await check());
  const at = async (syncBuffs: number) => sabi(await runIdealCheck({ slots: slots(), unit: unit(), battle: { rule: null, units: [unit()] }, syncBuffs }, kit!))[0]!.first!.min;
  const n = sync!.first!.buffsToCap!;
  assert.ok(await at(n) >= DAMAGE_CAP && await at(n - 1) < DAMAGE_CAP);
});
test("the opponent's rule, protections and defense count", { skip }, async () => {
  const plain = sabi(await check()), blocked = sabi(await check({}, "Zero physical damage"));
  assert.equal(blocked[0]!.first!.max, 0);
  assert.ok(sabi(await check({ defense: 166 }))[0]!.first!.max < plain[0]!.first!.max);
  assert.ok(sabi(await check({ passives: ["Unbending"] }))[0]!.first!.max < plain[0]!.first!.max);
  // The team is taken to have met "zero damage when unaffected".
  assert.equal(sabi(await check({}, "Zero damage when unaffected"))[0]!.first!.max, plain[0]!.first!.max);
});
test("attacks of another type aren't supereffective", { skip }, async () => {
  const ground = sabi(await check()), water = sabi(await check({ weakness: "Water" }));
  assert.ok(water[0]!.first!.max < ground[0]!.first!.max / 2);
  assert.equal(sabi(await check({ weakness: "Water" }, "Zero damage when not super effective"))[0]!.first!.max, 0);
});
test("levels come from the roster", { skip }, async () => {
  assert.ok(sabi(await check({}, null, 1))[0]!.first!.max < sabi(await check())[0]!.first!.max);
  assert.equal(gridCutText({ label: "Florian & Ogerpon", build: null, owner: "Ryan" }, { settings: { moveLevel: 1 }, sources: { moveLevel: "roster" } } as never, 8),
    "Florian & Ogerpon is 1/5 on Ryan's roster, so 8 grid cells of the build can't be used.");
  assert.match(gridCutText({ label: "A", build: { name: "Mine" } as never }, { settings: { moveLevel: 2 }, sources: { moveLevel: "build" } } as never, 1), /in the build "Mine", so 1 grid cell /);
  assert.match(gridCutText({ label: "A", build: { name: "Mine" } as never }, { settings: { moveLevel: 5 }, sources: { moveLevel: "build" } } as never, 3), /3 grid cells .*aren't connected/);
});

const average = (r: { min: number; max: number }) => (Math.min(r.min, DAMAGE_CAP) + Math.min(r.max, DAMAGE_CAP)) / 2;
/** One sync and two of the best move of a pair, from the attacks the page shows: on the center and on the sides. */
const counted = (attacks: ReturnType<typeof sabi>) => {
  const rows = attacks.map((a) => ({ kind: a.attack.kind, each: average(a.attack.kind === "sync" ? a.first! : a.later ?? a.first!), hit: a.targetsHit }));
  const move = rows.filter((r) => r.kind === "move").reduce((a, b) => (b.each * b.hit > a.each * a.hit ? b : a)), sync = rows.find((r) => r.kind === "sync")!;
  return { center: sync.each + 2 * move.each, sides: sync.each * (sync.hit - 1) + 2 * move.each * (move.hit - 1) };
};
test("the ranking figure is one sync and two of the best move, on every opponent hit", { skip }, async () => {
  const input = { slots: slots(), unit: unit(), battle: { rule: null, units: [unit()] }, syncBuffs: 5 };
  const score = await runTeamScore(input, kit!), own = counted(sabi(await runIdealCheck(input, kit!)));
  assert.deepEqual(score.dealers, [0]);
  assert.ok(Math.abs(score.center - own.center) < 1 && Math.abs(score.sides - own.sides) < 1);
  assert.equal(score.damage, score.center + score.sides);
});
test("two damage dealers both count: Arc Suit Brock on one opponent, Perrin on all", { skip }, async () => {
  const ids = ["002|0095|2", "237|0058", "258|0500"], rock = unit({ weakness: "Rock" });
  const input = (levels: number[]) => ({ slots: ids.map((pairId, i): DamageCheckSlot => ({ ...slots()[0]!, pairId, label: pairId, roster: atLevel(null, pairId, levels[i]!) as ImportedPair, build: { ...newBuild(pairId, null), potential: 20 } })),
    unit: rock, battle: { rule: null, units: [rock] }, syncBuffs: 5 });
  const full = input([5, 5, 5]), score = await runTeamScore(full, kit!), { pairs } = await runIdealCheck(full, kit!);
  const [brock, perrin] = [0, 1].map((i) => counted(pairs.find((p) => p.pairId === ids[i])!.attacks));
  assert.deepEqual([...score.dealers].sort(), [0, 1]);
  assert.ok(Math.abs(score.damage - (brock!.center + brock!.sides + perrin!.center + perrin!.sides)) < 1);
  assert.ok(brock!.center > perrin!.center && perrin!.sides > brock!.sides);
  // Less investment in either one lowers the figure.
  for (const levels of [[1, 5, 5], [5, 1, 5]]) assert.ok((await runTeamScore(input(levels), kit!)).damage < score.damage);
});

const team = { id: "t", name: "T", types: [], purpose: "attack", slots: IDS.map((pairId) => ({ pairId, alternates: [] })) } as never;
const catalog = { byId: new Map(IDS.map((id, i) => [id, { label: id, trainerAlt: "", trainerName: ["Sabi", "Rika", "Red"][i] }])), totalPairs: 3 } as unknown as PairCatalog;
const player = (id: string, levels: number[]) => ({ id, displayName: id, pairs: IDS.slice(0, levels.length).map((pairId, i) => atLevel(null, pairId, levels[i]!)) }) as unknown as ImportedMember;
test("players: who has the team, and what makes the difference", () => {
  const gym = { ...newBuild(IDS[0]!, null), isDefault: true }, mine = { ...newBuild(IDS[1]!, "b"), isDefault: true };
  const access = { builds: [gym, mine], memberIds: new Map(), mySlug: null } as never;
  const input = (m: ImportedMember) => playerInput(team, m, access, catalog, "Ground");
  assert.equal(input(player("c", [5, 5])), null);
  const a = input(player("a", [5, 3, 3]))!, b = input(player("b", [3, 3, 3]))!;
  assert.deepEqual(slotLevels(a.slots), ["5", "3", "3"]);
  assert.equal(a.slots[0]!.build, gym);
  assert.deepEqual(differences(b, a, catalog), ["3/5 instead of 5/5 on Sabi", "another build on Rika"]);
  assert.deepEqual(differences(a, b, catalog), ["5/5 instead of 3/5 on Sabi", "no build on Rika"]);
  assert.deepEqual(differences(a, a, catalog), []);
});
test("Red (1996)'s Glorious Thunder is listed next to the move it replaces", { skip }, async () => {
  const red = "084|0025|2", team = [red, "065|0145", "067|0642"];
  const result = await runIdealCheck({ slots: team.map((pairId) => ({ ...slots()[1]!, pairId, label: pairId, roster: atLevel(null, pairId, 5) as ImportedPair, build: { ...slots()[1]!.build!, pairId } })),
    unit: unit({ weakness: "Electric" }), battle: { rule: null, units: [unit({ weakness: "Electric" })] }, syncBuffs: 5 }, kit!);
  const attacks = result.pairs.find((p) => p.pairId === red)!.attacks;
  const named = (name: string) => attacks.find((a) => a.attack.name === name)!;
  const glorious = named("Glorious Thunder"), original = named("The Original Thunder");
  assert.equal(attacks[1], glorious, "strongest move, right after the sync move");
  assert.equal(glorious.attack.power, 1000);
  assert.ok(glorious.later!.max > 1.8 * original.later!.max);
  assert.ok(glorious.attack.notes.includes("once The Original Thunder has been used"));
  const card = idealDamage(kit as never, await kit!.loadPair(kit!.crosswalk([red]).byGvgId.get(red)!), { setup: { attack: "move" },
    partners: await Promise.all(team.slice(1).map((id) => kit!.loadPair(kit!.crosswalk(team).byGvgId.get(id)!))) });
  assert.equal(card.attack.name, "Glorious Thunder");
});

/** A team at 5/5 with the same gear for everyone. */
const teamAgainst = (ids: string[], weakness: string) => ({
  slots: ids.map((pairId): DamageCheckSlot => ({ ...slots()[1]!, pairId, label: pairId, roster: atLevel(null, pairId, 5) as ImportedPair, build: { ...slots()[1]!.build!, pairId } })),
  unit: unit({ weakness }), battle: { rule: null, units: [unit({ weakness })] }, syncBuffs: 5,
});
const attacksOfPair = async (ids: string[], weakness: string) => {
  const { attacks } = (await runIdealCheck(teamAgainst(ids, weakness), kit!)).pairs.find((p) => p.pairId === ids[0])!;
  return (name: string) => attacks.find((a) => a.attack.name === name);
};
test("a Tera Blast counts from the start and reaches all opponents: Dendra", { skip }, async () => {
  const named = await attacksOfPair(["257|0308", "084|0025", "111|0815|2"], "Fighting"), blast = named("Amber Tera Blast")!;
  assert.ok(blast.first!.max > 0 && blast.later!.max > 0);
  assert.equal(blast.targetsHit, 3);
  assert.deepEqual(blast.incomplete, []);
  assert.equal(named("Searing Spirit Focus Blast")!.targetsHit, 1);
  // +20% for each of six Attack ranks. Terastallizing's ×1.5 is for her other moves, not for the Tera move.
  assert.match(blast.steps.find((s) => s.label === "Move multiplier")!.operation, /× 2\.2\)/);
  const score = await runTeamScore(teamAgainst(["257|0308", "084|0025", "111|0815|2"], "Fighting"), kit!);
  const all = (a: typeof blast) => a.first!.max * a.targetsHit;
  assert.ok(all(named("Searing Spirit Focus Blast")!) > all(blast) && score.center > score.sides, "one Focus Blast does more than her Tera Blast on all three");
});
test("Mega moves come with the pair's own sync, and the moves they replace go: Arc Suit Blue", { skip }, async () => {
  const named = await attacksOfPair(["065|0018|2", "065|0149", "084|0025|2"], "Flying"), mega = named("Almighty Air Slash")!, replaced = named("Air Slash")!;
  assert.equal(mega.first, null);
  assert.ok(mega.later!.max > 0 && mega.attack.notes.includes("as Mega Pidgeot"));
  assert.ok(replaced.first!.max > 0);
  assert.equal(replaced.later, null);
});
test("a sync move that a form changes is the one that is used: Terapagos", { skip }, async () => {
  const named = await attacksOfPair(["224|1024", "084|0025", "111|0815|2"], "Normal"), sync = named("Ancient Indigo Disk Tera Starstorm")!;
  assert.equal(sync.attack.power, 600);
  assert.equal(named("Rainbow Jewel Tera Starstorm")!.first, null);
  // Stellar Form: ×1.5 for the Tera type and doubled power, less the loss for hitting all three.
  const { first, later } = named("Tera Starstorm")!;
  assert.ok(Math.abs(later!.max / first!.max - 1.5) < 0.01);
});
test("the ranking counts The Original Thunder once and Glorious Thunder once", { skip }, async () => {
  const input = teamAgainst(["084|0025|2", "065|0145", "067|0642"], "Electric"), named = await attacksOfPair(input.slots.map((s) => s.pairId), "Electric");
  const each = (name: string) => average(named(name)!.later!);
  const score = await runTeamScore(input, kit!);
  assert.deepEqual(score.dealers, [0]);
  assert.ok(Math.abs(score.center - each("Grown Up So Much Thunderbolt") - each("The Original Thunder") - each("Glorious Thunder")) < 1);
});

test("the best way to use two moves keeps to every move's uses", () => {
  const attack = (id: number, damage: number, limit?: number, follows: { id: number } | null = null) => ({ move: { id }, damage, limit, follows });
  const pick = (...attacks: ReturnType<typeof attack>[]) => Object.fromEntries(bestMoves(attacks as never, 2, (a: any) => a.damage).map((x: any) => [x.attack.move.id, x.uses]));
  assert.deepEqual(pick(attack(1, 5), attack(2, 3)), { 1: 2 });
  assert.deepEqual(pick(attack(1, 5, 1), attack(2, 3), attack(3, 2)), { 1: 1, 2: 1 });
  assert.deepEqual(pick(attack(1, 5, 2), attack(2, 3)), { 1: 2 });
  assert.deepEqual(pick(attack(1, 5, 1)), { 1: 1 }, "nothing left to use");
  assert.deepEqual(pick(attack(1, 5, 1), attack(2, 4, 1, { id: 1 }), attack(3, 3)), { 1: 1, 2: 1 }, "the move that takes its place comes after it");
  assert.deepEqual(pick(attack(1, 2, 1), attack(2, 9, 1, { id: 1 }), attack(3, 6)), { 3: 2 }, "not worth a weak first move");
  assert.deepEqual(pick(attack(1, 5, 3), attack(2, 1, 1, { id: 1 }), attack(3, 3)), { 1: 1, 3: 1 }, "a move that makes way is used once");
  assert.deepEqual(pick(), {});
});
test("a move's uses: its MP plus what the pair certainly gets back around its own sync move", { skip }, async () => {
  const uses = async (id: string, moveLevel: number, cells: number[] = []) => {
    const pair = await kit!.loadPair(kit!.crosswalk([id]).byGvgId.get(id)!);
    const build = { ...maxedBuild(pair as never), moveLevel, superawakeningLevel: 0, selectedGridCellIds: cells };
    return Object.fromEntries(battleAttacks(kit as never, pair, "move").map((a: any) => [a.move.name, usesOf(kit as never, build, a)]));
  };
  // A free grid cell from 4/5 restores the buddy move with the first sync move.
  assert.deepEqual([(await uses("002|0095|2", 3))["Almighty Stone Edge"], (await uses("002|0095|2", 4))["Almighty Stone Edge"]], [1, 2]);
  assert.equal((await uses("002|0095|2", 3))["Almighty Rock Slide"], Infinity);
  assert.equal((await uses("109|0612", 1))["Dark Black Outrage"], 2, "restored after the team's sync moves");
  assert.equal((await uses("066|0244", 1))["Entrapping Blaze Flare Blitz"], 2, "restored as one of several effects");
  assert.equal((await uses("084|0025|2", 5))["Glorious Thunder"], 1);
  // The way to the cell "I Better Go!: 1st Move: Restore MP 1", which gives Glorious Thunder nothing.
  assert.equal((await uses("084|0025|2", 5, [4, 6, 35, 38, 41, 45, 44, 47, 52, 55, 54, 60].map((cell) => 1036500000 + cell)))["Glorious Thunder"], 1);
});
test("a one-use move counts once in the ranking and the next best move fills in: Arc Suit Brock at 3/5", { skip }, async () => {
  const ids = ["002|0095|2", "198|0272", "093|0205"], input = teamAgainst(ids, "Rock");
  input.slots[0] = { ...input.slots[0]!, roster: atLevel(null, ids[0]!, 3) as ImportedPair };
  const attacks = (await runIdealCheck(input, kit!)).pairs.find((p) => p.pairId === ids[0])!.attacks;
  const each = (name: string) => average(attacks.find((a) => a.attack.name === name)!.later!), sync = attacks.find((a) => a.attack.kind === "sync")!;
  const score = await runTeamScore(input, kit!);
  assert.deepEqual(score.dealers, [0]);
  assert.ok(each("Almighty Stone Edge") > each("Almighty Rock Slide"));
  assert.ok(Math.abs(score.center - average(sync.first!) - each("Almighty Stone Edge") - each("Almighty Rock Slide")) < 1);
});
