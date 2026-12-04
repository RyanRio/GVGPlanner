import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { formatDamage, parseHpInput, playerDamage, summarizeCell, summarizeChallenge } from "../../src/lib/damage-log";
import type { GymChallenge } from "../../src/types";

const challenge = {
  roundStats: [
    { roundNumber: 4, middleHp: 8_000_000, sideHp: 4_000_000 },
    { roundNumber: 15, middleHp: 80_000_000, sideHp: 40_000_000 },
  ],
} as unknown as GymChallenge;

let n = 0;
const report = (patch: Partial<BattleReport>): BattleReport => ({
  id: `r${++n}`, revision: 1, attemptId: `a${n}`, leaderSlot: 1, circuit: 4, memberId: "pab",
  purpose: "attack", tickets: 2, day: 1, team: [], status: "completed", cleared: false,
  hp: { center: null, left: null, right: null }, notes: "", updatedAt: `2026-12-03T00:${String(n).padStart(2, "0")}:00Z`, ...patch,
});

test("damage follows the HP chain and a clear counts as zero remaining", () => {
  const reports = [
    report({ memberId: "melissa", purpose: "setup", tickets: 1, hp: { center: 7_000_000, left: 3_500_000, right: 3_500_000 } }),
    report({ memberId: "pab", tickets: 2, hp: { center: 3_000_000, left: 1_500_000, right: 1_500_000 } }),
    report({ memberId: "vortex", tickets: 3, cleared: true }),
  ];
  const cell = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4);
  assert.deepEqual(cell.entries.map((e) => e.total), [2_000_000, 8_000_000, 6_000_000]);
  assert.equal(cell.entries[1].perTicket, 4_000_000);
  assert.equal(cell.cleared, true);
  assert.equal(cell.remainingTotal, 0);
  assert.equal(cell.ticketsSpent, 6);
  // Attack rate: (8M + 6M) / (2 + 3) tickets.
  assert.equal(cell.attackPerTicket, 2_800_000);
});

test("unknown HP breaks the chain instead of inventing damage", () => {
  const reports = [
    report({ hp: { center: 6_000_000, left: null, right: 4_000_000 } }),
    report({ hp: { center: 5_000_000, left: 3_000_000, right: 3_000_000 } }),
  ];
  const cell = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4);
  assert.deepEqual(cell.entries[0].damage, { center: 2_000_000, left: null, right: 0 });
  assert.equal(cell.entries[0].complete, false);
  assert.deepEqual(cell.entries[1].damage, { center: 1_000_000, left: null, right: 1_000_000 });
  assert.equal(cell.attackPerTicket, null);
  assert.equal(cell.projectedTickets, null);
});

test("projection uses observed attack damage per ticket", () => {
  const reports = [report({ tickets: 2, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } })];
  const cell = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4);
  assert.equal(cell.remainingTotal, 8_000_000);
  assert.equal(cell.attackPerTicket, 4_000_000);
  assert.equal(cell.projectedTickets, 2);
});

test("rotation order wins over report time, and late circuits reuse 'and onward' HP", () => {
  const first = report({ circuit: 20, tickets: 1, hp: { center: 70_000_000, left: 40_000_000, right: 40_000_000 }, updatedAt: "2026-12-05T00:00:00Z" });
  const second = report({ circuit: 20, tickets: 1, hp: { center: 60_000_000, left: 40_000_000, right: 40_000_000 }, updatedAt: "2026-12-04T00:00:00Z" });
  const plan: BattlePlan = { ...emptyBattlePlan(), cells: [{ leaderSlot: 1, circuit: 20, overridden: false, notes: "", attempts: [
    { id: first.attemptId, memberId: "pab", purpose: "attack", tickets: 1, day: 1, team: [], notes: "" },
    { id: second.attemptId, memberId: "pab", purpose: "attack", tickets: 1, day: 1, team: [], notes: "" },
  ] }] };
  const cell = summarizeCell(challenge, plan, [second, first], 1, 20);
  assert.deepEqual(cell.entries.map((e) => e.total), [10_000_000, 10_000_000]);
});

test("in-progress reports without HP and void/skipped reports do not distort damage", () => {
  const reports = [
    report({ status: "in_progress", tickets: 1 }),
    report({ status: "void", tickets: 0 }),
    report({ tickets: 1, hp: { center: 7_000_000, left: 4_000_000, right: 4_000_000 } }),
  ];
  const cell = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4);
  assert.equal(cell.entries.length, 2);
  assert.equal(cell.entries[1].total, 1_000_000);
});

test("player totals rank by measured damage per ticket", () => {
  const reports = [
    report({ memberId: "a", tickets: 2, hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } }),
    report({ memberId: "b", tickets: 1, circuit: 15, hp: { center: 70_000_000, left: 40_000_000, right: 40_000_000 } }),
  ];
  const rows = playerDamage(summarizeChallenge(challenge, emptyBattlePlan(), reports));
  assert.deepEqual(rows.map((r) => [r.memberId, r.perTicket]), [["b", 10_000_000], ["a", 4_000_000]]);
  assert.equal(formatDamage(81_000_000), "81.0M");
  assert.equal(formatDamage(950_000), "950K");
  assert.equal(formatDamage(null), "—");
});

test("HP fields accept HP or a % of full HP", () => {
  assert.equal(parseHpInput("99%", 12_000_000), 11_880_000);
  assert.equal(parseHpInput("27.5%", 1000), 275);
  assert.equal(parseHpInput("1,234,567", 12_000_000), 1_234_567);
  assert.equal(parseHpInput(" ", 1000), null);
  assert.equal(parseHpInput("99%", null), undefined, "no full HP known");
  assert.equal(parseHpInput("120%", 1000), undefined);
  assert.equal(parseHpInput("abc", 1000), undefined);
});
