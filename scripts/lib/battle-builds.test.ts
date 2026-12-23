import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOwners, buildProblems, buildSummary, copyBuild, defaultBuildFor, newBuild, resolveBuild, rosterProgress, type MemberBuild } from "../../src/lib/battle-builds.ts";

const roster = (rawValue: string, syncLevel: number, isEx: boolean) => ({ rawValue, syncLevel, isEx });

test("roster progress: tracker levels 6-10 are move level 5 plus superawakening, EX role from the tracker value", () => {
  assert.deepEqual(rosterProgress(roster("2|0|5|0|0", 3, false)), { trackerLevel: 3, moveLevel: 3, superawakening: 0, isEx: false, exRoleUnlocked: false });
  assert.deepEqual(rosterProgress(roster("7|1|5|0|1", 5, true)), { trackerLevel: 8, moveLevel: 5, superawakening: 3, isEx: true, exRoleUnlocked: true });
  assert.equal(rosterProgress(roster("4|0|5|0|1", 5, false)).exRoleUnlocked, false);
});

test("resolve: saved values win, empty values follow the roster, and every default is an assumption", () => {
  const b: MemberBuild = { ...newBuild("p", "ann", "Crit"), gridCellIds: [1, 2], luckySkillId: 13010603, superawakening: 1 };
  const r = resolveBuild("Pair", roster("6|1|5|0|1", 5, true), b);
  assert.deepEqual(r.settings, { moveLevel: 5, isEx: true, exRoleUnlocked: true, superawakening: 1, potential: 20, level: 200, luckySkillId: 13010603, gridCellIds: [1, 2],
    gear: { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 } });
  assert.equal(r.sources.superawakening, "build");
  assert.equal(r.sources.moveLevel, "roster");
  assert.match(r.assumptions.join("\n"), /move level, EX, EX role from the imported roster \(tracker level 7 = move level 5 \+ superawakening 2\)/);

  const bare = resolveBuild("Pair", roster("4|0|5|0|0", 5, false), null);
  assert.match(bare.assumptions.join("\n"), /no saved build — level 200, potential 0, no grid, no lucky skill, no gear/);
  assert.throws(() => resolveBuild("Pair", null, null), /not on the roster, so the build must set its move level/);
  const hypothetical = resolveBuild("Pair", null, { ...newBuild("p", null), moveLevel: 5, isEx: false, superawakening: 0 });
  assert.equal(hypothetical.settings.exRoleUnlocked, false);
  // EX needs 20/20 first, so an EX pair has it even when an older build says otherwise; without EX the build's own number counts.
  const old = { ...newBuild("p", "ann"), potential: 0 };
  assert.equal(resolveBuild("Pair", roster("4|0|5|0|1", 5, true), old).settings.potential, 20);
  assert.equal(resolveBuild("Pair", roster("4|0|5|0|0", 5, false), old).settings.potential, 0);
});

test("copy keeps grid/lucky/gear and hands progress back to the new owner's roster", () => {
  const source: MemberBuild = { ...newBuild("p", "ann", "Max grid"), moveLevel: 5, isEx: true, exRoleUnlocked: true, superawakening: 4, gridCellIds: [3], luckySkillId: 1, isDefault: true };
  const copy = copyBuild(source, "bob", "Ann");
  assert.notEqual(copy.id, source.id);
  assert.deepEqual([copy.memberSlug, copy.copiedFromId, copy.isDefault, copy.name], ["bob", source.id, false, "Max grid (from Ann)"]);
  assert.deepEqual([copy.moveLevel, copy.isEx, copy.exRoleUnlocked, copy.superawakening], [null, null, null, null]);
  assert.deepEqual(copy.gridCellIds, [3]);
  copy.gridCellIds.push(9);
  assert.deepEqual(source.gridCellIds, [3]);
  assert.equal(copyBuild(source, "bob", "Ann", true).superawakening, 4);
});

test("default build: member's default, else their newest, else the gym standard default", () => {
  const b = (over: Partial<MemberBuild>): MemberBuild => ({ ...newBuild("p", "ann"), ...over });
  const builds = [b({ id: "old", updatedAt: "2026-01-01" }), b({ id: "new", updatedAt: "2026-02-01" }), b({ id: "std", memberSlug: null, isDefault: true }), b({ id: "bobs", memberSlug: "bob" })];
  assert.equal(defaultBuildFor(builds, "ann", "p")?.id, "new");
  assert.equal(defaultBuildFor([...builds, b({ id: "fav", isDefault: true })], "ann", "p")?.id, "fav");
  assert.equal(defaultBuildFor(builds, "cat", "p")?.id, "std");
  assert.equal(defaultBuildFor(builds, null, "q"), null);
  assert.deepEqual(buildOwners(builds, "p"), ["ann", "bob"]);
});

test("summary and validation", () => {
  assert.equal(buildSummary(newBuild("p", "ann")), "roster progress · no grid");
  assert.equal(buildSummary({ ...newBuild("p", "ann"), moveLevel: 5, isEx: true, exRoleUnlocked: true, superawakening: 2, gridCellIds: [1, 2], luckySkillId: 3 }), "5/5 EX R SA 2 · 2 grid cells · lucky skill");
  assert.deepEqual(buildProblems(newBuild("p", "ann")), []);
  assert.equal(buildProblems({ ...newBuild("p", "ann"), name: " ", isEx: false, exRoleUnlocked: true, potential: 25 }).length, 3);
});

test("gear: a build's manual numbers are labelled; a gear set replaces them", () => {
  const b: MemberBuild = { ...newBuild("p", "ann", "Crit"), gear: { attack: 40, specialAttack: 0, moveDamagePercent: 10, syncDamagePercent: 0 } };
  const manual = resolveBuild("Pair", roster("4|0|5|0|0", 5, false), b);
  assert.match(manual.assumptions.join("\n"), /Pair: gear from build "Crit" manual numbers \(Atk \+40 · Sp\. Atk \+0 · Move dmg 10% · Sync dmg 0%\), no gear set\./);
  const none = resolveBuild("Pair", roster("4|0|5|0|0", 5, false), newBuild("p", "ann", "Bare"));
  assert.match(none.assumptions.join("\n"), /no gear \(build "Bare" has no manual gear numbers and no gear set applies\)/);
  const withSet = resolveBuild("Pair", roster("4|0|5|0|0", 5, false), b, { gearSet: true });
  assert.doesNotMatch(withSet.assumptions.join("\n"), /gear/);
  assert.doesNotMatch(resolveBuild("Pair", roster("4|0|5|0|0", 5, false), null, { gearSet: true }).assumptions.join("\n"), /no gear/);
});
