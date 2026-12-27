// The rotation window's data: a rotation opened, changed, kept unsaved, saved and opened again (src/lib/rotation-work.ts, rotation-drafts.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { ExportUnit } from "../../shared/challenge-export.mjs";
import { gymGearSet } from "../../shared/gear-sets.mjs";
import { pruneSelection } from "../../shared/sync-grid.mjs";
import { withBuilds } from "../../src/lib/attack-builds";
import { damageOfAttack, fieldIn } from "../../src/lib/attack-chain";
import { newBuild } from "../../src/lib/battle-builds";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { NO_DRAFT } from "../../src/lib/rotation-builds";
import { draftLines, draftRuns, dropDraft, keepDraft, readDraft, type StoredDraft } from "../../src/lib/rotation-drafts";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe, replayRotation, rewindSession, rotationSteps, type RotationStep } from "../../src/lib/rotation-replay";
import { openAttacks, planAfter, recipeOfAttacks, recordOfAttacks, settledPlan, stepsLeftOver, viewOf } from "../../src/lib/rotation-work";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

const kit = skip ? null : await testKit();
const RED = "084|0025|2";
const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as unknown as GymChallenge;
const conga = () => rotationsForLeader(challenge, 1, [], starterRotations()).find((e) => e.name === "Grass conga")!.runs[0]!;
const unit = (position: "center" | "sides", hp: number): ExportUnit => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300, weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
const battles = ([[4, 4_000_000_000], [1, 3_000_000]] as const).map(([circuit, hp]) => ({ circuit, slot: 1, rule: null, units: [unit("center", hp), unit("sides", hp / 2)] })) as unknown as MaxContext["battles"];
const context = (circuit = 4, builds: ReturnType<typeof newBuild>[] = []): MaxContext => ({ battles, slot: 1, circuit, ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }], leaderType: "Grass", cheer: false,
  access: { builds, gearSets: [], teamGear: [] } as never, catalog: { byId: new Map() } as unknown as PairCatalog });
const field = (circuit: number) => fieldIn({ battles, tickets: context().ticketTable } as never, 1, circuit)!;
const gearing = { teams: [], access: context().access, catalog: context().catalog, leaderType: "Grass" };
const where = { challengeId: "c", slot: 1, circuit: 4, name: "X", found: false, line: null, shared: null };
const stored = (record: ReturnType<typeof recordOfAttacks>) => readRecipe(JSON.parse(JSON.stringify((record.reference as { gvgplanner: unknown }).gvgplanner)))!;
const opened = (runs: Parameters<typeof openAttacks>[0], on: MaxContext) => openAttacks(runs, on, kit!);
const labels = (steps: readonly RotationStep[]) => steps.map((s) => s.label);

test("steps that weren't played keep their place behind what came before them", () => {
  const step = (label: string) => ({ label } as RotationStep), played = (turn: number | null, over = false) => ({ turn, over, status: turn === null ? "skipped" as const : "done" as const });
  // The sync came one move late, a move wasn't possible, and the last one wasn't needed.
  const { plan, turns } = settledPlan(["a", "sync", "b", "no", "c", "over"].map(step), [played(0), played(2), played(1), played(null), played(3), played(null, true)]);
  assert.deepEqual([labels(plan), turns], [["a", "b", "sync", "no", "c", "over"], [0, 1, 2, null, 3, null]]);
});

test("a rotation looked at on an easier circuit keeps the steps it doesn't need there, also when it is changed and saved", { skip }, async () => {
  const [full] = (await opened([conga()], context(4))).attacks, { attacks: [easy] } = await opened([conga()], context(1));
  const all = full!.plan.length, needed = easy!.session.history.length;
  assert.deepEqual([full!.session.history.length, needed < all, easy!.plan.length], [all, true, all]);
  assert.equal(stepsLeftOver(kit!, easy!).length, all - needed);
  const view = viewOf(kit!, easy!);
  assert.deepEqual([view.steps.filter((s) => s.over).length, view.played.length], [all - needed, all]);
  // Back on the harder one it is the same battle.
  const [back] = await withBuilds(kit!, [easy!], 0, NO_DRAFT, field(4), gearing);
  assert.equal(Math.round(damageOfAttack(back!.session)), Math.round(damageOfAttack(full!.session)));
  // A note on the first step there.
  const steps = rotationSteps(easy!.session).map((s, i) => (i ? s : { ...s, note: "wait" })), next = [...steps, ...stepsLeftOver(kit!, easy!)];
  const again = replayRotation(kit!.engine, rewindSession(easy!.session), next), plan = planAfter(again.session, next, again.steps);
  const recipe = stored(recordOfAttacks(kit!, [{ ...easy!, session: again.session, plan }], where));
  assert.deepEqual([labels(recipe.steps), recipe.steps[0]!.note], [labels(full!.plan), "wait"]);
});

test("rows set by hand go through the window and back", { skip }, async () => {
  const { attacks: [own] } = await opened([conga()], context(1)), rows = [2];
  assert.ok(own!.session.history.length > 2);
  assert.deepEqual(viewOf(kit!, { ...own!, rows }).rows, rows);
  const recipe = stored(recordOfAttacks(kit!, [{ ...own!, rows }], where));
  assert.deepEqual(recipe.rows, rows);
  const source = conga(), { attacks: [again] } = await opened([{ ...source, saved: { ...source.saved, recipe } }], context(4));
  assert.deepEqual(again!.rows, rows);
});

test("other builds and gear are saved with every step, and what is saved plays the same", { skip }, async () => {
  const source = conga(), before = await opened([source], context()), own = before.attacks[0]!.session.builds.find((b) => b.pair.trackerPairId === RED)!;
  const draft = { builds: { [RED]: { gridCellIds: pruneSelection(own.pair as never, own.selectedGridCellIds, 1).selection, luckySkillId: 7 } }, gear: { name: "Test", slots: gymGearSet(5, "sync")!.slots } };
  const attacks = await withBuilds(kit!, before.attacks, 0, draft, field(4), gearing);
  assert.notEqual(damageOfAttack(attacks[0]!.session), damageOfAttack(before.attacks[0]!.session));
  const recipe = stored(recordOfAttacks(kit!, attacks, { ...where, line: source.key, shared: source.shared }));
  assert.deepEqual([labels(recipe.steps), recipe.gear, recipe.line, recipe.shared], [labels(before.attacks[0]!.plan), draft.gear, source.key, source.shared]);
  assert.deepEqual(recipe.builds.find((b) => b.pairId === RED), { pairId: RED, moveLevel: 5, ...draft.builds[RED] });
  const again = await playAtMax({ ...source, saved: { ...source.saved, recipe } }, context(4, [{ ...newBuild(RED, null, "Gym"), isDefault: true, gridCellIds: [...own.selectedGridCellIds], luckySkillId: 1 }]), kit!);
  assert.equal(Math.round(again.total), Math.round(damageOfAttack(attacks[0]!.session)));
  // Back to the team's default gear.
  const plain = await withBuilds(kit!, attacks, 0, { builds: {}, gear: null }, field(4), gearing);
  assert.equal("gear" in stored(recordOfAttacks(kit!, plain, where)), false);
});

test("a pair on the gym's default build stays on it until its build is changed", { skip }, async () => {
  const source = conga(), recipe = { ...source.saved.recipe!, builds: source.saved.recipe!.builds.filter((b) => b.pairId !== RED) }, gym = { ...newBuild(RED, null, "Gym"), isDefault: true, gridCellIds: [1], luckySkillId: 7 };
  const { attacks } = await opened([{ ...source, saved: { ...source.saved, recipe } }], context(4, [gym]));
  assert.deepEqual(Object.keys(attacks[0]!.followsGym!), [RED]);
  const cells = (list: typeof attacks) => recipeOfAttacks(kit!, list, { found: false }).recipe.builds.find((b) => b.pairId === RED)!.gridCellIds;
  assert.deepEqual(cells(attacks), []);
  assert.deepEqual(cells(await withBuilds(kit!, attacks, 0, { builds: { [RED]: { gridCellIds: [1], luckySkillId: 8 } } }, field(4), gearing)), [1]);
});

test("unsaved changes are kept per rotation and open as they were, chains included", { skip }, async () => {
  const items = new Map<string, string>(), store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } };
  const { attacks: [one] } = await opened([conga()], context()), attacks = [one!, { ...one!, tickets: 2 as const, enemySetup: {} }];
  const [first, second] = await withBuilds(kit!, attacks, 0, NO_DRAFT, field(4), gearing);
  const draft: StoredDraft = { name: "Mine · 1-2", slot: 1, circuit: 4, tickets: first!.tickets, teamId: null, recipe: recipeOfAttacks(kit!, [first!, second!], { found: false }).recipe, at: 1, opponentCount: 3, base: "r1", asNew: true };
  assert.equal(keepDraft("c", "saved:r1", draft, store), true);
  keepDraft("other", null, draft, store);
  assert.deepEqual([[...draftLines("c", store)], [...draftLines("other", store)]], [["saved:r1"], [null]]);
  const read = readDraft("c", "saved:r1", store)!;
  assert.deepEqual([read.name, read.at, read.base, read.asNew], [draft.name, 1, "r1", true]);
  const again = await opened(draftRuns(read, []), context());
  assert.deepEqual(again.attacks.map((a) => [a.tickets, Math.round(damageOfAttack(a.session))]), [first!, second!].map((a) => [a.tickets, Math.round(damageOfAttack(a.session))]));
  items.set("gvgplanner.rotation-draft.c.new", "{broken");
  assert.equal(readDraft("c", null, store), null);
  dropDraft("c", "saved:r1", store);
  assert.equal(readDraft("c", "saved:r1", store), null);
  assert.equal(keepDraft("c", null, draft, { ...store, setItem: () => { throw new Error("full"); } }), false);
});
