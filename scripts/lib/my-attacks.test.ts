import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, emptyStrategy, newAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { myAttacks } from "../../src/lib/my-attacks";

const attempt = (id: string, memberId: string) => ({ ...newAttempt(), id, memberId });
const cell = (leaderSlot: number, circuit: number, attempts: ReturnType<typeof attempt>[]) => ({ leaderSlot, circuit, overridden: false, notes: "", attempts });
const report = (attemptId: string, leaderSlot: number, circuit: number, cleared: boolean, status = "completed") => ({ id: `r${attemptId}`, attemptId, leaderSlot, circuit, status, cleared }) as BattleReport;
const plan: BattlePlan = { ...emptyBattlePlan(), strategy: { ...emptyStrategy(), goalCircuit: 2 }, cells: [
  cell(2, 1, [attempt("a", "ann"), attempt("b", "bo")]), cell(1, 2, [attempt("c", "bo")]), cell(1, 1, [attempt("d", "bo")]), cell(1, 3, [attempt("e", "bo")]),
] };
const states = (reports: BattleReport[], open: number) => myAttacks(plan, reports, "bo", open).map((m) => `${m.attempt.id} ${m.state}`);

test("a player's attacks: what can be played now comes first, then in circuit order", () => {
  assert.deepEqual(states([], 1), ["d ready", "b waits", "c closed", "e closed"]);
  assert.deepEqual(states([report("a", 2, 1, false)], 1), ["d ready", "b ready", "c closed", "e closed"]);
  assert.deepEqual(states([report("a", 2, 1, false, "void")], 1), ["d ready", "b waits", "c closed", "e closed"]);
});
test("reported attacks and cleared battles are done", () => {
  assert.deepEqual(states([report("a", 2, 1, true), report("d", 1, 1, true)], 2), ["c ready", "e closed"]);
});
test("circuits after the goal are tentative", () => {
  assert.deepEqual(myAttacks(plan, [], "bo", 1).filter((m) => m.tentative).map((m) => m.circuit), [3]);
});
