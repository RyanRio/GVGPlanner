import assert from "node:assert/strict";
import test from "node:test";
import { battleKey, bestClears, circuitTotals, gearText, newRun, parseRecordFile, recordIssues, recordTickets, runDamage, videoAt, type ClearRecord, type RecordRun } from "../../src/lib/clear-records";
import type { CellSummary } from "../../src/lib/damage-log";

const run = (tickets: number | null, patch: Partial<RecordRun> = {}): RecordRun => ({ ...newRun(), tickets, team: ["a", "b", "c"], ...patch });
let n = 0;
const record = (patch: Partial<ClearRecord> = {}): ClearRecord => ({
  id: `r${++n}`, createdBy: null, challengeId: "ch5", leaderSlot: 1, circuit: 10, gym: `Gym ${n}`, cleared: true, runs: [run(3)],
  gear: { move: null, sync: null, seen: false }, video: "", note: "", ...patch,
});
const cell = (tickets: number, cleared = true, slot = 1) => ({ leaderSlot: slot, circuit: 10, cleared, ticketsSpent: tickets, entries: [{}, {}] }) as unknown as CellSummary;
const knows = (id: string) => ["a", "b", "c"].includes(id);

test("the best clear has the fewest tickets; parts, failures and unknown tickets never count", () => {
  const best = bestClears([
    record({ gym: "Five", runs: [run(3), run(2)] }),
    record({ gym: "Four", runs: [run(3), run(1)] }),
    record({ gym: "Part", cleared: null, runs: [run(1)] }),
    record({ gym: "Failed", cleared: false, runs: [run(1)] }),
    record({ gym: "Unknown", runs: [run(null), run(1)] }),
  ], [cell(7)]).get(battleKey(1, 10))!;
  assert.deepEqual(best.best, { gym: "Four", tickets: 4, runs: 2 });
  assert.equal(best.ours?.tickets, 7);
  assert.deepEqual(best.records.map((r) => r.gym), ["Four", "Five", "Unknown", "Failed", "Part"]);
});

test("ours wins a tie, and an open battle of ours is no clear", () => {
  assert.equal(bestClears([record({ runs: [run(3)] })], [cell(3)]).get("1:10")!.best!.gym, null);
  const open = bestClears([record({ gym: "Them" })], [cell(2, false)]).get("1:10")!;
  assert.equal(open.ours, null);
  assert.equal(open.best!.gym, "Them");
});

test("with the same tickets, fewer runs is better", () => {
  assert.equal(bestClears([record({ gym: "Three", runs: [run(1), run(1), run(1)] }), record({ gym: "One" })], []).get("1:10")!.best!.gym, "One");
});

test("a circuit's total waits for every leader", () => {
  const battles = bestClears([record({ runs: [run(2)] })], [cell(5), cell(4, true, 2)]);
  assert.deepEqual(circuitTotals(battles, [1, 2], 10), { best: 6, ours: 9 });
  assert.deepEqual(circuitTotals(battles, [1, 2, 3], 10), { best: null, ours: null });
});

test("damage and gear say what is known", () => {
  assert.equal(recordTickets(record({ runs: [run(3), run(null)] })), null);
  assert.deepEqual(runDamage(run(3, { damage: { center: 5, left: null, right: 2 } })), { total: 7, complete: false });
  assert.equal(runDamage(run(3)), null);
  assert.equal(gearText({ move: 40, sync: null, seen: false }), "+40% moves (estimate)");
  assert.equal(gearText({ move: null, sync: null, seen: true }), "gear unknown");
});

test("issues name the run they are in", () => {
  assert.deepEqual(recordIssues(record(), knows), []);
  assert.deepEqual(recordIssues(record({ runs: [run(3, { team: ["?", "?", "a"] })] }), knows), []);
  assert.deepEqual(recordIssues(record({ gym: " ", video: "javascript:alert(1)", runs: [run(3), run(4, { team: ["a", "a", "z"] })] }), knows), [
    "Name the gym.", "The video link must start with https://.", "Run 2: tickets are 1, 2 or 3.", "Run 2: a pair is in the team twice.", "Run 2: unknown pair z.",
  ]);
});

test("a video link opens where the battle starts", () => {
  assert.equal(videoAt("https://www.youtube.com/watch?v=x", 75.4), "https://www.youtube.com/watch?v=x&t=75s");
  assert.equal(videoAt("https://youtu.be/x", 75), "https://youtu.be/x?t=75s");
  assert.equal(videoAt("https://youtu.be/x?t=3", 75), "https://youtu.be/x?t=3");
  assert.equal(videoAt("https://example.com/x", 75), "https://example.com/x");
});

test("a file's good clears are read and its bad ones named", () => {
  const challenges = [{ id: "ch5", name: "Pasio Gym Battle No. 5", leaders: [{ slotNumber: 3, leaderName: "Blaine" }] }];
  const clear = { gymBattle: 5, leader: "blaine", circuit: 15, gym: "Them", cleared: true, gear: { moveDamage: 40, syncDamage: null, seen: false }, video: "https://youtu.be/x", videoAt: 9, note: "", runs: [{ tickets: 3, team: ["a", "?"], purpose: "attack", damage: null, score: 5, rotation: "", note: "" }] };
  const { records, problems } = parseRecordFile({ schemaVersion: 1, clears: [
    clear, clear, { ...clear, gymBattle: 4 }, { ...clear, leader: "Misty" }, { ...clear, cleared: undefined }, { ...clear, circuit: 16, runs: [{ tickets: "3", team: [] }] },
  ] }, challenges, knows);
  assert.equal(records.length, 1);
  assert.deepEqual({ ...records[0], runs: records[0]!.runs.length }, {
    challengeId: "ch5", leaderSlot: 3, circuit: 15, gym: "Them", cleared: true, gear: { move: 40, sync: null, seen: false }, video: "https://youtu.be/x?t=9s", note: "", runs: 1,
  });
  assert.equal(problems.length, 5);
  assert.match(problems[0]!, /twice/);
  assert.match(problems[1]!, /no saved Gym Battle No\. 4/);
  assert.match(problems[4]!, /Run 1: tickets/);
  assert.throws(() => parseRecordFile([], challenges, knows), /schemaVersion/);
});
