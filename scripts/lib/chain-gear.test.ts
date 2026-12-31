// The gear % a chain of attacks needs (src/lib/chain-gear.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { damageOfAttack, fallsCounted, outcomeOf, relink, startAfter, type ChainAttack } from "../../src/lib/attack-chain";
import { prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import { chainGear, gearAttacks, gearInUse, gearLines, MOST_GEAR, splitText, stageWith, type GearSplit } from "../../src/lib/chain-gear";
import { newBuild } from "../../src/lib/battle-builds";
import { canPlay, playedBy } from "../../src/lib/chain-player";
import { healthAtEnd } from "../../src/lib/enemy-health";
import { atLevel } from "../../src/lib/rotation-compare";
import { findSteps } from "../../src/lib/rotation-finder";
import { replayRotation, rewindSession, rotationSteps } from "../../src/lib/rotation-replay";
import type { ImportedMember, ImportedPair, PairCatalog } from "../../src/types";
import { gearSetProblems, gymGearSet } from "../../shared/gear-sets.mjs";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
// Sabi & Rhyperior attacks (physical Ground), with Rika & Great Tusk and Red (1996).
const IDS = ["247|0464", "201|0984", "084|0025|2"], GROUND = 9;
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null });
const fieldWith = (center: number, side: number) => ({ center: unit("center", center), side: unit("sides", side), battle: { rule: null, units: [unit("center", center), unit("sides", side)] },
  ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }] as const });

// Enough tries for Sabi, who the Ground gear is for, to use a sync move: on Red (1996)'s sync it adds nothing.
const play = (s: BattleSession, maxActions = 9) => replayRotation(kit!.engine, s, findSteps(kit!, { session: s, maxActions }, { beamWidth: 3, tries: 60 })).session;
const attack = (session: BattleSession): ChainAttack => ({ session, plan: rotationSteps(session), tickets: 1, teamId: null, enemySetup: {}, details: null, rows: null });
/** A 1-1 with the gym's 30% moves. */
async function chainOn(center: number, side: number) {
  const field = fieldWith(center, side) as never as Parameters<typeof startAfter>[3];
  const team = await prepareTeam(IDS.map((pairId) => ({ pairId, label: pairId, roster: atLevel(null, pairId, 5) as ImportedPair, build: null })), { choice: { kind: "set", set: gymGearSet(GROUND)!, via: "gym" }, attackTypeId: GROUND }, kit!);
  const one = play(startPreparedSimulation(team, { ...field, opponentCount: 3, setup: {}, tickets: 1 }).session);
  const two = play(startAfter(kit!, one.builds, IDS, field, { tickets: 1, setup: {} }, one).session);
  return { field, attacks: [attack(one), attack(two)] };
}
const big = skip ? null : await chainOn(400_000_000, 200_000_000);
const queryFor = async ({ field, attacks }: NonNullable<typeof big>, delaySync = false) => ({ field, delaySync, attacks: (await gearAttacks(kit!, attacks, GROUND, () => null, () => GROUND))! });
const dealt = (left: { mean: number }[]) => 800_000_000 - left.reduce((s, e) => s + e.mean, 0);

test("the gym's 30% gives exactly what the chain counts with, and more gear more damage", { skip }, async () => {
  const query = await queryFor(big!), left = (s: GearSplit) => stageWith(kit!, query, s).left.map((e) => Math.round(e.mean));
  assert.deepEqual(gearInUse(big!.attacks), { move: 30, sync: 0 });
  assert.deepEqual(left({ move: 30, sync: 0 }), healthAtEnd(big!.attacks[1]!.session).map((e) => Math.round(e.left!.mean)));
  const damage = [0, 10, 30, 36, 45].map((move) => dealt(stageWith(kit!, query, { move, sync: 0 }).left));
  assert.ok(damage.every((d, i) => !i || d > damage[i - 1]!), damage.join());
  assert.ok(dealt(stageWith(kit!, query, { move: 0, sync: 30 }).left) > damage[0]!);
  // The first attack counts with the asked gear too, not with what it was planned with.
  const first = { ...query, attacks: query.attacks.slice(0, 1) }, alone = (move: number) => dealt(stageWith(kit!, first, { move, sync: 0 }).left);
  assert.ok(alone(30) > alone(0));
});

test("the least gear that clears the stage is enough, and one less isn't", { skip }, async () => {
  const bigQuery = await queryFor(big!);
  /** The same moves on a smaller stage. */
  const stage = (center: number) => {
    const enemies = <S extends BattleSession>(s: S): S => { const size = (list: S["enemies"]) => list.map((e, i) => ({ ...e, maxHp: i ? 1_000 : center })); return { ...s, enemies: size(s.enemies), initialEnemies: size(s.initialEnemies) }; };
    return { ...bigQuery, attacks: bigQuery.attacks.map((a, i) => (i ? a : { ...a, session: enemies(a.session) })), field: fieldWith(center, 1_000) as never };
  };
  // A center that falls somewhere between no gear % and all of it. The sides fall early here too: then only the center moves, and its Break ends sooner.
  const hurt = (move: number) => 400e6 - stageWith(kit!, stage(400e6), { move, sync: 0 }).left[0]!.mean;
  const query = stage(Math.round((hurt(0) + hurt(MOST_GEAR)) / 2));
  const started = performance.now(), { sure, half, most } = chainGear(kit!, query);
  console.log(`${Math.round(performance.now() - started)} ms`, JSON.stringify({ sure, half, most }));
  assert.equal(most, null);
  assert.ok(sure.move! > 0 && sure.move! <= MOST_GEAR && half.move! <= sure.move!);
  assert.ok(stageWith(kit!, query, { move: sure.move!, sync: 0 }).chance >= 0.99);
  assert.ok(stageWith(kit!, query, { move: sure.move! - 1, sync: 0 }).chance < 0.99);
  if (sure.both) assert.ok(sure.both.move + sure.both.sync < Math.min(sure.move!, sure.sync ?? Infinity) && stageWith(kit!, query, sure.both).chance >= 0.99);
});

test("a stage that no gear clears says what is left at best", { skip }, async () => {
  const started = performance.now(), { sure, half, most } = chainGear(kit!, await queryFor(big!));
  console.log(`${Math.round(performance.now() - started)} ms`, JSON.stringify(most));
  assert.deepEqual([sure, half], [{ move: null, sync: null, both: null }, { move: null, sync: null, both: null }]);
  assert.equal(most!.move + most!.sync, MOST_GEAR);
  assert.deepEqual([most!.chance, most!.left.length], [0, 3]);
});

test("the most gear is a real set: three 5% effects on every piece", { skip }, async () => {
  const catalog = (await kit!.gearCatalog())!, best = Math.max(...Object.values(catalog.skillGear.effects).filter((e) => e.family !== "damageReduction").map((e) => e.percent));
  assert.equal(best * 9, MOST_GEAR);
  const paralyzed = Object.values(catalog.skillGear.effects).find((e) => e.name === "Opp Paralyzed: Moves ↑ 5%")!;
  const set = gymGearSet(GROUND)!;
  const slots = Object.fromEntries(Object.entries(set.slots).map(([slot, piece]) => [slot, { ...piece, effectIds: Array(3).fill(paralyzed.passiveSkillId) }])) as typeof set.slots;
  assert.deepEqual(gearSetProblems({ ...set, slots }), []);
  assert.deepEqual(kit!.engine.teamGearSetProblems(catalog, slots), []);
  const { damageEffects } = kit!.engine.resolvePairGear(catalog, slots, big!.attacks[0]!.session.builds[0]!.pair as never, { attackTypeId: GROUND });
  assert.equal(damageEffects.reduce((sum, e) => sum + e.percent, 0), MOST_GEAR);
});

test("a split in words", () => {
  assert.deepEqual([{ move: 27, sync: 0 }, { move: 0, sync: 9 }, { move: 12, sync: 9 }, { move: 0, sync: 0 }].map(splitText), ["27% moves", "9% sync moves", "12% moves and 9% sync moves", "no gear %"]);
});

test("a player's own levels, builds and gear go through the whole chain", { skip }, async () => {
  const player = (level: number, ids = IDS): ImportedMember => ({ id: `p${level}`, displayName: "P", unmatchedKeys: [], premiumCounts: {}, pairs: ids.map((id) => atLevel(null, id, level) as ImportedPair) }) as never;
  const { field, attacks } = big!, catalog = { byId: new Map(IDS.map((id) => [id, { type: "Ground", label: id, trainerAlt: "", trainerName: id }])) } as unknown as PairCatalog;
  const access = { builds: [], gearSets: [], teamGear: [] } as never;
  const by = (member: ImportedMember, own = access) => playedBy(member, attacks, { kit: kit!, field, leaderType: "Ground", teams: [], access: own, catalog });
  const damage = (list: readonly ChainAttack[]) => list.map((a) => Math.round(damageOfAttack(a.session)));
  // Everybody at 5/5 with the gym's gear is what the chain was made with.
  const full = await by(player(5)), low = await by(player(2));
  assert.deepEqual(damage(full.attacks), damage(attacks));
  assert.ok(damage(low.attacks).every((d, i) => d < damage(attacks)[i]!), `${damage(low.attacks)} vs ${damage(attacks)}`);
  // The second attack goes on from what this player's first one left, not from the plan's.
  const left = healthAtEnd(low.attacks[1]!.session).reduce((s, e) => s + e.left!.mean, 0);
  assert.ok(Math.abs(800_000_000 - left - damageOfAttack(low.attacks[0]!.session) - damageOfAttack(low.attacks[1]!.session)) < 1);
  // The rotation's grid counts also over a build of their own and the gym's.
  const bare = [null, "p2"].flatMap((memberSlug) => IDS.map((pairId) => ({ ...newBuild(pairId, memberSlug, "Bare"), id: `${memberSlug}${pairId}`, isDefault: true, level: 200, potential: 20 })));
  assert.deepEqual(damage((await by(player(2), { builds: bare, gearSets: [], teamGear: [] } as never)).attacks), damage(low.attacks));
  // The gear they have now gives their own result, also when a sync move isn't ready where the plan has it.
  const isSync = (step: ChainAttack["plan"][number]) => step.kind === "action" && attacks[0]!.session.actions.find((a) => a.id === step.actionId)?.kind === "sync";
  assert.ok(attacks[0]!.plan.some(isSync));
  const early = attacks.map((a, i) => ({ ...a, plan: i ? a.plan : [...a.plan].sort((x, y) => Number(isSync(y)) - Number(isSync(x))) }));
  const late = await playedBy(player(2), early, { kit: kit!, field, leaderType: "Ground", teams: [], access, catalog });
  const again = stageWith(kit!, await queryFor({ field, attacks: late.attacks }, true), { move: 30, sync: 0 });
  assert.deepEqual(again.left.map((e) => Math.round(e.mean)), healthAtEnd(late.attacks[1]!.session).map((e) => Math.round(e.left!.mean)));
  // Their own gear counts: a default set for sync moves.
  const sync = { ...gymGearSet(GROUND, "sync")!, id: "mine", memberSlug: "p5", isDefault: true };
  assert.deepEqual(gearInUse((await by(player(5), { builds: [], gearSets: [sync], teamGear: [] } as never)).attacks), { move: 0, sync: 30 });
  assert.deepEqual([canPlay(attacks, player(5)), canPlay(attacks, player(5, IDS.slice(1)))], [true, false]);
});

test("the answer in sentences", () => {
  const none = { move: null, sync: null, both: null };
  const FIVES = "More than 36% takes 5% effects, which only work on a condition such as a paralyzed or trapped enemy or full HP. This counts as if it is met.";
  assert.deepEqual(gearLines({ sure: { move: 25, sync: null, both: { move: 12, sync: 9 } }, half: { move: 14, sync: 33, both: null }, most: null }),
    ["To surely clear it: 25% moves, or 12% moves and 9% sync moves.", "For an even chance: 14% moves, or 33% sync moves.", "Sync moves gear alone can't surely do it.", "More than 30% takes pieces that rolled the same effect twice."]);
  assert.deepEqual(gearLines({ sure: none, half: none, most: { move: 45, sync: 0, chance: 0, left: [{ label: "Center", mean: 4_400_000 }] } }), ["No gear is enough: even 45% moves, the most there is, leaves Center 4.4M.", FIVES]);
  assert.deepEqual(gearLines({ sure: none, half: { move: 30, sync: null, both: null }, most: { move: 45, sync: 0, chance: 0.89, left: [] } }), ["For an even chance: 30% moves.", "No gear surely clears it: even 45% moves, the most there is, clears it in 89% of cases.", FIVES]);
  assert.deepEqual(gearLines({ sure: { move: 0, sync: 0, both: null }, half: { move: 0, sync: 0, both: null }, most: null }), ["The stage falls without any gear %."]);
});

test("more gear never makes a clear less likely, also where a side may fall early", { skip }, async () => {
  const query = await queryFor(big!), damage = stageWith(kit!, query, { move: 20, sync: 0 }).left.map((e, i) => (i ? 200e6 : 400e6) - e.mean);
  let between = 0;
  for (const part of [0.9, 1, 1.1]) {
    const hp = damage.map((d) => Math.round(d * part)), sized = <S extends BattleSession>(s: S): S => { const size = (list: S["enemies"]) => list.map((e, i) => ({ ...e, maxHp: hp[i]! })); return { ...s, enemies: size(s.enemies), initialEnemies: size(s.initialEnemies) }; };
    const small = { ...query, field: fieldWith(hp[0]!, hp[1]!) as never, attacks: query.attacks.map((a, i) => (i ? a : { ...a, session: sized(a.session) })) };
    const chances = Array.from({ length: 16 }, (_, i) => stageWith(kit!, small, { move: i * 3, sync: 0 }).chance);
    between += chances.filter((c) => c > 0.01 && c < 0.99).length;
    assert.ok(chances.every((c, i) => !i || c >= chances[i - 1]! - 0.02), `${part}: ${chances.map((c) => c.toFixed(2)).join(" ")}`);
  }
  assert.ok(between > 0);
});

test("the rotation window says the same as Gear needed, also where a side may fall early", { skip }, async () => {
  const query = await queryFor(big!), damage = stageWith(kit!, query, { move: 20, sync: 0 }).left.map((e, i) => (i ? 200e6 : 400e6) - e.mean);
  let better = 0;
  for (const part of [0.95, 1, 1.03, 1.06, 1.09, 1.12]) for (const n of [1, 2]) {
    const hp = damage.map((d) => Math.round((d * part) / (3 - n))), sized = <S extends BattleSession>(s: S): S => { const size = (list: S["enemies"]) => list.map((e, i) => ({ ...e, maxHp: hp[i]! })); return { ...s, enemies: size(s.enemies), initialEnemies: size(s.initialEnemies) }; };
    const field = fieldWith(hp[0]!, hp[1]!) as never, [first, second] = big!.attacks, own = { ...first!, session: replayRotation(kit!.engine, sized(rewindSession(first!.session)), first!.plan, { delaySync: true }).session };
    const attacks = n === 1 ? [own] : relink(kit!, [own, second!], 0, field).attacks, { outcome, luck } = outcomeOf(kit!, attacks, field);
    const gear = stageWith(kit!, await queryFor({ field, attacks }, true), { move: 30, sync: 0 }), usual = outcomeOf(kit!, attacks, null).outcome;
    assert.ok(Math.abs(outcome.chance - gear.chance) < 1e-9, `${part}, ${n}: ${outcome.chance} and ${gear.chance}`);
    assert.ok(outcome.chance >= usual.chance);
    // An enemy that may fall early is no lucky effect.
    assert.ok(luck.every((l) => !/faints|survives/.test(l)));
    if (attacks.some((a) => fallsCounted(a.session) < 1) && outcome.chance > usual.chance + 0.05) better++;
  }
  assert.ok(better > 0, "no case where the first line says too little");
});
