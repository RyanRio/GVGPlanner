// Attempts of the battle plan as a chain (src/lib/play-chain.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { changedAttempt, readPlay, rotationOptions, withRotation, type AttemptPlay } from "../../src/lib/attempt-play";
import { damageOfAttack, fieldIn } from "../../src/lib/attack-chain";
import { prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import type { BattleAttempt } from "../../src/lib/battle-plan";
import { gearAttacks, stageWith } from "../../src/lib/chain-gear";
import { endsText, leaveOn, mergeEnds, readEnds, untouched, type ChainEnds } from "../../src/lib/chain-ends";
import { healthAtEnd, startHealth, takeDamage } from "../../src/lib/enemy-health";
import { playChain, readyChain, type ChainSources } from "../../src/lib/play-chain";
import { atLevel } from "../../src/lib/rotation-compare";
import { findSteps } from "../../src/lib/rotation-finder";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe, recipeOf, replayRotation, type RotationRecipe } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, ImportedMember, ImportedPair, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
const IDS = ["247|0464", "201|0984", "084|0025|2"];
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null });
const TICKETS = [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }] as const;
/** C1 is far too much, C2 falls to two attacks and not to one, C3 falls at once. */
const exportedWith = (hp: [number, number][]) => ({ tickets: [...TICKETS], battles: hp.map(([c, s], i) => ({ circuit: i + 1, slot: 1, rule: null, units: [unit("center", c), unit("sides", s)] })) }) as unknown as ChainSources["exported"];
const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Ground" }] } as unknown as GymChallenge;
const catalog = { byId: new Map(IDS.map((id) => [id, { pairId: id, label: id, type: "Ground", trainerName: id, trainerAlt: "" }])) } as unknown as PairCatalog;
const access = { builds: [], gearSets: [], teamGear: [], memberIds: new Map(), mySlug: null, gearError: "" } as unknown as ChainSources["access"];
const HUGE: [number, number] = [400_000_000, 200_000_000];

async function start(setup = {}): Promise<BattleSession> {
  const team = await prepareTeam(IDS.map((pairId) => ({ pairId, label: pairId, roster: atLevel(null, pairId, 5) as ImportedPair, build: null })), undefined, kit!);
  return startPreparedSimulation(team, { ...fieldIn(exportedWith([HUGE]), 1, 1)!, opponentCount: 3, setup, tickets: 1 }).session;
}
const opening = skip ? null : await start(), order = opening && findSteps(kit!, { session: opening, maxActions: 9 }, { beamWidth: 3, tries: 20 });
const recipe: RotationRecipe | null = opening && recipeOf(replayRotation(kit!.engine, opening, order!).session, { defenseRank: -6 }, { line: null });
const saved = (id: string, createdAt: string, own: Partial<RotationRecipe> = {}, tickets: 1 | 2 | 3 = 1) => ({ id, challengeId: "c", leaderSlot: 1, circuit: 1, teamId: null, memberId: null, pairIds: IDS, tickets, name: id, perEnemy: [], totalMax: 0,
  battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt, recipe: readRecipe(JSON.parse(JSON.stringify({ ...recipe, ...own }))) }) as SavedSimulation;
const sources = (hp: [number, number][], sims = [saved("one", "2026-12-01")], members: ImportedMember[] = []): ChainSources => ({ exported: exportedWith(hp), challenge, options: rotationOptions(rotationsForLeader(challenge, 1, [], sims)), templates: [], access, catalog, members });
let n = 0;
const attempt = (play?: AttemptPlay, extra: Partial<BattleAttempt> = {}): BattleAttempt => ({ id: `a${++n}`, memberId: "", purpose: "attack", tickets: 1, day: null, team: [], notes: "", ...(play ? { play } : {}), ...extra });
const ONE: AttemptPlay = { rotation: "saved:one" };
const run = async (attempts: BattleAttempt[], from: ChainSources, circuit = 1, how = {}) => playChain(kit!, structuredClone(await readyChain(attempts, from, { slot: 1, circuit, players: false, ...how })));
const left = (h: { left: { mean: number } | null }[]) => h.map((e) => Math.round(e.left!.mean));

test("the same rotation three times: each goes on from what the one before left, and it stops when the stage falls", { skip }, async () => {
  const once = await run([attempt(ONE)], sources([HUGE]));
  assert.ok(once.steps[0]!.damage! > 0 && once.outcome.kind === "stands");
  const twice = await run([attempt(ONE), attempt(ONE)], sources([HUGE]));
  assert.deepEqual(left(startHealth(twice.attacks[1]!.session)), left(twice.steps[0]!.health));
  assert.equal(Math.round(twice.steps[0]!.damage!), Math.round(once.steps[0]!.damage!));
  // On enemies that just survive the first attack.
  const [c, s] = once.health.map((e) => e.maxHp! - e.left!.mean);
  const falls = await run([attempt(ONE), attempt(ONE), attempt(ONE)], sources([[Math.round(c! * 1.4), Math.max(1000, Math.round(s! * 1.2))]]));
  assert.deepEqual([falls.steps[0]!.over, falls.steps[2]!.over, falls.steps[2]!.damage, falls.outcome.kind], [false, true, null, "falls"]);
  assert.equal(falls.attacks.length, 2);
});

test("a rotation made for prepared enemies only gets what the attempts before really leave", { skip }, async () => {
  // The recipe asks for Def −6. Alone in a chain nobody lowered it.
  const fresh = await run([attempt(ONE)], sources([HUGE])), prepared = await run([attempt({ ends: { defenseRank: -6 } }), attempt(ONE)], sources([HUGE]));
  assert.ok(prepared.steps[1]!.damage! > fresh.steps[0]!.damage! * 1.2);
  // Described as an attempt, the enemies are as the engine has them when it starts prepared.
  const setup = { defenseRank: -6, specialDefenseRank: -4, rebuffRanks: 3, conditions: ["Paralyzed"] };
  const described = await run([attempt({ ends: setup }), attempt(ONE)], sources([HUGE]));
  // The same moves, builds and gear on enemies the engine itself starts prepared.
  const { attacks: [a] } = described, { session: native } = startPreparedSimulation({ kit: kit!, builds: a!.session.builds, labels: IDS, assumptions: [], gridProblems: [] } as never, { ...fieldIn(exportedWith([HUGE]), 1, 1)!, opponentCount: 3, setup, tickets: 1 });
  assert.equal(Math.round(described.steps[1]!.damage!), Math.round(damageOfAttack(replayRotation(kit!.engine, native, a!.plan).session)));
});

test("what an attempt is said to leave comes on top of what was there, damage included", { skip }, async () => {
  const ends: ChainEnds = { specialDefenseRank: -6, rebuffRanks: 2, damage: { center: 25_000_000, side: 1_000_000 } };
  const one = await run([attempt(ONE)], sources([HUGE])), both = await run([attempt(ONE), attempt({ ends }), attempt(ONE)], sources([HUGE]));
  const gone = left(one.health).map((v, i) => v - left(both.steps[1]!.health)[i]!);
  assert.ok([25e6, 1e6, 1e6].every((d, i) => Math.abs(gone[i]! - d) < 2), gone.join());
  const [center] = both.attacks[1]!.session.initialEnemies;
  assert.ok(center!.specialDefenseRank === -6 && center!.typeRebuffRanks[9]! <= -2);
  assert.ok(both.attacks[0]!.session.enemies[0]!.defenseRank === both.before[both.steps[1]!.id]!.enemies[0]!.defenseRank);
  // The gear search plays the same chain.
  const attacks = await gearAttacks(kit!, both.attacks, 4, () => ({ types: ["Ground"], slots: IDS.map((pairId) => ({ pairId })) }), () => 4);
  assert.ok(attacks);
  const field = fieldIn(exportedWith([HUGE]), 1, 1)!, all30 = stageWith(kit!, { field, delaySync: true, ends: both.ends, attacks }, { move: 30, sync: 0 }).left, less = stageWith(kit!, { field, delaySync: true, ends: both.ends, attacks: attacks.map((a) => ({ ...a, ends: null })) }, { move: 30, sync: 0 }).left;
  assert.ok(less[0]!.mean - all30[0]!.mean > 25_000_000);
  // Said to do everything: the stage falls, and what comes after isn't needed.
  const all = await run([attempt({ ends: { damage: { center: 4e8, side: 2e8 } } }), attempt(ONE)], sources([HUGE]));
  assert.deepEqual([all.outcome.kind, all.steps[1]!.over], ["falls", true]);
});

test("an attempt nobody described or whose rotation is gone counts as nothing, and says so", { skip }, async () => {
  const played = await run([attempt(), attempt({ rotation: "saved:gone" }), attempt(ONE)], sources([HUGE])), once = await run([attempt(ONE)], sources([HUGE]));
  assert.deepEqual(played.steps.map((s) => s.open), [true, true, false]);
  assert.match(played.steps[1]!.notes[0]!, /deleted/);
  assert.equal(Math.round(played.steps[2]!.damage!), Math.round(once.steps[0]!.damage!));
});

test("a better version counts everywhere, moves of its own only here, and the picked version can still be played", { skip }, async () => {
  const short = saved("two", "2026-12-02", { line: "saved:one", steps: recipe!.steps.slice(0, 3) }), from = sources([HUGE], [saved("one", "2026-12-01"), short]);
  const picked = attempt({ rotation: "saved:one", version: "one" });
  const [now, then] = [await run([picked], from), await run([picked], from, 1, { asPicked: true })];
  assert.ok(now.steps[0]!.damage! < then.steps[0]!.damage!);
  const own = { ...recipe!, tickets: 1 as const, teamId: null }, changed = await run([attempt({ rotation: "saved:one", own })], from);
  assert.equal(Math.round(changed.steps[0]!.damage!), Math.round(then.steps[0]!.damage!));
});

test("a planned player plays with their own levels, and one without the pairs is said so", { skip }, async () => {
  const member = (id: string, ids: string[]) => ({ id, displayName: id, pairs: ids.map((pairId) => ({ ...atLevel(null, pairId, 1), label: pairId })) }) as unknown as ImportedMember;
  const from = sources([HUGE], undefined, [member("low", IDS), member("none", IDS.slice(0, 1))]);
  const [full, low, none] = [await run([attempt(ONE)], from, 1, { players: true }), await run([attempt(ONE, { memberId: "low" })], from, 1, { players: true }), await run([attempt(ONE, { memberId: "none" })], from, 1, { players: true })];
  assert.ok(low.steps[0]!.damage! < full.steps[0]!.damage!);
  assert.equal(none.steps[0]!.damage, full.steps[0]!.damage);
  assert.match(none.steps[0]!.notes.join(), /none doesn't have/);
});

test("an attack saved with several can be used alone", { skip }, async () => {
  const chain = saved("both", "2026-12-01", { next: [{ ...recipe!, enemySetup: {}, tickets: 2, teamId: null }] }), from = sources([HUGE], [chain]);
  assert.deepEqual(from.options.map((o) => [o.key, o.tickets]), [["saved:both", 1], ["saved:both#2", 2]]);
  const played = await run([withRotation(attempt(), from.options[1]!)], from);
  assert.ok(played.steps[0]!.damage! > 0);
  assert.deepEqual(played.steps[0]!.notes, []);
});

test("what is stored is read back, and rubbish isn't", () => {
  assert.deepEqual(readEnds({ defenseRank: -9, specialDefenseRank: -6, rebuffRanks: 2, conditions: ["Burned", "Asleep", "Confused", "?"], damage: { center: 5e6, side: "x" } }),
    { defenseRank: 0, specialDefenseRank: -6, rebuffRanks: 2, conditions: ["Burned", "Confused"], damage: { center: 5e6, side: 0 } });
  assert.equal(readPlay({ rotation: 3 }), undefined);
  assert.deepEqual(readPlay({ rotation: "saved:x", version: "x", own: { steps: "?" } }), { rotation: "saved:x", version: "x" });
  assert.equal(endsText({ defenseRank: -6, rebuffRanks: 3, conditions: ["Confused"], damage: { center: 2e6, side: 0 } }, "Fairy"), "Def −6, Fairy rebuff −3, confused, 2.0M damage to the center");
  assert.deepEqual(mergeEnds({ defenseRank: -2, damage: { center: 1, side: 1 } }, { defenseRank: -6, rebuffRanks: 1, damage: { center: 1, side: 0 } }), { defenseRank: -6, specialDefenseRank: 0, rebuffRanks: 1, damage: { center: 2, side: 1 } });
});

test("another team drops the moves, the same one keeps them", () => {
  const options = [{ key: "saved:one", name: "", tickets: 1 as const, pairIds: IDS, run: {} as never }], own = attempt(ONE, { team: IDS });
  assert.ok(changedAttempt(own, { team: [...IDS].reverse() }, options).play && changedAttempt(own, { tickets: 2 }, options).play);
  assert.equal("play" in changedAttempt(own, { team: ["x"] }, options), false);
  assert.ok(changedAttempt(attempt({ ends: { defenseRank: -6 } }), { team: ["x"] }, options).play);
});

test("stated damage beyond one hit's cap is taken off whole", { skip }, () => {
  const field = fieldIn(exportedWith([HUGE]), 1, 1)!, health = takeDamage(startHealth(untouched(field)), [35_000_000, 0, 0]);
  assert.ok(Math.abs(health[0]!.left!.mean - 365_000_000) < 2);
  assert.ok(healthAtEnd(leaveOn(untouched(field), { damage: { center: 4e8, side: 0 } }))[0]!.down);
});
