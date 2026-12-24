// The Rotations tab: which rotations a leader has, what they need, and their damage at full investment.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { newBuild } from "../../src/lib/battle-builds";
import { maxSlot, playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { damageOf } from "../../src/lib/max-runs";
import { rotationBuildsFor, sameSetup } from "../../src/lib/rotation-builds";
import { clearVerdict, damagePerTicket, isNeutral, latestVersions, lineOf, onePerRotation, placeOfLine, rotationsForLeader, runNeeds, runsToClear, teamHasPairs, usesTeam, type EnemyFigure } from "../../src/lib/rotation-list";
import { readRecipe, recipeOf } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";

const kit = skip ? null : await testKit();
const RED = "084|0025|2", HILBERT = "067|0642", BLUE = "065|0145", BALL_GUY = "165|0101", KIERAN = "234|1019|2";
const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }, { slotNumber: 2, leaderName: "B", weaknessType: "Ice" }] } as unknown as GymChallenge;
const team = (id: string, pairs: string[], extra: Partial<TeamTemplate> = {}): TeamTemplate => ({ id, name: id, types: ["Grass"], challengeId: null, leaderSlot: null, purpose: "attack",
  slots: pairs.map((pairId) => ({ pairId, alternates: [] })) as TeamTemplate["slots"], estimates: {}, notes: "", ...extra });
const saved = (extra: Partial<SavedSimulation>): SavedSimulation => ({ id: "s", challengeId: "c", leaderSlot: 1, circuit: 4, teamId: null, memberId: null, pairIds: [BALL_GUY, KIERAN, RED], tickets: 1,
  name: "Mine", perEnemy: [], totalMax: 1, battlePlannerCommit: null, dataVersion: "", createdBy: "", createdAt: "", recipe: null, ...extra });
const enemy = (mean: number, maxHp: number | null, extra: Partial<EnemyFigure> = {}): EnemyFigure => ({ label: "", mean, full: mean, min: mean, p25: mean, maxHp, ...extra });

test("a team has a rotation's pairs in any order and through alternates", () => {
  const t = team("t", [RED, "x", "y"]);
  t.slots[1]!.alternates = [HILBERT]; t.slots[2]!.alternates = [HILBERT, BLUE];
  assert.equal(teamHasPairs(t, [BLUE, HILBERT, RED]), true);
  assert.equal(teamHasPairs(t, [HILBERT, RED, RED]), false);
  assert.equal(teamHasPairs(t, [RED, HILBERT]), false);
});

test("leaders get their own rotations, and the ones that do the same everywhere", () => {
  const grass = rotationsForLeader(challenge, 1, [team("conga", [KIERAN, BALL_GUY, RED])], [saved({})]);
  assert.deepEqual(grass.map((e) => e.name), ["Electric conga", "Grass conga", "Mine"]);
  assert.deepEqual(grass[0]!.runs.map((r) => r.label), ["First run", "Next runs"]);
  assert.ok(grass.slice(1).every((e) => e.runs[0]!.team?.id === "conga" && usesTeam(e, team("conga", [KIERAN, BALL_GUY, RED]))));
  assert.deepEqual(rotationsForLeader(challenge, 2, [], [saved({})]).map((e) => e.name), ["Electric conga", "Grass conga"]);
});

test("among all leaders a rotation for neutral damage stands where it is neutral, unless it does nothing there", () => {
  const weakness = (slot: number) => challenge.leaders[slot - 1]!.weaknessType;
  const [supereffective, neutral] = [1, 2].map((slot) => rotationsForLeader(challenge, slot, [], []).find((e) => e.name === "Grass conga")!);
  const own = rotationsForLeader(challenge, 1, [], [saved({})]).at(-1)!;
  const rows = (damage: number | null | undefined) => onePerRotation([{ entry: supereffective!, damage: 30 }, { entry: own, damage: 20 }, { entry: neutral!, damage }], weakness).map((r) => [r.entry.name, r.entry.slot]);
  assert.deepEqual(rows(10), [["Mine", 1], ["Grass conga", 2]]);
  assert.deepEqual(rows(0), [["Grass conga", 1], ["Mine", 1]]);
  assert.deepEqual([isNeutral(supereffective!, "Grass"), isNeutral(neutral!, "Ice"), isNeutral(own, "Ice")], [false, true, false]);
});

test("the builds a pair has in rotations, each once, and the gym's version of a known one", () => {
  const list = () => rotationBuildsFor(RED, []);
  assert.deepEqual(list().map((b) => b.rotations), [["Electric conga, first run", "Electric conga, next runs"], ["Grass conga, first run", "Grass conga, next runs"]]);
  assert.ok(list().every(({ build }) => build.pairId === RED && build.memberSlug === null && !build.isDefault && build.moveLevel === null && build.gridCellIds.length > 10));
  const cells = [...list()[1]!.build.gridCellIds].reverse(), luckySkillId = list()[1]!.build.luckySkillId;
  assert.equal(sameSetup(list()[1]!.build, { gridCellIds: cells, luckySkillId }), true);
  const builds = [{ pairId: RED, moveLevel: 5, gridCellIds: [1, 2], luckySkillId: 7 }];
  const edited = saved({ id: "e", recipe: { ...recipe("known:Grass conga, first run"), builds }, createdAt: at(1) }), mine = saved({ id: "m", recipe: { ...recipe(null), builds: [{ ...builds[0]!, gridCellIds: cells, luckySkillId }] }, createdAt: at(2) });
  assert.deepEqual(rotationBuildsFor(RED, [edited, mine]).map((b) => b.rotations), [["Electric conga, first run", "Electric conga, next runs"], ["Grass conga, first run"], ["Grass conga, next runs", "Mine"]]);
  // Kieran's grid is the player's own there.
  assert.deepEqual(rotationBuildsFor(KIERAN, []), []);
});

const recipe = (line?: string | null) => ({ enemySetup: {}, steps: [], builds: [], found: false, ...(line === undefined ? {} : { line }) });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 4, minute)).toISOString();

test("saving a rotation again replaces it, and a copy stands on its own", () => {
  const all = [saved({ id: "a", recipe: recipe(null), createdAt: at(1) }), saved({ id: "b", name: "Renamed", recipe: recipe("saved:a"), createdAt: at(3) }), saved({ id: "x", recipe: recipe(null), createdAt: at(2) })];
  const own = rotationsForLeader(challenge, 1, [], all).slice(2);
  assert.deepEqual(own.map((e) => [e.id, e.name, e.runs[0]!.saved!.id, e.runs[0]!.versions.length]), [["saved:a", "Renamed", "b", 2], ["saved:x", "Mine", "x", 1]]);
  assert.deepEqual(latestVersions(all).map((s) => s.id), ["b", "x"]);
  assert.deepEqual(placeOfLine(lineOf(all[1]!), 1), { id: "saved:a", slot: 1 });
});

test("an edited run of a known rotation shows inside it, under every leader it is for", () => {
  const first = "known:Electric conga, opener", pairIds = [BLUE, RED, HILBERT];
  const edit = saved({ id: "e", pairIds, tickets: 2, name: "Electric conga, first run", recipe: recipe(first), createdAt: at(5) });
  for (const slot of [1, 2]) {
    const [conga, ...rest] = rotationsForLeader(challenge, slot, [], [edit]);
    assert.deepEqual(conga!.runs.map((r) => [r.key, r.saved?.id, r.tickets]), [[first, "e", 2], ["known:Electric conga, next runs", undefined, 1]]);
    assert.ok(rest.every((e) => !e.id.startsWith("saved:")));
  }
  assert.deepEqual(placeOfLine(first, 2), { id: "known:Electric conga", slot: 2, run: first });
  // Saved before there were versions: told by its name and pairs. A copy of today under that name stays a copy.
  assert.equal(lineOf({ ...edit, recipe: recipe() }), first);
  assert.equal(lineOf({ ...edit, recipe: recipe(null) }), "saved:e");
  assert.equal(lineOf({ ...edit, recipe: recipe(), pairIds: [RED, HILBERT, KIERAN] }), "saved:e");
  assert.equal(lineOf({ ...edit, recipe: recipe(), name: "Electric conga, first run, own rows" }), "saved:e");
});

test("the gym's version of a known run is what gets played", { skip }, async () => {
  const original = await playAtMax(conga().runs[0]!, context(), kit!);
  const stored = readRecipe(JSON.parse(JSON.stringify({ ...recipeOf(original.session, {}, { line: "known:Grass conga, first run", rows: [2] }), steps: original.played.slice(0, 4) })))!;
  const run = rotationsForLeader(challenge, 1, [], [saved({ recipe: stored })]).find((e) => e.name === "Grass conga")!.runs[0]!;
  const edited = await playAtMax(run, context(), kit!);
  assert.deepEqual([edited.played.length, edited.rows, edited.steps.every((s) => s.status === "done")], [4, [2], true]);
  assert.ok(edited.total < original.total);
});

test("what a run needs is said in words", () => {
  assert.deepEqual(runNeeds({}, "Grass"), []);
  assert.deepEqual(runNeeds({ cheer: true, defenseRank: -6, rebuffRanks: 3, affected: true }, "Grass"),
    ["a cheer (+50% power)", "Def at −6 from an earlier run", "a −3 Grass rebuff from an earlier run", "a status condition or interference on the enemies"]);
  assert.deepEqual(runNeeds({ otherRebuffs: { 4: 2 } }, "Grass", true), ["a −2 Electric rebuff from the first run"]);
});

test("runs to clear follow the slowest enemy, and a chain repeats its last run", () => {
  assert.equal(runsToClear([[enemy(10, 10), enemy(5, 20)]]), 4);
  assert.equal(runsToClear([[enemy(10, 100)], [enemy(30, 100)]]), 4);
  assert.equal(runsToClear([[enemy(10, 10), enemy(0, 20)]]), null);
  assert.equal(runsToClear([[enemy(100, 50)], [enemy(1, 50)]]), 1);
  assert.equal(clearVerdict([[enemy(10, 10)]]).text, "Clears in one run");
  assert.equal(clearVerdict([[enemy(9.9, 10, { full: 11, min: 8, p25: 9 })]]).kind, "maybe");
  assert.equal(clearVerdict([[enemy(5, 10)]]).text, "About 2 runs to clear");
  assert.equal(clearVerdict([[enemy(0, 10)]]).text, "No damage here");
  assert.equal(clearVerdict([[enemy(5, null)]]).kind, "none");
  assert.equal(damagePerTicket([{ total: 30, tickets: 3 }, { total: 20, tickets: 1 }]), 15);
});

/* ---------- against the engine ---------- */
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300,
  weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
const battle = (circuit: number, scale: number) => ({ circuit, slot: 1, rule: null, units: [unit("center", 7_983_360 * scale), unit("sides", 3_991_680 * scale)] });
const context = (extra: Partial<MaxContext> = {}): MaxContext => ({ battles: [battle(4, 1), battle(9, 20)] as unknown as MaxContext["battles"], slot: 1, circuit: 4, leaderType: "Grass", cheer: false,
  ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 3, seconds: 150, syncBuff: 4 }], catalog: { byId: new Map() } as unknown as PairCatalog,
  access: { builds: [], memberIds: new Map(), mySlug: null, gearSets: [], teamGear: [], gearError: "" }, ...extra });
const conga = () => rotationsForLeader(challenge, 1, [], []).find((e) => e.name === "Grass conga")!;

test("a known rotation plays completely at full investment, and more with a cheer", { skip }, async () => {
  const [first, next] = conga().runs;
  const ctx = context({ circuit: 9 });
  const run = await playAtMax(first!, ctx, kit!);
  assert.ok(run.session.builds.every((b) => b.moveLevel === 5 && b.isEx && b.exRoleUnlocked && b.potential === 20));
  assert.ok(run.session.builds.some((b) => b.superawakeningLevel === 5));
  assert.ok(run.total > 5_000_000, String(run.total));
  assert.ok((await playAtMax(first!, { ...ctx, cheer: true }, kit!)).total > run.total * 1.1);
  const later = await playAtMax(next!, ctx, kit!);
  assert.ok(later.total > run.total);
  assert.equal(damageOf(conga(), (r) => (r.key === first!.key ? run : later)), (run.total + later.total) / 2);
  assert.equal(damageOf(conga(), (r) => (r.key === first!.key ? run : undefined)), undefined);
  assert.equal(damageOf(conga(), () => ({ error: "x" })), null);
});

test("a saved rotation keeps its steps through storage and is raised to full investment on another circuit", { skip }, async () => {
  const run = await playAtMax(conga().runs[0]!, context(), kit!);
  const stored = JSON.parse(JSON.stringify(recipeOf(run.session, { rebuffRanks: 1 }, { found: true })));
  const recipe = readRecipe(stored)!;
  assert.deepEqual(recipe.steps, JSON.parse(JSON.stringify(recipeOf(run.session, {}).steps)));
  assert.equal(recipe.found, true);
  assert.equal(readRecipe({ enemySetup: {} }), null);
  assert.equal(readRecipe({ ...stored, steps: [{ kind: "action" }] }), null);
  assert.equal(readRecipe(null), null);
  const source = rotationsForLeader(challenge, 1, [], [saved({ recipe })]).at(-1)!.runs[0]!;
  const again = await playAtMax(source, context({ circuit: 9 }), kit!);
  assert.equal(again.steps.filter((s) => s.status === "skipped").length, 0);
  assert.equal(again.enemySetup.rebuffRanks, 1);
  assert.equal(again.figures[0]!.maxHp, 7_983_360 * 20);
  await assert.rejects(playAtMax(source, context({ circuit: 5 }), kit!), /C5 has no enemy stats/);
});

test("a 5/5 rotation keeps its own grid; a lower one takes the gym's", { skip }, async () => {
  const gym = { ...newBuild(RED, null, "Gym"), isDefault: true, moveLevel: 3 as const, gridCellIds: [1, 2], luckySkillId: 7 };
  const own = { pairId: RED, gridCellIds: [3], luckySkillId: null, moveLevel: 5 };
  const access = { builds: [gym] };
  const build = async (...args: [typeof access | { builds: [] }, typeof own?]) => (await maxSlot(kit!, RED, "Red", ...args)).build;
  assert.deepEqual([(await build(access, own))!.gridCellIds, (await build(access, own))!.luckySkillId], [[3], 7]);
  const raised = (await build(access, { ...own, moveLevel: 3 }))!;
  assert.deepEqual([raised.gridCellIds, raised.moveLevel, raised.potential], [[1, 2], null, 20]);
  assert.deepEqual((await build({ builds: [] }, { ...own, moveLevel: 3 }))!.gridCellIds, [3]);
  assert.equal(await build({ builds: [] }), null);
});
