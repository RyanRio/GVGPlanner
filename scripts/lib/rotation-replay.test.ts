// Rotations replayed with other builds, against BattlePlanner's engine.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession, SessionAction } from "@battleplanner/engine";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { newBuild, type MemberBuild } from "../../src/lib/battle-builds";
import { damageDealt, prepareTeam, startPreparedSimulation, type EnginePair, type SimulationBattle } from "../../src/lib/battle-engine";
import { atLevel, missingPairs, playerTeam, recordedRun, rotationBattle, rotationOf, runPlayer } from "../../src/lib/rotation-compare";
import { withFaintPick } from "../../src/lib/enemy-health";
import { currentRefreshIds, readRotationStart, replayRotation, rewindSession, rotationSteps, withGauge } from "../../src/lib/rotation-replay";
import type { ImportedMember, ImportedPair } from "../../src/types";
import { hasExRole, missingEx } from "../../src/lib/team-planning";
import { moveLevel } from "../../shared/team-fielding.mjs";
import { gridState } from "../../shared/sync-grid.mjs";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();

test("a recorded MP refresh is found again after the passives moved in the build", () => {
  const offered = ["10159:mp-refresh:39", "10159:mp-refresh:41", "446:mp-refresh:38", "10159:gauge-refresh:12"];
  assert.deepEqual(currentRefreshIds(["10159:mp-refresh:38", "10159:mp-refresh:40"], offered), ["10159:mp-refresh:39", "10159:mp-refresh:41"]);
  assert.deepEqual(currentRefreshIds(["10159:mp-refresh:39", "10159:mp-refresh:38"], offered), ["10159:mp-refresh:39", "10159:mp-refresh:41"], "one still offered stays");
  assert.deepEqual(currentRefreshIds(["7:mp-refresh:1", "fam#0:proc"], offered), ["7:mp-refresh:1", "fam#0:proc"], "a build without it doesn't get another move's");
});

// Sabi & Rhyperior attacks (physical Ground), with Rika & Great Tusk and Red (1996).
const IDS = ["247|0464", "201|0984", "084|0025|2"];
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300,
  weakness: "Ground", focus: null, passives: [], adjustments: [], damageReduction: null });
const battle: SimulationBattle = { center: unit("center", 90_000_000), side: unit("sides", 40_000_000), battle: { rule: null, units: [unit("center", 90_000_000), unit("sides", 40_000_000)] },
  opponentCount: 3, setup: { defenseRank: -3 }, tickets: 3, ticketTable: [{ tickets: 3, seconds: 150, syncBuff: 3 }] };
const member = (id: string, levels: number[]): ImportedMember => ({ id, displayName: id, unmatchedKeys: [], premiumCounts: {} as ImportedMember["premiumCounts"],
  pairs: IDS.slice(0, levels.length).map((pairId, i) => atLevel(null, pairId, levels[i]!) as ImportedPair) });

/** Everything addable, in grid order. */
function fullGrid(pair: EnginePair, level: number) {
  const ids: number[] = [];
  for (;;) {
    const next = [...gridState(pair as never, ids, level).addable][0];
    if (next === undefined) return ids;
    ids.push(next);
  }
}
async function gymBuilds(): Promise<MemberBuild[]> {
  const walk = kit!.crosswalk(IDS);
  return Promise.all(IDS.map(async (id) => ({ ...newBuild(id, null, "Gym build"), isDefault: true, gridCellIds: fullGrid(await kit!.loadPair(walk.byGvgId.get(id)!), 5) })));
}
async function record(levels: number[], builds: MemberBuild[]): Promise<BattleSession> {
  const m = member("rec", levels);
  const prepared = await prepareTeam(IDS.map((pairId, i) => ({ pairId, label: pairId, roster: m.pairs[i]!, build: builds[i] ?? null })), undefined, kit!);
  let s = startPreparedSimulation(prepared, battle).session;
  const { engine } = kit!;
  const act = (action: SessionAction, selected?: string[]) => {
    const { session: ready, preview: p } = withGauge(engine, s, action);
    s = engine.commitAction(ready, p, { selected: [...engine.defaultSelection(p), ...(selected ?? [])], note: "n" });
  };
  const [sabi, rika, red] = s.builds.map((b) => b.pair.id);
  const can = (id: string) => s.actions.filter((a) => a.actorPairId === id).find((a) => { try { const r = withGauge(engine, s, a); engine.commitAction(r.session, r.preview, { selected: [] }); return true; } catch { return false; } })!;
  act(can(rika!)); act(can(red!));
  s = engine.recordHp(s, sabi!, 60);
  s = engine.setTarget(s, "enemy-2");
  for (let i = 0; i < 12; i++) {
    const usable = s.actions.filter((a) => a.actorPairId === sabi && a.damageCategory).filter((a) => { try { const r = withGauge(engine, s, a); engine.commitAction(r.session, r.preview, { selected: [] }); return true; } catch { return false; } });
    const pick = usable.find((a) => a.kind === "sync") ?? usable[0];
    if (!pick) break;
    act(pick);
  }
  return s;
}

test("levels tried out replace the roster's and keep EX", () => {
  assert.equal(moveLevel(atLevel(null, "x", 7)), 7);
  const owned = { pairId: "x", rawValue: "2|0|0|0|1|abc", syncLevel: 3, isEx: false } as ImportedPair;
  const raised = atLevel(owned, "x", 5);
  assert.deepEqual([raised.rawValue, raised.isEx, moveLevel(raised)], ["4|0|0|0|1|abc", false, 5]);
});

test("a pair without EX on the roster is counted with EX and EX role", { skip }, async () => {
  const builds = await gymBuilds(), pairs = member("m", [5, 3, 5]).pairs, plain = pairs.map((p) => ({ ...p, isEx: false, rawValue: p.rawValue.replace(/1\|$/, "0|") }));
  const [full, bare] = await Promise.all([pairs, plain].map((own) => prepareTeam(IDS.map((pairId, i) => ({ pairId, label: pairId, roster: own[i]!, build: builds[i]! })), undefined, kit!)));
  assert.equal(hasExRole(plain[0]!), false);
  assert.deepEqual(bare!.builds, full!.builds);
  assert.ok(bare!.assumptions.some((a) => /counted with EX/.test(a)) && !full!.assumptions.some((a) => /counted with EX/.test(a)));
  // Saying "No EX" in a build of their own changes nothing either.
  const said = await prepareTeam(IDS.map((pairId, i) => ({ pairId, label: pairId, roster: pairs[i]!, build: { ...builds[i]!, isEx: false, exRoleUnlocked: false } })), undefined, kit!);
  assert.deepEqual(said.builds, full!.builds);
});

test("what a roster lacks of EX and EX role", () => {
  const pair = { imagePaths: ["icons/A_1_5.png", "icons/A_1_EX.png"], exRoleLabel: "Tech" };
  assert.deepEqual(["10", "5EX", "5EXR", "–"].map((b) => missingEx(b, pair)), ["EXR", "R", "", ""]);
  assert.equal(missingEx("3", { ...pair, exRoleLabel: "" }), "EX");
  assert.equal(missingEx("3", { imagePaths: ["icons/A_1_5.png"], exRoleLabel: "" }), "");
});

test("a stored start is read back, anything else is ignored", () => {
  assert.deepEqual(readRotationStart({ gvgplanner: { enemySetup: { defenseRank: -6, rebuffRanks: 3, affected: true } } }),
    { enemySetup: { defenseRank: -6, specialDefenseRank: 0, rebuffRanks: 3, affected: true } });
  assert.deepEqual(readRotationStart({ gvgplanner: { enemySetup: { otherRebuffs: { 4: 2, 5: 9, x: 1 }, cheer: true } } })!.enemySetup,
    { defenseRank: 0, specialDefenseRank: 0, rebuffRanks: 0, affected: false, cheer: true, otherRebuffs: { 4: 2 } });
  assert.equal(readRotationStart({ schemaVersion: 2 }), null);
});

test("replaying a rotation with its own builds gives the recorded battle", { skip }, async () => {
  const session = await record([5, 3, 5], await gymBuilds());
  const steps = rotationSteps(session);
  assert.ok(steps.length >= 10, String(steps.length));
  assert.ok(recordedRun(kit!, rotationOf(session, (id) => id)).run.waited > 0, "a full rotation spends more than the starting gauge");
  assert.ok(steps.some((s) => s.kind === "hp") && !steps.some((s) => s.kind === "unsupported"));
  const again = replayRotation(kit!.engine, rewindSession(session), steps);
  assert.ok(again.steps.every((s) => s.status === "done"), JSON.stringify(again.steps));
  assert.deepEqual(damageDealt(again.session), damageDealt(session));
  assert.deepEqual(again.session.battle, session.battle);
  assert.ok(damageDealt(session).perEnemy["enemy-2"]!.mean > 0);
});

test("a player at the recorded levels and builds matches; less investment does less", { skip }, async () => {
  const builds = await gymBuilds();
  const session = await record([5, 3, 5], builds);
  const rotation = rotationOf(session, (id) => id);
  assert.deepEqual(rotation.pairIds, IDS);
  const { battle: b, inferred } = rotationBattle(kit!, rotation, battle, battle.setup);
  assert.equal(inferred, false);
  const { replay: baseline, run: recorded } = recordedRun(kit!, rotation);
  const play = (levels: number[], mode: "own" | "same", choices?: Parameters<typeof playerTeam>[4]) => runPlayer({ kit: kit!, rotation, battle: b, baseline,
    team: playerTeam(rotation, member("p", levels), mode, builds, choices), gear: mode === "same" ? "same" : { choice: { kind: "manual", via: "none" }, attackTypeId: 9 } });
  const same = await play([5, 3, 5], "own");
  assert.equal(same.total, recorded.total);
  assert.equal((await play([5, 3, 5], "same")).total, recorded.total);
  const low = await play([1, 3, 5], "own");
  assert.ok(low.total < recorded.total * 0.95, `${low.total} vs ${recorded.total}`);
  assert.ok(low.notes.some((n) => /is 1\/5 on p.s roster/.test(n)), low.notes.join(" "));
  // Trying a 5/5 on that roster gives the recorded damage again; superawakening adds more.
  const tried = await play([1, 3, 5], "own", [{ level: 5, buildId: null }, { level: null, buildId: null }, { level: null, buildId: null }]);
  assert.equal(tried.total, recorded.total);
  assert.ok((await play([10, 3, 5], "own")).total >= recorded.total);
  const bare = await play([5, 3, 5], "own", [{ level: null, buildId: "" }, { level: null, buildId: null }, { level: null, buildId: null }]);
  assert.ok(bare.total < recorded.total);
  assert.ok(Math.abs(recorded.center + recorded.sides - recorded.total) < 1);
});

test("setup ranks of older rotations are worked out from their start", { skip }, async () => {
  const session = await record([5, 3, 5], []);
  const { battle: b, inferred } = rotationBattle(kit!, rotationOf(session, (id) => id), battle, null);
  assert.equal(inferred, true);
  assert.deepEqual(b.setup, { defenseRank: -3, specialDefenseRank: 0, rebuffRanks: 0, affected: false });
});

test("a step that can't be done is skipped and named", { skip }, async () => {
  const session = await record([5, 3, 5], []);
  const steps = rotationSteps(session);
  const sync = steps.findIndex((s) => s.kind === "action" && session.actions.find((a) => a.id === s.actionId && a.actorPairId === s.actorId)?.kind === "sync");
  assert.ok(sync > 0, "the recording has a sync move");
  const { steps: out, session: after } = replayRotation(kit!.engine, rewindSession(session), [steps[sync]!, ...steps.slice(0, 2)]);
  assert.equal(out[0]!.status, "skipped");
  assert.match(out[0]!.notes[0]!, /countdown/);
  assert.equal(after.history.length, 2);
  // Comparing players, the sync move comes once its countdown is at 0.
  const order = [steps[sync]!, ...steps.filter((_, i) => i !== sync)];
  const late = replayRotation(kit!.engine, rewindSession(session), order, { delaySync: true });
  assert.equal(late.steps[0]!.status, "done");
  assert.match(late.steps[0]!.notes[0]!, /^Ready only after step \d+\.$/);
  assert.ok(late.steps[0]!.turn! > 0);
  assert.equal(late.session.history.length, steps.length);
});

test("a rotation needs its exact pairs", () => {
  assert.deepEqual(missingPairs({ pairIds: IDS }, member("p", [5, 5])), [IDS[2]]);
});

test("moves stop hitting an enemy that is down, and the choice is saved with the rotation", { skip }, async () => {
  const { engine } = kit!;
  const recorded = await record([5, 5, 5], await gymBuilds());
  const steps = rotationSteps(recorded).map((s) => (s.kind === "action" ? { ...s, targetId: "enemy" } : s));
  const open = replayRotation(engine, rewindSession(recorded), steps).session;
  // The first hit on the center that spreads or not: give the center an HP in the middle of its rolls.
  const at = open.history.findIndex((t) => t.perEnemy.some((h) => h.targetId === "enemy"));
  const rolls = open.history[at]!.perEnemy.find((h) => h.targetId === "enemy")!.rolls!.map((r) => r.damage);
  const start = rewindSession(recorded);
  const withHp = { ...start, enemies: start.enemies.map((e, i) => (i ? e : { ...e, maxHp: rolls[5]! })), initialEnemies: start.initialEnemies.map((e, i) => (i ? e : { ...e, maxHp: rolls[5]! })) };
  const play = (down: boolean) => replayRotation(engine, withHp, steps.map((s, i) => (i === at && s.kind === "action" ? { ...s, selected: withFaintPick(s.selected, "enemy", down) } : s)));
  const fainted = play(true), survived = play(false);
  const hitsLater = (r: typeof fainted) => r.session.history.slice(at + 1).filter((t) => t.perEnemy.some((h) => h.targetId === "enemy")).length;
  assert.equal(hitsLater(fainted), 0);
  assert.ok(hitsLater(survived) >= 1);
  assert.match(fainted.steps[at]!.luck.at(-1)!, /% chance: Center faints/);
  // The next hit goes to a side.
  assert.ok(fainted.session.history.slice(at + 1).some((t) => t.perEnemy.some((h) => h.targetId === "enemy-2")));
  assert.ok(rotationSteps(fainted.session).some((s) => s.kind === "action" && s.selected.includes("faint:enemy:down")));
  // Fewer enemies on the field, so a move that hits all of them loses less to its spread.
  assert.equal(fainted.session.history[at]!.after.opponentsOnField, 2);
  assert.deepEqual(replayRotation(engine, rewindSession(fainted.session), rotationSteps(fainted.session)).session.enemies, fainted.session.enemies);
});
