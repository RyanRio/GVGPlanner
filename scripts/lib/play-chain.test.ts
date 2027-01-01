// Attempts of the battle plan as a chain (src/lib/play-chain.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { changedAttempt, readPlay, rotationOptions, withRotation, type AttemptPlay } from "../../src/lib/attempt-play";
import { damageOfAttack, fieldIn } from "../../src/lib/attack-chain";
import { prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import type { BattleAttempt, BattleReport } from "../../src/lib/battle-plan";
import { knownDamage, reportedRuns, type ChainReality } from "../../src/lib/chain-reality";
import type { ClearRun } from "../../src/lib/clear-check";
import { gearAttacks, stageWith } from "../../src/lib/chain-gear";
import { endsOf, endsText, leaveOn, mergeEnds, readEnds, untouched, type ChainEnds } from "../../src/lib/chain-ends";
import { healthAtEnd, startHealth, takeDamage } from "../../src/lib/enemy-health";
import { playChain, readyChain, type ChainSources } from "../../src/lib/play-chain";
import { setupBefore } from "../../src/lib/save-attack";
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
  // All that is on them at the end, also where only the result is asked for (attack paths).
  const brief = await run([attempt(ONE), attempt({ ends }), attempt(ONE)], sources([HUGE]), 1, { brief: true }), none = await run([attempt()], sources([HUGE]));
  assert.deepEqual(brief.leaves, both.leaves);
  assert.ok(brief.leaves!.specialDefenseRank === -6 && brief.leaves!.rebuffRanks! >= 2 && Math.abs(brief.leaves!.hp!.center - brief.health[0]!.left!.mean) < 1);
  assert.equal(none.leaves, null);
  // The gear search plays the same chain.
  const attacks = await gearAttacks(kit!, both.attacks, 4, () => ({ types: ["Ground"], slots: IDS.map((pairId) => ({ pairId })) }), () => 4);
  assert.ok(attacks);
  const field = fieldIn(exportedWith([HUGE]), 1, 1)!, all30 = stageWith(kit!, { field, delaySync: true, ends: both.ends, attacks }, { move: 30, sync: 0 }).left, less = stageWith(kit!, { field, delaySync: true, ends: both.ends, attacks: attacks.map((a) => ({ ...a, ends: null })) }, { move: 30, sync: 0 }).left;
  assert.ok(less[0]!.mean - all30[0]!.mean > 25_000_000);
  // Said to do everything: the stage falls, and what comes after isn't needed.
  const all = await run([attempt({ ends: { damage: { center: 4e8, side: 2e8 } } }), attempt(ONE)], sources([HUGE]));
  assert.deepEqual([all.outcome.kind, all.steps[1]!.over], ["falls", true]);
});

test("a described Break counts, and a rotation whose Break has run out leaves none", { skip }, async () => {
  // This team puts a Physical Break on the enemies itself, so the described one is the other.
  const from = sources([HUGE]), plain = await run([attempt({ ends: {} }), attempt(ONE), attempt(ONE)], from), broken = await run([attempt({ ends: { breaks: ["special"] } }), attempt(ONE), attempt(ONE)], from);
  assert.ok(broken.steps[1]!.damage! > plain.steps[1]!.damage! && broken.steps[2]!.damage! > plain.steps[2]!.damage!);
  // The left side moves least, so its Break lasts longest.
  const has = (r: typeof broken, i: number) => Boolean(r.attacks[i]!.session.initialBattle.opponentBreaks?.["enemy-2"]?.special);
  assert.deepEqual([has(broken, 0), has(broken, 1)], [true, true]);
  // Saved with the rotation, so it comes back from the database.
  const over = sources([HUGE], [saved("one", "2026-12-01", { enemySetup: { breakOver: true } })]);
  const ended = await run([attempt({ ends: { breaks: ["special"] } }), attempt(ONE), attempt({ ends: { breaks: ["special"] } }), attempt(ONE)], over), gone = await run([attempt({ ends: { breaks: ["special"] } }), attempt(ONE), attempt(ONE)], over);
  assert.deepEqual([has(gone, 0), has(gone, 1), has(ended, 1)], [true, false, true]);
  assert.equal(Math.round(gone.steps[1]!.damage!), Math.round(broken.steps[1]!.damage!));
  assert.ok(gone.steps[2]!.damage! < broken.steps[2]!.damage!);
  // What an attack leaves is read on the center: its Break stays only where the player ends it by hand.
  const stays = await run([attempt({ ends: { breaks: ["special"] } }), attempt(ONE)], sources([HUGE], [saved("one", "2026-12-01", { enemySetup: { breakByHand: [0] } })]));
  assert.deepEqual([stays, broken, gone].map((r) => endsOf(r.attacks[0]!.session)!.breaks), [["special", "physical"], undefined, undefined]);
  assert.deepEqual(mergeEnds({ breaks: ["physical"] }, readEnds({ breaks: ["special", "other"] })!).breaks, ["special", "physical"]);
  assert.match(endsText({ breaks: ["special"] }, "Ground"), /Special Break/);
  // Prepared from the start is the same as described before it, also when a rotation of its own is saved for such enemies.
  assert.deepEqual(setupBefore(gone.before[gone.steps[2]!.id]!).breaks, undefined);
  const setup = setupBefore(broken.before[broken.steps[1]!.id]!), alone = await start(setup);
  assert.deepEqual([setup.breaks, alone.initialBattle.opponentBreaks!["enemy-2"]], [["special"], broken.attacks[0]!.session.initialBattle.opponentBreaks!["enemy-2"]]);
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

const report = (attemptId: string, hp: BattleReport["hp"], extra: Partial<BattleReport> = {}): BattleReport => ({ id: `r-${attemptId}`, revision: 1, attemptId, leaderSlot: 1, circuit: 1, memberId: "", purpose: "attack", tickets: 1, day: 1, team: [], status: "completed", cleared: false, hp, notes: "", ...extra });
const real = (attempts: BattleAttempt[], reports: BattleReport[], known: ChainReality["known"] = {}) => ({ reality: { known, reported: reportedRuns(attempts, reports) } });
const near = (a: number[], b: number[]) => assert.ok(a.every((v, i) => Math.abs(v - b[i]!) <= 2), `${a} / ${b}`);

test("only teams and tickets: they count with what the team did before, or with nothing", { skip }, async () => {
  const [a, b] = [attempt(), attempt()], known = knownDamage([{ id: a.id, damage: { center: 5e6, side: 2e6, source: "measured", samples: 2 }, calculated: null }, { id: b.id, damage: null, calculated: null }] as unknown as ClearRun[]);
  const played = await run([a, b, attempt(ONE)], sources([HUGE]), 1, { reality: { known, reported: [] } });
  near(left(played.steps[1]!.health), [395e6, 198e6, 198e6]);
  assert.deepEqual([played.steps[0]!.by, played.steps[1]!.open, played.steps[2]!.damage! > 0], ["By 2 recorded runs of this team", true, true]);
});

test("a reported attempt counts with its real HP and its planned effects, and the rest goes on from there", { skip }, async () => {
  const setup = attempt({ ends: { defenseRank: -6, damage: { center: 1e6, side: 1e6 } } }), hit = attempt(ONE), hp = { center: 350e6, left: 199e6, right: 150e6 };
  const played = await run([setup, hit], sources([HUGE]), 1, real([setup, hit], [report(setup.id, hp)])), planned = await run([setup, hit], sources([HUGE]));
  near(left(played.steps[0]!.health), [350e6, 199e6, 150e6]);
  assert.equal(Math.round(played.steps[1]!.damage!), Math.round(planned.steps[1]!.damage!));
  // A rotation that was played leaves what it leaves, with the HP that was reported.
  const again = attempt(ONE), after = await run([hit, again], sources([HUGE]), 1, real([hit, again], [report(hit.id, hp)])), calculated = await run([hit, again], sources([HUGE]));
  near(left(after.steps[0]!.health), [350e6, 199e6, 150e6]);
  assert.equal(Math.round(after.steps[1]!.damage!), Math.round(calculated.steps[1]!.damage!));
  assert.equal(after.attacks.length, 1);
  // Another team was reported: only the HP is known.
  const other = await run([setup, hit], sources([HUGE]), 1, real([{ ...setup, team: IDS }, hit], [report(setup.id, hp, { team: ["x"] })]));
  assert.ok(other.steps[0]!.blind && other.steps[1]!.damage! < played.steps[1]!.damage!);
});

test("an attack nobody planned, then a rotation that finishes it off", { skip }, async () => {
  const once = await run([attempt(ONE)], sources([HUGE])), did = once.health.map((e) => e.maxHp! - e.left!.mean), hit = attempt(ONE);
  const small = { center: Math.round(did[0]! * 0.8), left: Math.round(did[1]! * 0.7), right: Math.round(did[2]! * 0.7) }, big = { center: 3e8, left: 1.5e8, right: 1e8 };
  const [falls, stands] = [await run([hit], sources([HUGE]), 1, real([hit], [report("extra", small)])), await run([hit], sources([HUGE]), 1, real([hit], [report("extra", big)]))];
  assert.deepEqual([falls.steps[0]!.reported, falls.steps[0]!.blind, falls.outcome.kind, stands.outcome.kind], [true, true, "falls", "stands"]);
  // With what it left filled in, the rotation does more.
  const filled = { ...hit, play: { ...ONE, before: { defenseRank: -6 } } }, more = await run([filled], sources([HUGE]), 1, real([filled], [report("extra", big)]));
  assert.ok(more.steps[1]!.damage! > stands.steps[1]!.damage! * 1.2);
  // The same when changes are tried without the plan: what was played starts the copy.
  const copy = endsOf(leaveOn(more.real!, { defenseRank: -6 }))!, built = await run([attempt({ ends: copy }), attempt(ONE)], sources([HUGE]));
  assert.equal(copy.defenseRank, -6);
  assert.ok(Math.abs(built.steps[1]!.damage! - more.steps[1]!.damage!) < 2);
});

test("reports: a clear is a clear, whoever is reported alive is back, a run that only started isn't known", { skip }, async () => {
  const [a, b] = [attempt({ ends: { damage: { center: 4e8, side: 2e8 } } }), attempt(ONE)], none = { center: null, left: null, right: null };
  const cleared = await run([a, b], sources([HUGE]), 1, real([a, b], [report(a.id, none, { cleared: true })]));
  assert.deepEqual([cleared.outcome.kind, cleared.steps[1]!.over], ["falls", true]);
  const alive = await run([a, b], sources([HUGE]), 1, real([a, b], [report(a.id, { center: 5e7, left: 0, right: 1e7 })]));
  assert.deepEqual(alive.steps[0]!.health.map((e) => e.down), [false, true, false]);
  assert.ok(alive.steps[1]!.damage! > 0);
  assert.equal(reportedRuns([a, b], [report(a.id, none, { status: "in_progress" }), report(b.id, none, { status: "void" })]).length, 0);
  // A later attempt was played first, and one was skipped.
  const order = await run([a, b], sources([HUGE]), 1, real([a, b], [report(b.id, { center: 3e8, left: 1e8, right: 1e8 }), report(a.id, none, { status: "skipped" })]));
  near(left(order.health), [3e8, 1e8, 1e8]);
});

test("what planned attempts left stays through an attack nobody planned", { skip }, async () => {
  const hp = { center: 3.5e8, left: 1.8e8, right: 1.8e8 }, later = { center: 3e8, left: 1.5e8, right: 1.5e8 }, hit = attempt(ONE);
  const described = attempt({ ends: { defenseRank: -6, specialDefenseRank: -4, rebuffRanks: 3 } }), rotation = attempt(ONE);
  for (const setup of [described, rotation]) {
    // Also when it took more tickets than planned.
    const direct = await run([setup, hit], sources([HUGE]), 1, real([setup, hit], [report(setup.id, later, { tickets: 2 })]));
    const through = await run([setup, hit], sources([HUGE]), 1, real([setup, hit], [report(setup.id, hp), report("extra", later)]));
    const [a, b] = [direct, through].map((p) => p.real!.enemies.map((e) => [e.defenseRank, e.specialDefenseRank, e.typeRebuffRanks, e.conditions]));
    assert.deepEqual(a, b);
    assert.ok(through.steps[1]!.blind && Math.abs(through.steps[2]!.damage! - direct.steps[1]!.damage!) < 2);
    near(left(through.steps[1]!.health), [3e8, 1.5e8, 1.5e8]);
  }
  const alone = await run([hit], sources([HUGE]), 1, real([hit], [report("extra", later)])), after = await run([described, hit], sources([HUGE]), 1, real([described, hit], [report(described.id, hp), report("extra", later)]));
  assert.ok(after.steps[2]!.damage! > alone.steps[1]!.damage!);
  // Reported before a planned setup that is still to come: that one counts for whatever follows it.
  const first = await run([described, hit], sources([HUGE]), 1, real([described, hit], [report("extra", later)]));
  assert.ok(Math.abs(first.steps[2]!.damage! - after.steps[2]!.damage!) < 2);
});
