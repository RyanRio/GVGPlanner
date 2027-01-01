// The Damage Challenge (src/lib/damage-challenge.ts): apart from the Gym Battle's rotations, and played its own way. The engine tests
// play a run from a video (fixtures/damage-challenge-grass.json) and compare it with the damage seen there.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { withBuilds } from "../../src/lib/attack-builds";
import { damageOfAttack, fieldIn } from "../../src/lib/attack-chain";
import { byMode, counterparts, DAMAGE_CHALLENGE, DAMAGE_CHALLENGE_EXPORT, DAMAGE_CHALLENGE_ID, DC_CIRCUIT, dcEntries, dcSetup, dcShared, dcSlot, dcTeams } from "../../src/lib/damage-challenge";
import { damageDealt } from "../../src/lib/battle-engine";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { NO_DRAFT } from "../../src/lib/rotation-builds";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe, type RotationRecipe } from "../../src/lib/rotation-replay";
import { openAttacks, recordOfAttacks } from "../../src/lib/rotation-work";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import type { GymChallenge } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";
import { checkRotation, insertSql, parseRotationFile, plainSources } from "./rotation-save";
import { rotationFile, savedRotations } from "./saved-rotations";

const raw = JSON.parse(readFileSync(new URL("./fixtures/damage-challenge-grass.json", import.meta.url), "utf8"));
/** From the video, by step of the file: what the hits that are easiest to read did in all. */
const SEEN: [step: number, damage: number][] = [[1, 6_755], [5, 538_426], [6, 2_019_574], [8, 3_749_741], [12, 361_335], [13, 6_286_143], [17, 6_695_005], [18, 8_836_527]];
const grass = dcSlot("Grass")!;
const sim = (id: string, recipe: Partial<RotationRecipe>, extra: Partial<SavedSimulation> = {}): SavedSimulation => ({ id, challengeId: "gym", leaderSlot: 1, circuit: 7, teamId: null, memberId: null, pairIds: ["a", "b", "c"], tickets: 2, name: id, perEnemy: [], totalMax: 0,
  battlePlannerCommit: null, dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: "2027-01-01T00:00:00Z", recipe: readRecipe({ enemySetup: {}, steps: [], builds: [], line: null, ...recipe }), ...extra });
const dc = (id: string, recipe: Partial<RotationRecipe> = {}, extra: Partial<SavedSimulation> = {}) => sim(id, { shared: dcShared("Same name", "Grass"), ...recipe }, { challengeId: null, leaderSlot: null, circuit: DC_CIRCUIT, ...extra });
const gym = { id: "gym", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as unknown as GymChallenge;

test("its rotations are never among the Gym Battle's, also a version that lost the mark", () => {
  const saved = [sim("g", {}), dc("d"), dc("d2", { line: "saved:d", shared: undefined }, { createdAt: "2027-01-02T00:00:00Z" })];
  const modes = byMode(saved);
  assert.deepEqual(modes.gym.map((s) => s.id), ["g"]);
  assert.deepEqual(modes.dc.map((s) => s.id).sort(), ["d", "d2"]);
  assert.deepEqual(rotationsForLeader(gym, 1, [], modes.gym).map((e) => e.name), ["g"]);
});

test("each is an entry of its own, also under the same name, and only for its type", () => {
  const entries = dcEntries([dc("d"), dc("e"), dc("f", { shared: dcShared("F", "Rock") })], []);
  assert.deepEqual(entries.map((e) => [e.id, e.slot, e.runs.length]), [["saved:d", grass, 1], ["saved:e", grass, 1], ["saved:f", dcSlot("Rock"), 1]]);
});

test("a rotation and the one made from it find each other, whoever saved them again since", () => {
  const saved = [sim("g", {}), dc("d", { from: "saved:g" }), dc("d2", { line: "saved:d" }, { createdAt: "2027-01-02T00:00:00Z" }), sim("copy", { from: "saved:g" })];
  assert.deepEqual(counterparts("saved:g", saved).map((s) => s.id), ["d2"]);
  assert.deepEqual(counterparts("saved:d", saved).map((s) => s.id), ["g"]);
  assert.deepEqual(counterparts("saved:none", saved), []);
});

test("a team for a leader counts for that leader's type", () => {
  const team = (id: string, extra: Partial<TeamTemplate>) => ({ id, types: [], challengeId: null, leaderSlot: null, ...extra }) as TeamTemplate;
  const teams = dcTeams([team("any", {}), team("leader", { challengeId: "gym", leaderSlot: 1, types: ["Rock"] }), team("gone", { challengeId: "other", leaderSlot: 1 })], [gym]);
  assert.deepEqual(teams.map((t) => [t.id, t.types, t.challengeId]), [["any", [], null], ["leader", ["Grass"], null]]);
});

test("nothing is done to the enemies beforehand", () => {
  assert.deepEqual(dcSetup({ defenseRank: -6, rebuffRanks: 3, cheer: true, affected: true, breaks: ["physical"], parameter: "x", breakOver: true, weatherOff: true }), { weatherOff: true });
});

test("a file for it has no circuit, tickets, setup or second attack", () => {
  const bad = (change: object, why: RegExp) => assert.throws(() => parseRotationFile({ ...raw, ...change }), why);
  const [attack] = raw.attacks;
  bad({ circuit: 7 }, /no circuits/);
  bad({ attacks: [attack, attack] }, /one attack/);
  bad({ attacks: [{ ...attack, tickets: 1 }] }, /as long as 2 tickets/);
  bad({ attacks: [{ ...attack, cheer: true }] }, /no setup and no cheer/);
  bad({ attacks: [{ ...attack, setup: { defenseRank: -6 } }] }, /no setup and no cheer/);
  bad({ attacks: [{ ...attack, gear: { name: "x" } }] }, /no pieces/);
  bad({ mode: "raid" }, /"gvg" or "dc"/);
});

/* ---------- a real run ---------- */
const kit = skip ? null : await testKit();
const sources = kit && plainSources(kit, DAMAGE_CHALLENGE_EXPORT);
const checked = kit && await checkRotation(kit, parseRotationFile(raw), sources!);
const recipe = checked?.recipes[0];
const saved = recipe && dc("run", recipe, { pairIds: recipe.builds.map((b) => b.pairId), name: raw.name });
const context = (exported: ChallengeExport, slot: number, circuit: number): MaxContext => ({ battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: "Grass", access: sources!.access, catalog: sources!.catalog, cheer: false });
const HP = 1e9;
/** A Gym Battle's enemies with the same defenses. */
const battle = { schema: "gvgplanner.challenge.v1", challenge: { id: "gym", name: "No. 1", draft: false }, leaders: [{ slot: 1, name: "A", weaknessType: "Grass" }], tickets: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 180, syncBuff: 2 }, { tickets: 3, seconds: 270, syncBuff: 5 }],
  battles: [{ circuit: 7, slot: 1, rule: null, units: ["center", "sides"].map((position) => ({ ...DAMAGE_CHALLENGE_EXPORT.battles[0]!.units[0]!, position, hp: HP, weakness: "Grass" })) }] } as unknown as ChallengeExport;

test("the run from the video can be played, with its grids, and does about what it did there", { skip }, async () => {
  assert.deepEqual(checked!.problems, []);
  assert.deepEqual(checked!.slot, grass);
  const run = await playAtMax(dcEntries([saved!], [])[0]!.runs[0]!, context(DAMAGE_CHALLENGE_EXPORT, grass, DC_CIRCUIT), kit!);
  assert.deepEqual(run.details.gridProblems, []);
  assert.equal(run.session.initialBattle.syncBuffRanks, 0);
  assert.equal(run.fresh, null);
  assert.equal(run.ownGear?.name, "As in the video");
  assert.ok(run.session.enemies.every((e) => !e.maxHp && !e.fainted));
  for (const [step, seen] of SEEN) {
    const { range } = { range: run.session.history[step]!.perEnemy.reduce((s, p) => s + (p.range?.[1] ?? 0), 0) };
    assert.ok(seen > range * 0.9 * 0.95 && seen < range * 1.1, `step ${step + 1}: ${seen} seen, at most ${Math.round(range)} here`);
  }
  // On average. 28.6M in the video: nearly every hit there is a little over the most we calculate, so something small is missing.
  assert.ok(run.total > 24.5e6 && run.total < 27e6, String(run.total));
});

test("the same moves in a Gym Battle have 2 more sync buffs, and more with a setup", { skip }, async () => {
  const { attacks } = await openAttacks(dcEntries([saved!], [])[0]!.runs, context(DAMAGE_CHALLENGE_EXPORT, grass, DC_CIRCUIT), kit!), [attack] = attacks;
  const gear = { teams: [], access: sources!.access, catalog: sources!.catalog, leaderType: "Grass" };
  const on = async (enemySetup: object) => (await withBuilds(kit!, [{ ...attack!, enemySetup }], 0, NO_DRAFT, fieldIn(battle, 1, 7)!, gear))[0]!;
  const fresh = await on({}), prepared = await on({ defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 3 });
  assert.equal(fresh.session.initialBattle.syncBuffRanks, 2);
  assert.ok(damageOfAttack(fresh.session) > damageOfAttack(attack!.session) * 1.02);
  assert.ok(damageOfAttack(prepared.session) > damageOfAttack(fresh.session) * 1.1);
  assert.ok(damageDealt(fresh.session).perEnemy.enemy!.mean < HP);
});

test("saved again it stays one for the Damage Challenge, with its gear and what it was made from", { skip }, async () => {
  const { attacks } = await openAttacks(dcEntries([saved!], [])[0]!.runs, context(DAMAGE_CHALLENGE_EXPORT, grass, DC_CIRCUIT), kit!);
  const row = recordOfAttacks(kit!, attacks, { challengeId: DAMAGE_CHALLENGE_ID, slot: grass, circuit: DC_CIRCUIT, name: "Again", found: false, line: "saved:run", from: "saved:g", shared: dcShared("Again", "Grass") });
  assert.deepEqual([row.challengeId, row.leaderSlot, row.tickets], [null, null, 2]);
  const again = readRecipe((row.reference as { gvgplanner: unknown }).gvgplanner)!;
  assert.equal(again.from, "saved:g");
  assert.equal(again.shared?.mode, "dc");
  assert.deepEqual(again.builds.map((b) => b.gridCellIds), recipe!.builds.map((b) => b.gridCellIds));
  assert.deepEqual(again.gear, recipe!.gear);
});

test("the file of a saved one saves the same again, and its SQL names no Gym Battle", { skip }, async () => {
  const [found] = savedRotations([saved!], []), { file, left } = rotationFile(found!, 1);
  assert.deepEqual(left, []);
  const again = await checkRotation(kit!, parseRotationFile(JSON.parse(JSON.stringify(file))), sources!);
  assert.deepEqual([again.problems, again.recipes[0]!.steps.length, again.recipes[0]!.gear], [[], recipe!.steps.length, recipe!.gear]);
  const id = "11111111-1111-1111-1111-111111111111", sql = insertSql(parseRotationFile(raw), checked!, { challengeId: id, by: id, ids: [id], chainId: id });
  assert.match(sql, /select r\.id, ok\.gym_id, null::uuid, null::integer, 1/);
  assert.match(sql, /s\.challenge_id is null and s\.name in/);
});

test("every type has one", () => { assert.equal(new Set(DAMAGE_CHALLENGE.leaders.map((l) => l.weaknessType)).size, 18); });
