// The gym's known rotations and the rotation finder, against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { newBuild } from "../../src/lib/battle-builds";
import { damageDealt, prepareTeam, startPreparedSimulation, type SimulationBattle } from "../../src/lib/battle-engine";
import { KNOWN_ROTATIONS, knownEnemySetup, knownRotationsFor, knownSlots, knownSteps, type KnownRotation } from "../../src/lib/known-rotations";
import { atLevel } from "../../src/lib/rotation-compare";
import { findSteps } from "../../src/lib/rotation-finder";
import { replayRotation, turnDamage } from "../../src/lib/rotation-replay";
import type { ImportedPair } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
// The gym's default grids for the pairs whose grid a known rotation doesn't set.
const GRIDS: Record<string, number[]> = {
  "067|0642": [108, 111, 114, 110, 147, 115, 116, 119, 120, 146, 126, 127, 129, 132, 131, 121, 113, 117],
  "165|0101": [6, 34, 36, 39, 40, 14, 18, 20, 17, 23, 25, 28, 9],
  "234|1019|2": [48, 49, 18, 30, 32, 37, 38, 20, 25, 41, 51, 50],
};

/** Circuit 4 of a Grass leader, one ticket. */
async function start(rotation: KnownRotation, ownBuilds = false) {
  const slots = await Promise.all(rotation.pairIds.map(async (pairId) => {
    const pair = await kit!.loadPair(kit!.crosswalk([pairId]).byGvgId.get(pairId)!);
    const base = Math.floor(pair.grid[0]!.cellId / 1000) * 1000;
    return { pairId, label: pairId, roster: atLevel(null, pairId, "superawakening" in pair ? 10 : 5) as ImportedPair,
      build: { ...newBuild(pairId, null, "Gym build"), isDefault: true, luckySkillId: 13016403, gridCellIds: (GRIDS[pairId] ?? []).map((c) => base + c),
        gear: { attack: 0, specialAttack: 100, moveDamagePercent: 20, syncDamagePercent: 4 } } };
  }));
  const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300,
    weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
  const units = [unit("center", 7_983_360), unit("sides", 3_991_680)];
  const battle: SimulationBattle = { center: units[0]!, side: units[1]!, battle: { rule: null, units }, opponentCount: 3, setup: knownEnemySetup(rotation, {}), tickets: 1,
    ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }] };
  const team = await prepareTeam(ownBuilds ? slots : knownSlots(rotation, slots), undefined, kit!);
  assert.deepEqual(team.gridProblems, []);
  return startPreparedSimulation(team, battle).session;
}
const named = (name: string) => KNOWN_ROTATIONS.find((r) => r.name === name)!;
const play = (session: Awaited<ReturnType<typeof start>>, rotation: KnownRotation) => replayRotation(kit!.engine, session, knownSteps(kit!.engine, session, rotation));

test("known rotations are offered for their exact team, in any order", () => {
  assert.equal(knownRotationsFor(["065|0145", "084|0025|2", "067|0642"])[0]!.name, "Electric conga, opener");
  assert.deepEqual(knownRotationsFor(["084|0025|2", "067|0642", "165|0101"]), []);
  assert.deepEqual(knownRotationsFor([]), []);
});

const opener = named("Electric conga, opener");
/** The opener when Glory of Leadership! doesn't get its MP back. */
const unlucky: KnownRotation = { ...opener, name: "Electric conga, opener without the refresh", steps: opener.steps.filter((s, i) => s.move !== 10216 || opener.steps.findIndex((x) => x.move === 10216) === i) };
for (const [name, seen, rotation] of [["Electric conga, opener", 3_230_000, opener], [unlucky.name, 2_730_000, unlucky], ["Electric conga, next runs", 4_650_000, named("Electric conga, next runs")]] as const)
  test(`${name}: every step works, and Glorious Thunder does about ${seen / 1e6}M per enemy`, { skip }, async () => {
    const { session, steps } = play(await start(rotation), rotation);
    assert.deepEqual(steps.filter((s) => s.status === "skipped"), []);
    const last = turnDamage(session.history.at(-1)!)[session.enemies[0]!.id]!;
    assert.ok(Math.abs(last / seen - 1) < 0.08, String(last));
  });

test("the grass conga clears circuit 4, and without its Head Starts the step that fails is named", { skip }, async () => {
  const grass = named("Grass conga, first run");
  const { session, steps } = play(await start(grass), grass);
  assert.deepEqual(steps.filter((s) => s.status === "skipped"), []);
  for (const e of session.enemies) assert.ok(damageDealt(session).perEnemy[e.id]!.mean > e.maxHp! * 0.999, e.label);
  const without = play(await start(grass, true), grass).steps.find((s) => s.status === "skipped")!;
  assert.match(without.notes[0]!, /countdown/);
});

test("later grass runs start with Kieran's rebuff and do more damage", { skip }, async () => {
  const [first, next] = await Promise.all(["Grass conga, first run", "Grass conga, next runs"].map(async (name) => play(await start(named(name)), named(name)).session));
  assert.deepEqual(next!.initialEnemies.map((e) => e.typeRebuffRanks), Array(3).fill({ 5: -2 }));
  const [a, b] = [first!, next!].map((s) => s.history.reduce((sum, turn) => sum + Object.values(turnDamage(turn)).reduce((x, y) => x + y, 0), 0));
  assert.ok(b! > a! * 1.08, `${a} ${b}`);
});

test("the finder's order can be sent to a worker, replays completely and beats nothing-but-setup", { skip }, async () => {
  const session = structuredClone(await start(named("Grass conga, first run")));
  const steps = findSteps(kit!.engine, { session, maxActions: 6 }, { beamWidth: 10, tries: 200 });
  assert.ok(steps.length > 0 && steps.length <= 6);
  const replayed = replayRotation(kit!.engine, session, structuredClone(steps));
  assert.deepEqual(replayed.steps.filter((s) => s.status === "skipped"), []);
  assert.ok(damageDealt(replayed.session).total.mean > 1_000_000);
});
