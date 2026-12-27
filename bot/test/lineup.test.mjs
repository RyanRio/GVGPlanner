import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { draftRun, finalizeRun } from "../src/run.mjs";
import { runCard } from "../src/run-cards.mjs";
import { mapWorkspace, pendingAttempts } from "../src/domain.mjs";

// No. 5 numbers; opening lineup C1 (Wally + Chere), C2 (Melissa), C2–C3 (Sid/Anthamin/Penguin),
// and Pab's C4 Surge, C5 Blaine, C6 Surge + Blaine.
const tiers = [10000, 35000, 80000, 100000, 125000, 150000, 175000, 200000, 225000, 260000, 295000, 330000, 370000, 410000, 450000];
const hp = [500500, 3465000, 5544000, 7983360, 10866240, 14192640];
const roundStats = tiers.map((points, i) => ({ roundNumber: i + 1, points, middleHp: hp[i] ?? 20000000, sideHp: (hp[i] ?? 20000000) / 2 }));
const leaders = ["Brock", "Misty", "Lt. Surge", "Erika", "Koga", "Sabrina", "Blaine", "Blue"].map((name, i) => ({ slot: i + 1, name }));
const crew = (memberId) => ({ memberId, teamIds: [] });
const opening = [
  { id: "s1", name: "C1 first hour", circuits: [1], leaderSlots: [], crew: [crew("wally"), crew("chere")], day: 1, ticketsPerClear: 1, othersHelp: false, notes: "" },
  { id: "s2", name: "C2 Melissa", circuits: [2], leaderSlots: [], crew: [crew("melissa")], day: 1, ticketsPerClear: 3, othersHelp: false, notes: "" },
  { id: "s3", name: "C2–C3 finish", circuits: [2, 3], leaderSlots: [], crew: [crew("sid"), crew("anthamin"), crew("penguin")], day: 1, ticketsPerClear: 3, othersHelp: false, notes: "" },
  { id: "s4", name: "Pab", circuits: [4], leaderSlots: [3], crew: [crew("pab")], day: null, ticketsPerClear: 3, othersHelp: true, notes: "" },
  { id: "s5", name: "Pab", circuits: [5], leaderSlots: [7], crew: [crew("pab")], day: null, ticketsPerClear: 3, othersHelp: true, notes: "" },
  { id: "s6", name: "Pab", circuits: [6], leaderSlots: [3, 7], crew: [crew("pab")], day: null, ticketsPerClear: 3, othersHelp: true, notes: "" },
];
const at = (id, memberId, tickets) => ({ id, memberId, purpose: "attack", tickets, day: 1, team: [], notes: "" });
const cleared = (slot, circuit, memberId) => ({ id: `r-${slot}-${circuit}`, revision: 1, attempt_id: `x-${slot}-${circuit}`, member_slug: memberId, leader_slot: slot, circuit, purpose: "attack", tickets: 3, event_day: 1, team: [], status: "completed", cleared: true, hp: { center: 0, left: 0, right: 0 } });
const members = ["wally", "chere", "melissa", "sid", "anthamin", "penguin", "pab", "rei"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const context = (actor, reports = [], extraCells = []) => ({
  actor: { memberId: actor, officer: false },
  challenge: { id: "no5", name: "No. 5", circuitCount: 15, roundStats, leaders },
  members,
  links: members.map((m, i) => ({ userId: `30000000000000000${i}`, memberId: m.id })),
  workspace: {
    plan: { start_at: null, circuit_count: 15, strategy: { allocations: [], dayOneMemberIds: [], notes: "", opening } },
    cells: [
      { leader_slot: 1, circuit: 1, attempts: [at("w-brock", "wally", 1)] },
      { leader_slot: 2, circuit: 1, attempts: [at("c-misty", "chere", 1)] },
      { leader_slot: 3, circuit: 1, attempts: [at("c-surge", "chere", 1)] },
      { leader_slot: 1, circuit: 2, attempts: [at("m-brock", "melissa", 3)] },
      { leader_slot: 3, circuit: 4, attempts: [at("p-surge4", "pab", 3)] },
      { leader_slot: 7, circuit: 5, attempts: [at("p-blaine5", "pab", 3)] },
      ...extraCells,
    ],
    reports,
  },
});
const user = (memberId) => `30000000000000000${members.findIndex((m) => m.id === memberId)}`;
const draftFor = (memberId, extraction, reports = [], options = { day: 1 }) => {
  const ctx = context(memberId, reports);
  const draft = draftRun({ context: ctx, workspace: mapWorkspace(ctx.workspace), actorUserId: user(memberId), interactionId: "123456789012345678", extraction, options, source: "screenshot" });
  return { ctx, draft };
};
const complete = (leaderName, baseScore, tickets) => ({ isResultScreen: true, leaderName, tickets, baseScore, score: baseScore, cleared: true, units: [] });

test("C1: Wally's planned Brock run is matched from a cleared screenshot", () => {
  const { ctx, draft } = draftFor("wally", complete("Brock", 10000, 1));
  assert.equal(draft.run.circuit, 1);
  assert.equal(draft.attemptId, "w-brock");
  const saved = finalizeRun(draft, ctx).report;
  assert.equal(saved.tickets, 1);
  assert.equal(saved.cleared, true);
});

test("C1 group effort: Chere clearing Brock (planned for Wally) saves as lineup work, with a clear card", () => {
  const { ctx, draft } = draftFor("chere", complete("Brock", 10000, 1));
  assert.equal(draft.attemptId, null);
  assert.equal(draft.lineup, "C1 first hour: C1 · all leaders");
  assert.ok(!draft.run.warnings.some((w) => /opening lineup for/.test(w)));
  const card = said(runCard(draft, ctx));
  assert.match(card, /Group work for the opening lineup \(C1 first hour: C1 · all leaders\)/);
  const saved = finalizeRun(draft, ctx).report;
  assert.equal(saved.memberId, "chere");
  assert.equal(saved.leaderSlot, 1);
  assert.match(saved.notes, /Lineup: C1 first hour/);

  // After it's saved: Brock C1 is closed, and Chere's run used up one of her own C1 attempts.
  const reports = [{ id: "r1", revision: 1, attempt_id: saved.attemptId, member_slug: "chere", leader_slot: 1, circuit: 1, purpose: "attack", tickets: 1, event_day: 1, team: [], status: "completed", cleared: true, hp: saved.hp }];
  const ws = mapWorkspace(context("chere", reports).workspace);
  assert.deepEqual(pendingAttempts(ws, "chere").map((p) => p.attempt.id), ["c-surge"]);
  assert.deepEqual(pendingAttempts(ws, "wally").map((p) => p.attempt.id), []);
});

test("C2/C3: base score picks the circuit; the C2–C3 crew's runs count as lineup work", () => {
  const reports = [cleared(2, 1, "chere"), cleared(2, 2, "melissa")];
  const c3 = draftFor("sid", complete("Misty", 80000, 3), reports).draft;
  assert.equal(c3.run.circuit, 3);
  assert.equal(c3.lineup, "C2–C3 finish: C2–C3 · all leaders");
  const c2 = draftFor("anthamin", { ...complete("Erika", 35000, 3), cleared: false, score: 20000, units: [{ hpPercent: 40 }, { hpPercent: 50 }, { hpPercent: 50 }] }, [cleared(4, 1, "wally")]).draft;
  assert.equal(c2.run.circuit, 2);
  assert.equal(c2.run.cleared, false);
  assert.ok(c2.lineup);
});

test("someone outside the crew gets a warning, but can still report", () => {
  const { draft } = draftFor("rei", complete("Koga", 10000, 1));
  assert.equal(draft.run.circuit, 1);
  assert.ok(draft.run.warnings.some((w) => /Koga C1 is in the opening lineup for Wally, Chere/.test(w)));
});

test("C4–C6: Pab's planned Surge C4 and Blaine C5 are matched; C6 is lineup work", () => {
  const surge = draftFor("pab", { ...complete("Lt. Surge", 100000, 3), cleared: false, score: 60000, units: [{ hpPercent: 30 }, { hpPercent: 50 }, { hpPercent: 50 }] }, [1, 2, 3].map((c) => cleared(3, c, "sid"))).draft;
  assert.equal(surge.run.circuit, 4);
  assert.equal(surge.attemptId, "p-surge4");
  const blaine = draftFor("pab", complete("Blaine", 125000, 3), [1, 2, 3, 4].map((c) => cleared(7, c, "rei"))).draft;
  assert.equal(blaine.run.circuit, 5);
  assert.equal(blaine.attemptId, "p-blaine5");
  const blaine6 = draftFor("pab", complete("Blaine", 150000, 3), [1, 2, 3, 4, 5].map((c) => cleared(7, c, "rei"))).draft;
  assert.equal(blaine6.run.circuit, 6);
  assert.equal(blaine6.lineup, "Pab: C6 · Lt. Surge + Blaine");
  // Others may help on Pab's battles: no warning for them.
  const helper = draftFor("rei", complete("Blaine", 150000, 3), [1, 2, 3, 4, 5].map((c) => cleared(7, c, "rei"))).draft;
  assert.ok(!helper.run.warnings.some((w) => /opening lineup/.test(w)));
});

test("without an event start time the report needs a day", () => {
  assert.throws(() => draftFor("wally", complete("Brock", 10000, 1), [], {}), /Choose an event day/);
});
