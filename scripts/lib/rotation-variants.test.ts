// Variants of a rotation: which belong together, their levels, and one made from another (src/lib/rotation-variants.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { pruneSelection } from "../../shared/sync-grid.mjs";
import type { AttackChain } from "../../src/lib/attack-chains-data";
import { newBuild } from "../../src/lib/battle-builds";
import type { MaxContext } from "../../src/lib/max-rotation";
import { draftRuns, keepDraft, readDraft } from "../../src/lib/rotation-drafts";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe } from "../../src/lib/rotation-replay";
import { depthsBelow, foldersWithVariants, levelsOf, levelText, putTogether, recipeAtLevels, takenOut, variantFor, variantGroups, variantLabels, variantName, withMadeLevels, type VariantRow } from "../../src/lib/rotation-variants";
import { openAttacks, recipeOfAttacks, recordOfAttacks } from "../../src/lib/rotation-work";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge, PairCatalog } from "../../src/types";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

const row = (rotation: string, variantOf: string): VariantRow => ({ rotation, variantOf });
const all = () => true;

test("those with the same first one are a group, also when it was deleted", () => {
  const rows = [row("b", "a"), row("c", "a"), row("x", "y")];
  assert.deepEqual(variantGroups(rows, all).of("c"), ["a", "b", "c"]);
  const without = variantGroups(rows, (id) => id !== "a" && id !== "y");
  assert.deepEqual([without.of("c"), without.keyOf("b"), without.of("x"), without.of("alone")], [["b", "c"], "a", ["x"], ["alone"]]);
  // Rows that point at each other don't hang it.
  assert.deepEqual(variantGroups([row("a", "b"), row("b", "a")], all).of("a").length > 0, true);
});

const apply = (rows: VariantRow[], { write = [], remove = [] }: { write?: VariantRow[]; remove?: string[] }) => [...rows.filter((r) => !remove.includes(r.rotation) && !write.some((w) => w.rotation === r.rotation)), ...write];

test("taking one out leaves the others together, and putting one in brings its own along", () => {
  const rows = [row("b", "a"), row("c", "a"), row("d", "a"), row("y", "x")];
  for (const id of ["a", "b"]) {
    const next = variantGroups(apply(rows, takenOut(rows, id)), all), rest = ["a", "b", "c", "d"].filter((x) => x !== id);
    assert.deepEqual([next.of(id), [...next.of("c")].sort()], [[id], rest]);
  }
  const next = variantGroups(apply(rows, { write: putTogether(variantGroups(rows, all), "x", "c") }), all);
  assert.deepEqual([...next.of("y")].sort(), ["a", "b", "c", "d", "x", "y"]);
  assert.equal(next.of("y")[0], "a");
  assert.deepEqual(putTogether(next, "x", "b"), []);
});

test("a variant is in the folders of the others", () => {
  const folder = { id: "f", name: "F", firstCircuit: null, lastCircuit: null, createdBy: null, guest: false, rotations: ["b", "z"] };
  assert.deepEqual(foldersWithVariants([folder], variantGroups([row("b", "a")], all))[0]!.rotations, ["b", "a", "z"]);
});

test("labels say the levels, the tickets where they differ, and a number where nothing does", () => {
  const v = (id: string, tickets: string, ...levels: (number | null)[]) => ({ id, tickets, levels: new Map(levels.map((l, i) => [String(i), l])) });
  assert.deepEqual([...variantLabels([v("a", "1", null, null, null), v("b", "1", 3, 3, 3), v("c", "1", 3, 5, 5), v("d", "1", 3, 3, 3)]).values()], ["Full", "3/5", "3 · 5 · 5", "3/5 (2)"]);
  assert.deepEqual([...variantLabels([v("a", "1-2", null), v("b", "1-2-2", 3), v("c", "3", 3)]).values()], ["Full · 1-2", "3/5 · 1-2-2", "3/5 · 3 tickets"]);
  assert.equal(levelText([null, null]), null);
  assert.deepEqual([variantName("Conga", [3, 3, 3]), variantName("Conga · 3/5", [2, 3, 5]), variantName("Conga · 2 · 3 · 5", [3, 3, 3]), variantName("x".repeat(90), [3, 3]).length], ["Conga · 3/5", "Conga · 2 · 3 · 5", "Conga · 3/5", 80]);
});

test("whom their levels hold back, by depth of investment", () => {
  const p = (name: string, levels: number[], total: number, skipped = 0) => ({ name, levels, total, skipped });
  const depths = depthsBelow([p("A", [3, 3, 5], 40), p("B", [3, 3, 9], 95, 1), p("C", [5, 5, 5], 20), p("D", [4, 5, 5], 95), p("E", [3, 5, 5], 60), p("F", [4, 5, 5], 50)], [5, 5, 5], 100);
  // C lacks gear, not levels; D does nearly as much.
  assert.deepEqual(depths.map((d) => [d.levels, d.names, Math.round(d.share * 100), d.skipped]), [[[4, 5, 5], ["F"], 50, 0], [[3, 3, 5], ["A", "B", "E"], 65, 1]]);
  const made = (id: string, ...levels: (number | null)[]) => ({ id, levels: new Map(levels.map((l, i) => ["abc"[i]!, l])) });
  const variants = [made("full", null, null, null), made("low", 2, 2, 2), made("3", 3, 3, 3), made("4", 4, 4, 4)];
  assert.deepEqual([variantFor(variants, { a: 3, b: 3, c: 5 })?.id, variantFor(variants, { a: 1, b: 5, c: 5 })], ["3", null]);
});

test("grouped rotations from before variants are played at the levels they were made for", () => {
  const sim = (id: string, moveLevel: number) => ({ id, createdAt: "2026-12-30", recipe: { steps: [], enemySetup: {}, found: false, line: null, builds: ["x", "y", "z"].map((pairId) => ({ pairId, moveLevel, gridCellIds: [1], luckySkillId: null })) } }) as unknown as SavedSimulation;
  const saved = [sim("a", 5), sim("b", 3), sim("other", 3), sim("part", 3), sim("listed", 3)];
  const chain = { id: "k", attempts: [{ id: "1", play: { rotation: "saved:part", part: true } }, { id: "2", play: { rotation: "saved:listed" } }] } as unknown as AttackChain;
  const next = withMadeLevels(saved, [chain], [row("saved:b", "saved:a"), row("chain:k", "chain:none")]);
  assert.deepEqual(next.saved.map((s) => levelText([...levelsOf([s.recipe!]).values()])), [null, "3/5", null, "3/5", null]);
  assert.equal(next.saved[2], saved[2]);
});

const challenge = { id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as unknown as GymChallenge;
const unit = (position: string, hp: number) => ({ position, hp, attack: 300, defense: 120, specialAttack: 300, specialDefense: 120, speed: 300, weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });

test("a variant is played, kept and saved at its levels with its own grids", { skip }, async () => {
  const kit = await testKit(), run = rotationsForLeader(challenge, 1, [], starterRotations()).find((e) => e.name === "Grass conga")!.runs[0]!, ids = [...run.pairIds];
  // The gym's own build must not replace the variant's grid.
  const context = { battles: [{ circuit: 4, slot: 1, rule: null, units: [unit("center", 4e9), unit("sides", 2e9)] }], slot: 1, circuit: 4, ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 2, seconds: 120, syncBuff: 2 }, { tickets: 3, seconds: 150, syncBuff: 5 }], leaderType: "Grass", cheer: false,
    access: { builds: ids.map((id) => ({ ...newBuild(id, null, "Gym"), isDefault: true })), gearSets: [], teamGear: [] }, catalog: { byId: new Map() } as unknown as PairCatalog } as unknown as MaxContext;
  const full = await openAttacks([run], context, kit), pairs = new Map(full.attacks[0]!.session.builds.map((b) => [b.pair.trackerPairId, b.pair]));
  const recipe = recipeAtLevels(recipeOfAttacks(kit, full.attacks, { found: false }).recipe, Object.fromEntries(ids.map((id) => [id, 3])), (id) => pairs.get(id) as never);
  for (const b of recipe.builds) assert.deepEqual(b.gridCellIds, pruneSelection(pairs.get(b.pairId) as never, b.gridCellIds, 3).selection);
  const data = new Map<string, string>(), store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), key: (i: number) => [...data.keys()][i] ?? null, get length() { return data.size; } };
  keepDraft("c", null, { name: "X", slot: 1, circuit: 4, tickets: run.tickets, teamId: null, recipe, at: 0, opponentCount: 3, base: null, asNew: true, variantOf: run.key }, store);
  const draft = readDraft("c", null, store)!;
  assert.equal(draft.variantOf, run.key);
  const { attacks } = await openAttacks(draftRuns(draft, []), context, kit), [variant] = attacks;
  assert.deepEqual(variant!.session.builds.map((b) => [b.moveLevel, b.superawakeningLevel ?? 0, b.isEx]), ids.map(() => [3, 0, true]));
  assert.deepEqual(variant!.session.builds.map((b) => [...b.selectedGridCellIds]), recipe.builds.map((b) => b.gridCellIds));
  // Every step stays, also those that don't work at 3/5.
  assert.equal(variant!.plan.length, full.attacks[0]!.plan.length);
  const record = recordOfAttacks(kit, attacks, { challengeId: "c", slot: 1, circuit: 4, name: "X · 3/5", found: false, line: null, shared: null }), stored = readRecipe(JSON.parse(JSON.stringify((record.reference as { gvgplanner: unknown }).gvgplanner)))!;
  assert.deepEqual(stored.builds.map((b) => b.at), [3, 3, 3]);
  assert.equal(readRecipe({ ...stored, builds: stored.builds.map((b) => ({ ...b, at: 77 })) })!.builds[0]!.at, undefined);
});
