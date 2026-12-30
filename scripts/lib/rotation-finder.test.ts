// The gym's known rotations and the rotation finder, against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { newBuild } from "../../src/lib/battle-builds";
import { damageDealt, prepareTeam, startFrom, startPreparedSimulation, type SimulationBattle } from "../../src/lib/battle-engine";
import { atLevel } from "../../src/lib/rotation-compare";
import { betterFind, findSteps, findWithGrids, usualActions } from "../../src/lib/rotation-finder";
import { replayRotation, turnDamage } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { ImportedPair } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

const kit = skip ? null : await testKit();
type Rotation = Pick<SavedSimulation, "name" | "pairIds"> & { recipe: NonNullable<SavedSimulation["recipe"]> };
// The gym's default grids for the pairs whose grid a rotation doesn't set.
const GRIDS: Record<string, number[]> = {
  "067|0642": [108, 111, 114, 110, 147, 115, 116, 119, 120, 146, 126, 127, 129, 132, 131, 121, 113, 117],
  "165|0101": [6, 34, 36, 39, 40, 14, 18, 20, 17, 23, 25, 28, 9],
  "234|1019|2": [48, 49, 18, 30, 32, 37, 38, 20, 25, 41, 51, 50],
};

/** A Grass leader, one ticket; `hp` is the center's, circuit 4 unless given. */
const start = async (...args: Parameters<typeof prepare>) => (await prepare(...args)).session;
async function prepare(rotation: Rotation, ownBuilds = false, hp = 7_983_360, weakness = "Grass", syncDamagePercent = 4) {
  const slots = await Promise.all(rotation.pairIds.map(async (pairId) => {
    const pair = await kit!.loadPair(kit!.crosswalk([pairId]).byGvgId.get(pairId)!);
    const base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    const own = ownBuilds ? undefined : rotation.recipe.builds.find((b) => b.pairId === pairId);
    return { pairId, label: pairId, roster: atLevel(null, pairId, "superawakening" in pair ? 10 : 5) as ImportedPair,
      build: { ...newBuild(pairId, null, "Gym build"), isDefault: true, luckySkillId: own?.luckySkillId ?? 13016403, gridCellIds: own?.gridCellIds.length ? own.gridCellIds : (GRIDS[pairId] ?? []).map((c) => base + c),
        gear: { attack: 0, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent } } };
  }));
  const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300,
    weakness, focus: null, passives: [], adjustments: [], damageReduction: null });
  const units = [unit("center", hp), unit("sides", hp / 2)];
  const battle: SimulationBattle = { center: units[0]!, side: units[1]!, battle: { rule: null, units }, opponentCount: 3, setup: rotation.recipe.enemySetup, tickets: 1,
    ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }] };
  const team = await prepareTeam(slots, undefined, kit!);
  assert.deepEqual(team.gridProblems, []);
  return startPreparedSimulation(team, battle);
}
const named = (name: string) => starterRotations().find((r) => r.name === name) as Rotation;
const play = (session: Awaited<ReturnType<typeof start>>, rotation: Rotation) => replayRotation(kit!.engine, session, rotation.recipe.steps);

const opener = named("Electric conga, first run");
/** The opener when Glory of Leadership! doesn't get its MP back. */
const glory = (s: Rotation["recipe"]["steps"][number]) => s.kind === "action" && s.actionId === "10216";
const unlucky: Rotation = { ...opener, name: "Electric conga without the refresh", recipe: { ...opener.recipe,
  steps: opener.recipe.steps.filter((s, i, all) => !glory(s) || all.findIndex(glory) === i).map((s) => (glory(s) ? { ...s, selected: [] } as typeof s : s)) } };
for (const [name, seen, rotation] of [[opener.name, 3_230_000, opener], [unlucky.name, 2_730_000, unlucky], ["Electric conga, next runs", 4_650_000, named("Electric conga, next runs")]] as const)
  test(`${name}: every step works, and Glorious Thunder does about ${seen / 1e6}M per enemy`, { skip }, async () => {
    const { session, steps } = play(await start(rotation), rotation);
    assert.deepEqual(steps.filter((s) => s.status === "skipped"), []);
    const last = turnDamage(session.history.at(-1)!)[session.enemies[0]!.id]!;
    assert.ok(Math.abs(last / seen - 1) < 0.08, String(last));
  });

test("the grass conga clears circuit 4, and without its Head Starts the step that fails is named", { skip }, async () => {
  const grass = named("Grass conga, first run");
  const { session, steps } = play(await start(grass), grass);
  assert.deepEqual(steps.filter((s) => s.status === "skipped" && !s.over), []);
  assert.ok(steps.some((s) => s.over));
  for (const e of session.enemies) assert.ok(damageDealt(session).perEnemy[e.id]!.mean > e.maxHp! * 0.999, e.label);
  const without = play(await start(grass, true), grass).steps.find((s) => s.status === "skipped")!;
  assert.match(without.notes[0]!, /countdown/);
});

test("later grass runs start with Kieran's rebuff and do more damage", { skip }, async () => {
  const [first, next] = await Promise.all(["Grass conga, first run", "Grass conga, next runs"].map(async (name) => play(await start(named(name)), named(name)).session));
  // Kieran's entry takes one rank at once: 0 to −1 in the first run, −2 to the limit of −3 in the next ones.
  assert.deepEqual([first!, next!].map((s) => s.initialEnemies.map((e) => e.typeRebuffRanks)), [Array(3).fill({ 5: -1 }), Array(3).fill({ 5: -3 })]);
  assert.deepEqual(first!.enemies.map((e) => e.typeRebuffRanks), Array(3).fill({ 5: -2 }));
  // The first sync hits every enemy in both runs; totals would stop at the enemies' HP.
  const sync = [first!, next!].map((s) => Object.values(turnDamage(s.history.filter((turn) => turn.action.kind === "sync")[1]!)));
  assert.equal(sync[0]!.length, 3);
  sync[0]!.forEach((damage, i) => assert.ok(sync[1]![i]! > damage * 1.2, `${damage} ${sync[1]![i]}`));
});

test("Kieran's first sync is Ryan's PoMaTools calculation (2026-12-24), where Grass is neutral", { skip }, async () => {
  const conga = named("Grass conga, first run");
  const opened = await start(conga, false, 7_983_360, "Electric", 20);
  const { session } = replayRotation(kit!.engine, opened, conga.recipe.steps.slice(0, 5));
  const sync = kit!.engine.previewAction(session, session.actions.find((a) => a.kind === "sync" && a.actorPairId === session.builds.find((b) => b.pair.trackerPairId === "234|1019|2")!.pair.id)!);
  const { rolls, movePower, attack, defense } = sync.damage!.damage;
  assert.deepEqual([movePower, attack, defense, rolls[0]!.damage, rolls.at(-1)!.damage], [4784, 1513, 64, 1_178_999, 1_309_999]);
});

test("two grass conga runs do enough neutral damage for circuit 6", { skip }, async () => {
  const [first, next] = await Promise.all(["Grass conga, first run", "Grass conga, next runs"].map(async (name) => play(await start(named(name), false, 14_192_640, "Ice"), named(name))));
  assert.ok([first!, next!].every(({ steps }) => steps.every((s) => s.status === "done")));
  for (const e of first!.session.enemies) assert.ok([first!, next!].reduce((sum, { session }) => sum + damageDealt(session).perEnemy[e.id]!.mean, 0) > e.maxHp!, e.label);
});

test("the grass conga brings everyone down in circuits 5 and 6 too", { skip }, async () => {
  for (const name of ["Grass conga, first run", "Grass conga, next runs"]) for (const hp of [10_866_240, 14_192_640]) {
    const { session, steps } = play(await start(named(name), false, hp), named(name));
    assert.deepEqual(session.enemies.filter((e) => !e.fainted).map((e) => e.label), [], `${name}, ${hp}`);
    assert.deepEqual(steps.filter((s) => s.status === "skipped" && !s.over), []);
  }
});

test("the finder moves on from an enemy that is down", { skip }, async () => {
  const session = await start(named("Grass conga, next runs"));
  const order = replayRotation(kit!.engine, session, findSteps(kit!, { session, maxActions: 9 }, { beamWidth: 15, tries: 400 }));
  assert.deepEqual(order.steps.filter((s) => s.status === "skipped"), []);
  assert.ok(order.session.enemies.filter((e) => e.fainted).length >= 1);
});

test("the finder's order can be sent to a worker, replays completely and beats nothing-but-setup", { skip }, async () => {
  const session = structuredClone(await start(named("Grass conga, first run")));
  const steps = findSteps(kit!, { session, maxActions: 6 }, { beamWidth: 10, tries: 200 });
  // A healing move that fails at full HP takes no time, so it comes on top of the six.
  const taking = steps.filter((s) => s.durationSeconds).length;
  assert.ok(taking > 0 && taking <= 6);
  const replayed = replayRotation(kit!.engine, session, structuredClone(steps));
  assert.deepEqual(replayed.steps.filter((s) => s.status === "skipped"), []);
  assert.ok(damageDealt(replayed.session).total.mean > 1_000_000);
});

test("the finder with grids does more than the order alone, and its order replays with the grids it returns", { skip }, async () => {
  const { session, setup } = await prepare(named("Grass conga, first run"), true, 200_000_000, "Ice");
  const effort = { beamWidth: 9, tries: 200 };
  const total = (from: typeof session, steps: Parameters<typeof replayRotation>[2]) => {
    const replayed = replayRotation(kit!.engine, from, steps);
    assert.deepEqual(replayed.steps.filter((s) => s.status === "skipped"), []);
    return damageDealt(replayed.session).total.mean;
  };
  const found = findWithGrids(kit!, setup, 6, 1, { ...effort, rounds: 2, gridTries: 60 });
  const builds = setup.builds.map((b, i) => ({ ...(b as object), selectedGridCellIds: found.grids![i]!, luckySkillId: found.luckySkills![i]! })) as unknown as typeof setup.builds;
  const best = total(startFrom(kit!.engine, { ...setup, builds }), found.steps);
  assert.ok(Math.abs(best / found.total - 1) < 0.001, `${best} ${found.total}`);
  assert.ok(best > total(session, findSteps(kit!, { session, maxActions: 6 }, effort)));
});

test("an order for more tickets keeps its MP refreshes and field times when it is played", { skip }, async () => {
  assert.deepEqual([1, 2, 3].map(usualActions), [9, 18, 27]);
  const conga = named("Grass conga, first run");
  const rock: Rotation = { ...conga, pairIds: ["258|0500", "237|0058", "002|0095|2"], recipe: { ...conga.recipe, builds: [] } };
  const { setup, session } = await prepare(rock, true, 200_000_000, "Rock");
  // Rock-Hard Bond! makes Brock's next move free, which the finder counts.
  const bond = session.actions.find((a) => a.label === "Rock-Hard Bond!")!;
  assert.deepEqual(kit!.gaugeGain(session, bond), { slots: 0, freeNext: [bond.actorPairId] });
  // A seed whose order counts on a refresh; many don't need one.
  const found = findWithGrids(kit!, setup, 20, 4, { beamWidth: 3, tries: 150, rounds: 0, gridTries: 20 });
  assert.ok(found.steps.some((s) => s.kind === "action" && s.selected.length), "counts on a refresh");
  const builds = setup.builds.map((b, i) => ({ ...(b as object), selectedGridCellIds: found.grids![i]!, luckySkillId: found.luckySkills![i]! })) as unknown as typeof setup.builds;
  // The finder counts on Breaks that stay up; in the window the enemies end them, which only takes damage away.
  const { enemyPace, ...stays } = setup;
  assert.equal(enemyPace, kit!.engine.ENEMY_PACE);
  const played = replayRotation(kit!.engine, startFrom(kit!.engine, { ...stays, builds }), found.steps), ends = replayRotation(kit!.engine, startFrom(kit!.engine, { ...setup, builds }), found.steps);
  assert.ok(damageDealt(ends.session).total.mean < damageDealt(played.session).total.mean);
  assert.deepEqual(played.steps.filter((s) => s.status === "skipped"), []);
  assert.ok(Math.abs(damageDealt(played.session).total.mean / found.total - 1) < 0.001, `${damageDealt(played.session).total.mean} ${found.total}`);
});

test("of several searches the most damage counts, then the fewest actions", () => {
  const found = (total: number, actions: number) => ({ total, grids: null, luckySkills: null, steps: Array(actions).fill(null) });
  assert.equal(betterFind(found(10, 3), found(20, 9)).total, 20);
  assert.equal(betterFind(found(20, 9), found(20, 7)).steps.length, 7);
  assert.equal(betterFind(found(20, 7), found(20, 9)).steps.length, 7);
});
