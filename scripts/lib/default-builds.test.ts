// Default gym builds: which pairs need one, and the grid they get.   npm.cmd run test:default-builds
import assert from "node:assert/strict";
import test from "node:test";
import { loadKit } from "../../bot/src/ideal-kit.mjs";
import { defaultBuildKind, defaultGrid, defaultGymBuild } from "../../shared/default-grid.mjs";
import { pruneSelection, validateGrid } from "../../shared/sync-grid.mjs";
import { buildProblems, newBuild, type MemberBuild } from "../../src/lib/battle-builds.ts";
import { catalogCategory, makeDefaultBuilds, pairsNeedingBuild } from "../../src/lib/default-builds.ts";
import { toolFromUrl } from "../../src/lib/tool-link.ts";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog.ts";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const build = (over: Partial<MemberBuild>): MemberBuild => ({ ...newBuild("a", null), ...over });
const team = (...pairIds: string[]) => ({ slots: pairIds.map((pairId) => ({ pairId, alternates: [] as string[] })) });

test("a pair needs a default build unless the gym has one with a grid; alternates count, members' builds don't", () => {
  const teams = [{ slots: [{ pairId: "a", alternates: ["b"] }, { pairId: "c", alternates: [] }] }, team("a", "d", "")];
  assert.deepEqual(pairsNeedingBuild(teams, []), ["a", "b", "c", "d"]);
  const builds = [build({ pairId: "a", gridCellIds: [1] }), build({ pairId: "b", memberSlug: "ann", gridCellIds: [1] }), build({ pairId: "c" }), build({ pairId: "d", name: "Default build" })];
  assert.deepEqual(pairsNeedingBuild(teams, builds), ["b", "c"]);
});

test("the Pair Catalog says whether a pair attacks", () => {
  const entry = (pairId: string, usefulType: string, damageCategory: string) => ({ pairId, usefulType, damageCategory, notes: "" }) as TypePairEntry;
  const entries = [entry("a", "Fire", "sub_dps"), entry("a", "Off-type", "special"), entry("b", "Cheer", "sub_dps")];
  assert.deepEqual(["a", "b", "c"].map((id) => catalogCategory(entries, id)), ["special", "sub_dps", null]);
});

test("saves each grid as a gym build and leaves an existing default in place", async () => {
  class FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    postMessage(queries: { pairId: string }[]) {
      for (const { pairId } of queries) queueMicrotask(() => this.onmessage?.({ data: { pairId, grid: pairId === "x" ? null : { cellIds: [7], kind: "damage", attacks: ["Sync"] } } }));
    }
    terminate() {}
  }
  const real = globalThis.Worker;
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  try {
    const saved: MemberBuild[] = [], progress: number[] = [];
    const without = await makeDefaultBuilds(["a", "x", "b"], [], [build({ pairId: "a", isDefault: true })], async (b) => { saved.push(b); }, (n) => progress.push(n));
    assert.deepEqual(without, ["x"]);
    assert.deepEqual(saved.map((b) => [b.pairId, b.memberSlug, b.isDefault, b.moveLevel, b.isEx, b.potential]), [["a", null, false, null, null, 20], ["b", null, true, null, null, 20]]);
    assert.deepEqual(progress, [1, 2, 3]);
    await assert.rejects(makeDefaultBuilds(["a"], [], [], async () => { throw new Error("refused"); }, () => {}), /refused/);
  } finally { globalThis.Worker = real; }
});

test("grids are full, legal at every move level, and beat an empty one", { skip: !findBattlePlannerRoot() && "no BattlePlanner checkout" }, async () => {
  const kit = await loadKit(findBattlePlannerRoot()!);
  const pair = (id: string) => kit.pairs.find((p: { trackerPairId: string }) => p.trackerPairId === id);
  // Sabi & Rhyperior (attacker) and Red (1996) & Pikachu, whose grid has free cells away from the center.
  for (const id of ["247|0464", "084|0025|2"]) {
    const p = pair(id), grid = defaultGrid(kit, p);
    assert.equal(grid.kind, "damage");
    const check = validateGrid(p, grid.cellIds, 5);
    assert.deepEqual(check.errors, []);
    assert.ok(check.energy >= 68, `${id} uses ${check.energy} of 70 energy`);
    for (const ml of [1, 2, 3, 4]) assert.ok(validateGrid(p, pruneSelection(p, grid.cellIds, ml).selection, ml).valid);
    // Most valuable first: at move level 3 (66 energy) nearly everything stays.
    assert.ok(pruneSelection(p, grid.cellIds, 3).selection.length >= grid.cellIds.length - 2);
    assert.deepEqual(buildProblems(defaultGymBuild(id, grid) as MemberBuild), []);
  }
  const support = kit.pairs.find((p: { roleId: number; grid: unknown[]; trackerPairId: string }) => p.roleId === 2 && p.grid.length && p.trackerPairId);
  assert.equal(defaultBuildKind(support), "support");
  assert.equal(defaultBuildKind(support, "special"), "damage");
  assert.ok(validateGrid(support, defaultGrid(kit, support).cellIds, 5).energy >= 66);
});

test("tool links", () => {
  assert.equal(toolFromUrl("?plan=x&tool=simulator&rotation=1"), "simulator");
  assert.equal(toolFromUrl("?tool=other"), null);
});
