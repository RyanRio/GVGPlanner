// Attacks in a row on the same enemies (src/lib/attack-chain.ts), against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession } from "@battleplanner/engine";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { withBuilds } from "../../src/lib/attack-builds";
import { NO_DRAFT, type RotationDraft } from "../../src/lib/rotation-builds";
import { gearTypeId, gymGearSet } from "../../shared/gear-sets.mjs";
import { chainName, damageOfAttack, luckNote, luckOfAttack, outcomeText, relink, stageOutcome, startAfter, type ChainAttack } from "../../src/lib/attack-chain";
import { damageDealt, onlyLasting, prepareTeam, startPreparedSimulation } from "../../src/lib/battle-engine";
import { breakName, notAboutMoves } from "../../src/lib/battle-engine-bridge";
import { enemyTurnText, withEnemyMove } from "../../src/lib/enemy-moves";
import { healthAtEnd, startHealth, type EnemyHealth } from "../../src/lib/enemy-health";
import { atLevel } from "../../src/lib/rotation-compare";
import { findSteps } from "../../src/lib/rotation-finder";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { damageOf } from "../../src/lib/max-runs";
import { isChain, rotationsForLeader } from "../../src/lib/rotation-list";
import { rotationRecord } from "../../src/lib/rotation-record";
import { NO_PARAMETER, parameterChoices, ruleWith } from "../../src/lib/battle-parameters";
import { readRecipe, readRotationStart, Replays, replayRotation, rewindSession, rotationSteps, withGauge, type RotationStep } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, ImportedPair, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
// Sabi & Rhyperior attacks (physical Ground), with Rika & Great Tusk and Red (1996).
const IDS = ["247|0464", "201|0984", "084|0025|2"];
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null });
const TICKETS = [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }] as const;
const fieldWith = (center: number, side: number) => ({ center: unit("center", center), side: unit("sides", side), battle: { rule: null, units: [unit("center", center), unit("sides", side)] }, ticketTable: [...TICKETS] });
const BIG = fieldWith(400_000_000, 200_000_000);

async function first(field = BIG): Promise<BattleSession> {
  const team = await prepareTeam(IDS.map((pairId) => ({ pairId, label: pairId, roster: atLevel(null, pairId, 5) as ImportedPair, build: null })), undefined, kit!);
  return startPreparedSimulation(team, { ...field, opponentCount: 3, setup: {}, tickets: 1 }).session;
}
const quick = { beamWidth: 3, tries: 20 };
const play = (s: BattleSession, maxActions = 9) => replayRotation(kit!.engine, s, findSteps(kit!, { session: s, maxActions }, quick)).session;
const attack = (session: BattleSession, tickets: 1 | 2 | 3 = 1): ChainAttack => ({ session, plan: rotationSteps(session), tickets, teamId: null, enemySetup: {}, details: null, rows: null });
const next = (after: BattleSession, tickets: 1 | 2 | 3, field = BIG) => startAfter(kit!, after.builds, IDS, field, { tickets, setup: {} }, after).session;
const opening = skip ? null : play(await first());

test("the next attack starts from the HP, ranks, rebuffs and conditions left, with the team fresh", { skip }, () => {
  const { engine } = kit!;
  let one = opening!;
  // Whatever the team did, also a condition that lasts and one that doesn't.
  one = { ...one, enemies: one.enemies.map((e, i) => (i ? e : { ...e, defenseRank: -4, typeRebuffRanks: { 9: -2 }, conditions: ["Paralyzed", "Flinching"] })) };
  const two = next(one, 2), end = healthAtEnd(one);
  assert.deepEqual([two.initialEnemies[0]!.defenseRank <= -4, two.initialEnemies[0]!.typeRebuffRanks[9]! <= -2, two.initialEnemies[0]!.conditions], [true, true, ["Paralyzed"]]);
  assert.deepEqual(two.initialEnemies[1]!.conditions, one.enemies[1]!.conditions.filter((c) => c !== "Flinching"));
  assert.deepEqual(startHealth(two).map((e) => e.left), end.map((e) => e.left));
  assert.deepEqual([two.battle.syncBuffRanks, two.battle.syncCountdown, two.battle.moveGauge, two.history.length], [2, opening!.initialBattle.syncCountdown, 6, 0]);
  // Every step taken with the engine keeps what was left, and so does playing it again.
  const played = play(two), again = replayRotation(engine, rewindSession(played), rotationSteps(played)).session;
  assert.deepEqual(healthAtEnd(again), healthAtEnd(played));
  const total = (s: BattleSession) => healthAtEnd(s).reduce((sum, e) => sum + e.maxHp! - e.left!.mean, 0);
  assert.ok(Math.abs(total(played) - damageOfAttack(one) - damageOfAttack(played)) < 1);
  assert.ok(damageOfAttack(played) > 0);
});

test("prepared enemies take more than fresh ones from the same moves", { skip }, () => {
  const weakened = { ...opening!, enemies: opening!.enemies.map((e) => ({ ...e, defenseRank: -6, specialDefenseRank: -6, typeRebuffRanks: { 9: -3 } })) };
  const again = replayRotation(kit!.engine, next(weakened, 1), rotationSteps(opening!)).session;
  assert.ok(damageOfAttack(again) > damageOfAttack(opening!) * 1.3, `${damageOfAttack(again)} vs ${damageOfAttack(opening!)}`);
});

test("a Move Break ends after two moves of its enemy, counted on into the next attack", { skip }, () => {
  const { engine } = kit!, special = (n: number) => ({ special: { multiplier: 1.5, remainingMoves: n } });
  const withBreaks = (s: BattleSession, breaks: object) => ({ ...s, battle: { ...s.battle, opponentBreaks: breaks }, initialBattle: { ...s.initialBattle, opponentBreaks: breaks } }) as BattleSession;
  const left = (s: BattleSession) => s.enemies.map((e) => s.battle.opponentBreaks?.[e.id]?.special?.remainingMoves ?? 0);
  // Every pair uses its first free move; the enemies act before each round but the first.
  const round = (s: BattleSession) => s.builds.reduce((at, { pair }) => {
    for (const action of at.actions.filter((a) => a.actorPairId === pair.id && a.kind !== "sync")) {
      try { const r = withGauge(engine, at, action); return engine.commitAction(r.session, r.preview, { selected: engine.defaultSelection(r.preview) }); } catch { /* not now */ }
    }
    throw new Error("No move left.");
  }, s);
  const start = withBreaks(next(opening!, 1), { enemy: special(2), "enemy-2": special(2), "enemy-3": special(1) }), one = round(start), two = round(one), three = round(two), four = round(three);
  assert.equal(engine.ENEMY_PACE, 1);
  assert.deepEqual([one, two, three, four].map(left), [[2, 2, 1], [1, 2, 1], [1, 2, 0], [0, 2, 0]]);
  // Before the next attack nobody moves, and there the center is first again.
  const after = next(three, 1);
  assert.deepEqual([left(after), left(round(after)), left(round(round(after)))], [[1, 2, 0], [1, 2, 0], [0, 2, 0]]);
  // The site's own replay, with and without remembered steps, sees the same, and shows the Break the hit met.
  const plan = rotationSteps(four), slow = replayRotation(engine, rewindSession(four), plan).session, quickly = replayRotation(engine, rewindSession(four), plan, { replays: new Replays() }).session;
  assert.deepEqual([left(slow), left(quickly)], [left(four), left(four)]);
  assert.deepEqual(quickly.history.map((t) => t.before.opponentBreaks), four.history.map((t) => t.before.opponentBreaks));
  assert.deepEqual(quickly.history.map((t) => t.range), four.history.map((t) => t.range));
});

for (const kind of ["special", "physical"] as const) test(`one enemy's ${kind} Break can stay until a step ends it, in a replay and once saved`, { skip }, () => {
  const { engine } = kit!, name = breakName(kind), left = (s: BattleSession) => s.enemies.map((e) => s.battle.opponentBreaks?.[e.id]?.[kind]?.remainingMoves ?? 0);
  const breaks = Object.fromEntries(opening!.enemies.map((e) => [e.id, { [kind]: { multiplier: 1.5, remainingMoves: 1 } }]));
  const before = { ...opening!, battle: { ...opening!.battle, opponentBreaks: breaks } } as BattleSession;
  // Without the moves that would set the Break again.
  const again = new Set(opening!.history.filter((t) => Object.values(t.after.opponentBreaks ?? {}).some((b) => b[kind]?.remainingMoves === 2)).map((t) => t.action.id));
  const steps = rotationSteps(opening!).filter((s) => s.kind !== "action" || !again.has(s.actionId));
  const setup = { breakByHand: [0] }, on = (own: object) => startAfter(kit!, before.builds, IDS, BIG, { tickets: 2, setup: own }, before).session;
  const auto = replayRotation(engine, on({}), steps).session, held = replayRotation(engine, on(setup), steps).session;
  assert.deepEqual([left(auto)[0], left(held)[0]], [0, 1]);
  assert.deepEqual(left(auto).slice(1), left(held).slice(1), "the sides go on as calculated");
  // Ended in the middle: it does what the steps say, also once more from what is stored.
  const over: RotationStep = { kind: "condition", enemyId: "enemy", condition: name, label: "", actorId: steps[0]!.actorId, note: "", durationSeconds: 0, observed: null };
  const plan = [...steps.slice(0, 2), over, ...steps.slice(2)], { session: ended, steps: done } = replayRotation(engine, on(setup), plan);
  assert.equal(done[2]!.status, "done");
  assert.deepEqual([left(ended)[0], ended.history[done[2]!.turn!]!.before.opponentBreaks!.enemy![kind]?.remainingMoves], [0, 1]);
  const stored = rotationSteps(ended);
  assert.ok(stored.some((s) => s.kind === "condition" && s.condition === name));
  assert.deepEqual(left(replayRotation(engine, rewindSession(ended), stored).session), left(ended));
  assert.match(replayRotation(engine, on(setup), [over, over]).steps[1]!.notes[0]!, /over already/);
  assert.deepEqual(readRotationStart({ gvgplanner: { enemySetup: { breakByHand: [2, 0, 7, "1"] } } })!.enemySetup.breakByHand, [0, 2]);
});

test("Breaks follow what the enemies really did, in a replay and once saved", { skip }, () => {
  const { engine } = kit!, left = (s: BattleSession) => s.enemies.map((e) => s.battle.opponentBreaks?.[e.id]?.special?.remainingMoves ?? 0);
  const before = { ...opening!, battle: { ...opening!.battle, opponentBreaks: Object.fromEntries(opening!.enemies.map((e) => [e.id, { special: { multiplier: 1.5, remainingMoves: 9 } }])) } } as BattleSession;
  const steps = rotationSteps(opening!), play = (setup: object) => replayRotation(engine, startAfter(kit!, before.builds, IDS, BIG, { tickets: 2, setup }, before).session, steps).session;
  const turns = (s: BattleSession) => s.history.flatMap((t) => t.before.enemyClock?.since ?? []), auto = play({});
  assert.ok(turns(auto).length > 1 && turns(auto).every((t, i) => t.turn === i + 1 && !t.seen));
  assert.equal(enemyTurnText(auto, turns(auto)[0]!), "Center attacks");
  const told = play({ enemyMoves: { 1: "left-tm" } });
  assert.equal(enemyTurnText(told, turns(told)[0]!), "Left side uses a trainer move");
  const met = (s: BattleSession) => s.history.find((t) => t.before.enemyClock?.since)!.before.opponentBreaks!;
  assert.deepEqual([met(auto), met(told)].map((b) => ["enemy", "enemy-2", "enemy-3"].map((id) => b[id]!.special!.remainingMoves)), [[8, 9, 9], [9, 8, 9]]);
  assert.deepEqual(left(replayRotation(engine, rewindSession(told), rotationSteps(told)).session), left(told));
  const raw = { 1: "left-tm", 2: "none", 0: "center", x: "left", 3: "up" }, { enemyMoves } = readRotationStart({ gvgplanner: { enemySetup: { enemyMoves: raw } } })!.enemySetup;
  assert.deepEqual(enemyMoves, { 1: "left-tm", 2: "none" });
  assert.deepEqual(withEnemyMove(withEnemyMove(enemyMoves, 1, null), 3, "right"), { 2: "none", 3: "right" });
  // Kept in a chain's attack, but not for another team's moves.
  assert.deepEqual([onlyLasting({ enemyMoves, cheer: true }), notAboutMoves({ enemyMoves, cheer: true })], [{ enemyMoves, cheer: true }, { cheer: true }]);
});

test("a Move Break stays for the next attack, unless the attack says that it has run out", { skip }, () => {
  const special = { special: { multiplier: 1.5, remainingMoves: 2 } }, physical = { physical: { multiplier: 1.5, remainingMoves: 1 } };
  const broken = { ...opening!, battle: { ...opening!.battle, opponentBreaks: { enemy: { ...special, ...physical }, "enemy-2": { ...special, ...physical } } } };
  const two = next(broken, 2), over = next({ ...broken, breakOver: true } as BattleSession, 2), steps = rotationSteps(opening!);
  assert.deepEqual([two.battle.opponentBreaks, two.initialBattle.opponentBreaks], [broken.battle.opponentBreaks, broken.battle.opponentBreaks]);
  assert.deepEqual(over.initialBattle, next({ ...opening!, battle: { ...opening!.battle, opponentBreaks: {} } }, 2).initialBattle);
  // Playing it again keeps what was there at its start.
  const played = replayRotation(kit!.engine, two, steps).session, plain = replayRotation(kit!.engine, over, steps).session;
  assert.ok(damageOfAttack(played) > damageOfAttack(plain), `${damageOfAttack(played)} vs ${damageOfAttack(plain)}`);
  assert.equal(damageOfAttack(replayRotation(kit!.engine, rewindSession(played), steps).session), damageOfAttack(played));
  // Relinked, the switch of the middle attack only takes it from the one after: 1-2-2.
  const chain = (middle: object) => {
    const list = [attack(broken), { ...attack(played, 2), enemySetup: middle }, attack(played, 2)];
    return relink(kit!, list, 0, BIG).attacks.map((a) => a.session);
  };
  const [stays, ends] = [chain({}), chain({ breakOver: true })];
  assert.ok(ends[1]!.initialBattle.opponentBreaks?.enemy?.special && !Object.values(ends[2]!.initialBattle.opponentBreaks ?? {}).some((b) => b.special || b.physical));
  assert.ok(stays[2]!.initialBattle.opponentBreaks?.["enemy-2"]?.special);
  assert.equal(damageOfAttack(ends[1]!), damageOfAttack(stays[1]!));
  assert.ok(damageOfAttack(ends[2]!) < damageOfAttack(stays[2]!));
});

test("an enemy that fell is gone in the next attack, and damage stops at what the others have left", { skip }, () => {
  const down = { ...opening!, enemies: opening!.enemies.map((e, i) => (i ? e : { ...e, fainted: true })) };
  const two = next(down, 1);
  assert.deepEqual([two.enemies[0]!.fainted, two.target, two.battle.opponentsOnField, two.initialBattle.opponentsOnField], [true, "enemy-2", 2, 2]);
  const played = play(two);
  assert.ok(played.history.length > 0 && played.history.every((t) => t.perEnemy.every((h) => h.targetId !== "enemy")));
  // Nearly dead sides: the second attack can only take what is left.
  const hurt = { ...played, carried: startHealth(two).map((e, i) => (i ? { ...e, left: { mean: 1000, low: 1000, high: 1000 } } : e)) };
  assert.ok(Object.values(damageDealt(hurt).perEnemy).every((d) => d.max <= 1000));
});

test("two attacks clear a stage that one doesn't, and changing the first one plays the second again", { skip }, async () => {
  const strong = damageOfAttack(opening!), [center] = healthAtEnd(opening!).map((e) => e.maxHp! - e.left!.mean);
  assert.ok(strong > 0);
  const field = fieldWith(Math.round(center! * 2.5), 1_000);
  const one = play(await first(field)), two = play(next(one, 3, field), 14);
  assert.equal(stageOutcome(healthAtEnd(one), []).kind, "stands");
  assert.equal(stageOutcome(healthAtEnd(two), luckOfAttack(two)).kind, "falls");
  const weaker = replayRotation(kit!.engine, rewindSession(one), rotationSteps(one).slice(0, 1)).session;
  const linked = relink(kit!, [attack(weaker), attack(two, 3)], 0, field);
  assert.deepEqual(startHealth(linked.attacks[1]!.session), healthAtEnd(weaker));
  assert.equal(linked.attacks[1]!.plan.length, two.history.length);
  // Going back gives the first result again.
  assert.deepEqual(healthAtEnd(relink(kit!, [attack(one), linked.attacks[1]!], 0, field).attacks[1]!.session), healthAtEnd(two));
});

test("a chain is saved as one rotation and comes back whole", { skip }, async () => {
  const one = opening!, two = play(next(one, 2)), three = play(next(two, 1), 5);
  const origin = { slot: 1, circuit: 4, teamId: null, tickets: 1 as const, memberId: null, enemySetup: {} };
  const record = rotationRecord({ challengeId: "c", kit: kit!, session: one, origin, name: "Mine · 1-2-1", later: [attack(two, 2), attack(three)] });
  const stored = JSON.parse(JSON.stringify(record)) as typeof record & { reference: { gvgplanner: unknown; next: never[] } };
  const recipe = readRecipe(stored.reference.gvgplanner)!;
  assert.deepEqual([record.tickets, recipe.steps.length, recipe.next!.map((a) => [a.tickets, a.steps.length])], [1, one.history.length, [[2, two.history.length], [1, three.history.length]]]);
  // Builds from the saved battles, moves from the recipe.
  const pairs = await Promise.all(one.builds.map((b) => kit!.loadPair(b.pair.id)));
  const reload = (raw: never) => kit!.engine.fromReference(raw, pairs, kit!.mechanics);
  const linked = relink(kit!, [attack(reload(stored.reference as never)), ...recipe.next!.map((a, i): ChainAttack => ({ ...attack(reload(stored.reference.next[i]!), a.tickets), plan: a.steps }))], 0, BIG);
  assert.equal(linked.lost, 0);
  assert.deepEqual(healthAtEnd(linked.attacks[2]!.session).map((e) => Math.round(e.left!.mean)), healthAtEnd(three).map((e) => Math.round(e.left!.mean)));

  // The Rotations tab: one entry with an attack per run, each on what the one before left.
  const sim = { ...record, id: "s", createdBy: "", createdAt: "2026-12-26", recipe } as unknown as SavedSimulation;
  const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Ground" }] } as unknown as GymChallenge;
  const [entry] = rotationsForLeader(challenge, 1, [], [sim]);
  assert.deepEqual([isChain(entry!), entry!.runs.map((r) => [r.label, r.tickets, r.key])], [true, [["Attack 1", 1, "saved:s"], ["Attack 2", 2, "saved:s#2"], ["Attack 3", 1, "saved:s#3"]]]);
  const context: MaxContext = { battles: [{ circuit: 4, slot: 1, ...BIG.battle }] as never, slot: 1, circuit: 4, ticketTable: BIG.ticketTable, leaderType: "Ground", cheer: false,
    access: { builds: [], gearSets: [], teamGear: [] } as never, catalog: { byId: new Map() } as unknown as PairCatalog };
  const runs = [];
  for (const run of entry!.runs) runs.push(await playAtMax(run, context, kit!));
  assert.deepEqual(startHealth(runs[1]!.session), runs[0]!.health);
  assert.deepEqual(startHealth(runs[2]!.session), runs[1]!.health);
  assert.ok(Math.abs(damageOf(entry!, (r) => runs[entry!.runs.indexOf(r)])! - runs.reduce((s, r) => s + r.total, 0) / 4) < 1);
});

test("one attack gets other builds and gear, and the others keep theirs", { skip }, async () => {
  const one = opening!, two = play(next(one, 1)), list = [attack(one), attack(two)];
  const context = { teams: [], access: { builds: [], gearSets: [], teamGear: [] } as never, catalog: { byId: new Map() } as unknown as PairCatalog, leaderType: "Ground" };
  const change = (at: number, draft: RotationDraft, from = list) => withBuilds(kit!, from, at, draft, BIG, context);
  const setup = (a: ChainAttack) => a.session.builds.map((b) => [b.selectedGridCellIds, b.luckySkillId]);
  const total = (a: ChainAttack) => Math.round(damageOfAttack(a.session));
  // Nothing changed: the same battles.
  for (const at of [0, 1]) assert.deepEqual((await change(at, NO_DRAFT)).map(total), list.map(total));
  const id = one.builds[0]!.pair.trackerPairId, bare = { gridCellIds: [], luckySkillId: null };
  const later = await change(1, { builds: { [id]: bare } });
  assert.deepEqual([setup(later[0]!), setup(later[1]!)[0]], [setup(list[0]!), [[], null]]);
  assert.equal(total(later[0]!), total(list[0]!));
  // Gear for the first attack only; the second goes on from what it leaves.
  const slots = gymGearSet(gearTypeId("Ground"), "moves")!.slots, geared = await change(0, { builds: {}, gear: { name: "G", slots } });
  assert.ok(total(geared[0]!) > total(list[0]!));
  assert.deepEqual([geared[0]!.gear?.name, geared[1]!.gear ?? null], ["G", null]);
  assert.deepEqual(startHealth(geared[1]!.session), healthAtEnd(geared[0]!.session));
});

test("a chosen parameter replaces the battle's own and is kept", { skip }, async () => {
  const lasting = "Zero damage when not super effective", rule = `Zero special damage; ${lasting}`;
  assert.deepEqual([ruleWith(rule, undefined), ruleWith(rule, "Zero physical damage"), ruleWith(rule, NO_PARAMETER), ruleWith(null, "Zero physical damage"), ruleWith("No rules", NO_PARAMETER)],
    [rule, `Zero physical damage; ${lasting}`, lasting, "Zero physical damage", null]);
  assert.deepEqual([parameterChoices([{ rule: lasting }]).length, parameterChoices([{ rule }])], [3, ["Zero special damage"]]);
  const context = { teams: [], access: { builds: [], gearSets: [], teamGear: [] } as never, catalog: { byId: new Map() } as unknown as PairCatalog, leaderType: "Ground" };
  const one = opening!, setup = { parameter: "Zero physical damage" }, list = [attack(one), attack(play(next(one, 1)))].map((a) => ({ ...a, enemySetup: setup }));
  // The team hits with physical moves.
  const without = await withBuilds(kit!, list, 0, NO_DRAFT, BIG, context);
  for (const [i, a] of without.entries()) assert.ok(damageOfAttack(a.session) < damageOfAttack(list[i]!.session) / 2);
  assert.deepEqual(readRotationStart({ gvgplanner: { enemySetup: setup } })!.enemySetup.parameter, "Zero physical damage");
  assert.equal(readRotationStart({ gvgplanner: { enemySetup: { parameter: "Something else" } } })!.enemySetup.parameter, undefined);
});

test("a later attack that can't be read leaves the ones before it", () => {
  const builds = IDS.map((pairId) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null })), own = { enemySetup: {}, steps: [], builds };
  const read = readRecipe({ ...own, next: [{ ...own, tickets: 2, teamId: "t" }, { ...own, tickets: 9 }, { ...own, tickets: 1 }] });
  assert.deepEqual(read!.next!.map((a) => [a.tickets, a.teamId]), [[2, "t"]]);
  assert.equal(readRecipe(own)!.next, undefined);
});

test("the stage falls when the center and both sides are down", () => {
  const enemy = (extra: Partial<EnemyHealth>) => ({ id: "", label: "", maxHp: 10, down: false, gone: 0, ...extra }) as EnemyHealth;
  const of = (...e: Partial<EnemyHealth>[]) => stageOutcome(e.map(enemy), []);
  assert.equal(of({ down: true }, { gone: 1 }, { gone: 0.995 }).kind, "falls");
  const maybe = of({ down: true }, { gone: 0.8 }, { gone: 0.5 });
  assert.deepEqual([maybe.kind, outcomeText(maybe, 2)], ["maybe", "The stage falls after 2 attacks in 40% of cases"]);
  assert.equal(of({ down: true }, {}, { gone: 0.9 }).kind, "stands");
  assert.equal(of({ maxHp: null }).kind, "unknown");
  const lucky = stageOutcome([enemy({ down: true })], ["30% chance: MP +1", "50% chance: Gauge +1"]);
  // The odds that an enemy fell where the battle goes on as if it had belong to the chance, not to the luck.
  assert.deepEqual([stageOutcome([enemy({ down: true })], [], 0.6).chance, luckNote(stageOutcome([enemy({ down: true })], [], 0.6))], [0.6, ""]);
  assert.equal(luckNote(lucky), "Counts on 2 lucky effects, 15% likely together");
});

test("the name ends with the tickets of each attack", () => {
  assert.equal(chainName("Team · C15", [1, 2]), "Team · C15 · 1-2");
  assert.equal(chainName("Team · C15 · 1-2", [1, 2, 1]), "Team · C15 · 1-2-1");
  assert.equal(chainName("Team · C15 · 1-2", [1]), "Team · C15");
  assert.equal(chainName("x".repeat(80), [1, 2]).length, 80);
});
