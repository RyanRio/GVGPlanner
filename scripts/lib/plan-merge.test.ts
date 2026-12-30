// Two people working on one plan (src/lib/plan-merge.ts).   npm.cmd run test:battle-plan
import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, emptyStrategy, type BattleAttempt, type BattlePlan, type BattleReport, type ChallengeStrategy } from "../../src/lib/battle-plan";
import { mergePlans, stillDiffers, takeTheirs, withReported } from "../../src/lib/plan-merge";

const attempt = (id: string, memberId = "ash"): BattleAttempt => ({ id, memberId, purpose: "attack", tickets: 1, day: null, team: [], notes: "" });
const cell = (leaderSlot: number, circuit: number, ...ids: string[]) => ({ leaderSlot, circuit, overridden: false, notes: "", attempts: ids.map((id) => attempt(id)) });
const plan = (version: number, cells: BattlePlan["cells"], more: Partial<BattlePlan> = {}): BattlePlan => ({ ...emptyBattlePlan(), version, cells, ...more });
const report = (attemptId: string, circuit = 1, status = "completed") => ({ id: `r-${attemptId}`, attemptId, leaderSlot: 1, circuit, status }) as BattleReport;
const strategy = (more: Partial<ChallengeStrategy>) => ({ strategy: { ...emptyStrategy(), ...more } });
const at = (p: BattlePlan, slot: number, circuit: number) => p.cells.find((c) => c.leaderSlot === slot && c.circuit === circuit)?.attempts.map((a) => a.id);

const base = plan(1, [cell(1, 1, "a"), cell(2, 1, "b")]);

test("battles that only one of two people changed go together", () => {
  const { plan: merged, conflicts } = mergePlans(base, plan(1, [cell(1, 1, "a"), cell(2, 1, "b", "mine")]), plan(2, [cell(1, 1, "a", "theirs"), cell(2, 1, "b"), cell(3, 1, "new")]), []);
  assert.deepEqual(conflicts, []);
  assert.equal(merged.version, 2);
  assert.deepEqual([at(merged, 1, 1), at(merged, 2, 1), at(merged, 3, 1)], [["a", "theirs"], ["b", "mine"], ["new"]]);
});

test("a battle that one emptied stays empty, and one that both changed keeps mine until theirs is taken", () => {
  const theirs = plan(2, [cell(1, 1, "a", "theirs")]), { plan: merged, conflicts } = mergePlans(base, plan(1, [cell(1, 1, "mine"), cell(2, 1, "b")]), theirs, []);
  assert.equal(at(merged, 2, 1), undefined);
  assert.deepEqual(at(merged, 1, 1), ["mine"]);
  assert.deepEqual(conflicts, [{ slot: 1, circuit: 1 }]);
  assert.ok(stillDiffers(merged, theirs, conflicts[0]!));
  const taken = takeTheirs(merged, theirs, conflicts[0]!);
  assert.deepEqual(at(taken, 1, 1), ["a", "theirs"]);
  assert.ok(!stillDiffers(taken, theirs, conflicts[0]!));
});

test("the same change made twice, with its keys in another order, is no conflict and no draft", () => {
  const theirs = plan(2, [cell(1, 1, "x"), cell(2, 1, "b")]), mine = plan(1, [cell(2, 1, "b"), { attempts: [attempt("x")], notes: "", overridden: false, circuit: 1, leaderSlot: 1 }]);
  const { plan: merged, conflicts } = mergePlans(base, mine, theirs, []);
  assert.deepEqual(conflicts, []);
  assert.equal(merged, theirs);
});

test("an attack reported in the meantime stays at its place in the battle that was planned again", () => {
  const saved = plan(1, [cell(1, 1, "a", "b", "c")]);
  const { plan: merged, conflicts } = mergePlans(saved, plan(1, [cell(1, 1, "new")]), saved, [report("b")]);
  assert.deepEqual(at(merged, 1, 1), ["new", "b"]);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(at(mergePlans(saved, plan(1, []), saved, [report("b")]).plan, 1, 1), ["a", "b"], "nothing else can stand before it");
  assert.deepEqual(at(mergePlans(saved, plan(1, []), saved, [report("b", 1, "void")]).plan, 1, 1), undefined);
  // Edited here, but the report was made with what was saved.
  assert.equal(withReported([{ ...attempt("a"), tickets: 3 }], [attempt("a")], new Set(["a"]))[0]!.tickets, 1);
});

test("settings, roles and lineup go together one by one", () => {
  const role = (id: string, notes = "") => ({ id, leaderSlot: 1, memberId: "ash", role: "attack" as const, ticketBudget: null, conditional: false, pairIds: [], notes });
  const from = plan(1, [], strategy({ allocations: [role("1"), role("2")], playerAttacksPerDay: { ash: 2 }, dayOneMemberIds: ["ash"] }));
  const mine = plan(1, [], { ...strategy({ allocations: [role("1", "mine"), role("2")], playerAttacksPerDay: { ash: 2, birch: 1 }, dayOneMemberIds: ["ash", "birch"], goalCircuit: 9 }), startAt: "2027-02-03T06:00:00Z" });
  const theirs = plan(2, [], { ...strategy({ allocations: [role("1"), role("3")], playerAttacksPerDay: { ash: 5 }, dayOneMemberIds: [], goalCircuit: 8 }), circuitCount: 20 });
  const { plan: merged, conflicts } = mergePlans(from, mine, theirs, []);
  assert.deepEqual(merged.strategy!.allocations.map((a) => a.id + a.notes), ["1mine", "3"]);
  assert.deepEqual(merged.strategy!.playerAttacksPerDay, { ash: 5, birch: 1 });
  assert.deepEqual(merged.strategy!.dayOneMemberIds, ["birch"]);
  assert.deepEqual([merged.startAt, merged.circuitCount, merged.strategy!.goalCircuit], ["2027-02-03T06:00:00Z", 20, 9]);
  assert.deepEqual(conflicts, [{ part: "goalCircuit" }]);
  assert.equal(takeTheirs(merged, theirs, conflicts[0]!).strategy!.goalCircuit, 8);
});

test("fewer circuits don't hide what somebody else planned there", () => {
  const { plan: merged } = mergePlans(base, { ...base, circuitCount: 5 }, plan(2, [...base.cells, cell(1, 12, "late")]), []);
  assert.equal(merged.circuitCount, 12);
});

test("undoing after somebody else saved keeps their battle", () => {
  // The step before mine was the saved plan itself, so it becomes theirs.
  const theirs = plan(2, [...base.cells, cell(3, 1, "theirs")]);
  assert.equal(mergePlans(base, base, theirs, []).plan, theirs);
});
