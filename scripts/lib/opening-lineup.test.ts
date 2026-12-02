import assert from "node:assert/strict";
import test from "node:test";
import { consumedLineupAttempts, stepLabel, stepsForCell, type OpeningStep } from "../../shared/opening-lineup.mjs";

const names = ["Brock", "Misty", "Lt. Surge", "Erika", "Koga", "Sabrina", "Blaine", "Blue"];
const crew = (memberId: string, ...teamIds: string[]) => ({ memberId, teamIds });
const step = (patch: Partial<OpeningStep>): OpeningStep => ({
  id: crypto.randomUUID(), name: "", circuits: [], leaderSlots: [], crew: [], day: 1, ticketsPerClear: null, othersHelp: false, notes: "", ...patch,
});
const opening: OpeningStep[] = [
  step({ name: "C1 first hour", circuits: [1], crew: [crew("wally", "electric"), crew("chere", "flying")], ticketsPerClear: 1 }),
  step({ name: "C2 Melissa", circuits: [2], crew: [crew("melissa", "dragon")], ticketsPerClear: 3 }),
  step({ name: "C2–C3 finish", circuits: [2, 3], crew: [crew("sid", "fairy", "electric"), crew("anthamin", "electric"), crew("penguin", "electric")], ticketsPerClear: 3 }),
  step({ name: "Pab", circuits: [4], leaderSlots: [3], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
  step({ name: "Pab", circuits: [5], leaderSlots: [7], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
  step({ name: "Pab", circuits: [6], leaderSlots: [3, 7], crew: [crew("pab", "normal")], day: null, ticketsPerClear: 3, othersHelp: true }),
];

test("lineup helpers: coverage, labels and group runs using up planned attempts", () => {
  assert.deepEqual(stepsForCell(opening, 3, 6).map((s) => s.circuits), [[6]]);
  assert.deepEqual(stepsForCell(opening, 1, 2).map((s) => s.name), ["C2 Melissa", "C2–C3 finish"]);
  assert.equal(stepLabel(opening[2]), "C2–C3 finish: C2–C3 · all leaders");
  assert.equal(stepLabel(opening[5], (s) => names[s - 1]), "Pab: C6 · Lt. Surge + Blaine");
  const cells = [
    { leaderSlot: 1, circuit: 1, attempts: [{ id: "w1", memberId: "wally" }] },
    { leaderSlot: 2, circuit: 1, attempts: [{ id: "c2", memberId: "chere" }] },
    { leaderSlot: 3, circuit: 1, attempts: [{ id: "w3", memberId: "wally" }] },
  ];
  // Wally ran Misty C1 (planned for Chere): it uses up his first open C1 attempt, not Chere's.
  const used = consumedLineupAttempts(opening, cells, [{ attemptId: "x", memberId: "wally", leaderSlot: 2, circuit: 1, status: "completed" }]);
  assert.deepEqual([...used], ["w1"]);
  // A run on the planned battle itself (own attempt id) uses up nothing extra; void runs never count.
  assert.equal(consumedLineupAttempts(opening, cells, [{ attemptId: "w1", memberId: "wally", leaderSlot: 1, circuit: 1, status: "completed" }]).size, 0);
  assert.equal(consumedLineupAttempts(opening, cells, [{ attemptId: "x", memberId: "wally", leaderSlot: 2, circuit: 1, status: "void" }]).size, 0);
});
