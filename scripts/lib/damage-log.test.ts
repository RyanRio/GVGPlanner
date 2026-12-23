import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import { damageByTeam, entryPoints, formatDamage, formatFloor, parseHpInput, playerDamage, summarizeCell, summarizeChallenge } from "../../src/lib/damage-log";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { GymChallenge } from "../../src/types";

const challenge = {
  roundStats: [
    { roundNumber: 4, points: 160_000, middleHp: 8_000_000, sideHp: 4_000_000 },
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
  // The center needs 7 (5M at (2M + 1M) / 4 tickets), but the right side sets the pace: 3M at (0 + 1M) / 4 tickets.
  assert.equal(cell.projectedTickets, 12);
});

test("tickets to clear ignore dead sides", () => {
  const reports = [report({ tickets: 1, hp: { center: 7_000_000, left: 0, right: 0 } })];
  const cell = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4);
  assert.equal(cell.entries[0].lowerBound, true, 'a side at 0 HP only shows a minimum');
  assert.equal(cell.projectedTickets, 7, '7M center left at 1M per ticket');
});

test("tickets to clear wait for the slowest enemy, and are unknown when one can't be estimated", () => {
  const project = (hp: BattleReport["hp"]) =>
    summarizeCell(challenge, emptyBattlePlan(), [report({ tickets: 2, hp })], 1, 4).projectedTickets;
  // C4: 8M center, 4M sides. Center 1M left at 3.5M per ticket = 1; sides 3M left at 0.5M per ticket = 6.
  assert.equal(project({ center: 1_000_000, left: 3_000_000, right: 3_000_000 }), 6);
  assert.equal(project({ center: 0, left: 3_000_000, right: 3_000_000 }), 6, "the center alone doesn't clear");
  assert.equal(project({ center: 1_000_000, left: 4_000_000, right: 4_000_000 }), null, "nothing has hit the sides");
  assert.equal(project({ center: 1_000_000, left: null, right: 3_000_000 }), null);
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

test("points use the screenshot score, else damage share of full HP × circuit points", () => {
  const reports = [
    report({ id: "p1", hp: { center: 6_000_000, left: 3_000_000, right: 3_000_000 } }),
    report({ id: "p2", hp: { center: 4_000_000, left: 2_000_000, right: 2_000_000 } }),
    report({ id: "p3", hp: { center: 4_000_000, left: null, right: 2_000_000 } }),
  ];
  const [a, b, c] = summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4).entries;
  const scores = new Map([["p2", { score: 39_871, baseScore: 160_000 }]]);
  // 4M of 16M full HP = 25% of 160k points.
  assert.deepEqual(entryPoints(challenge, a, scores), { value: 40_000, estimated: true });
  assert.deepEqual(entryPoints(challenge, b, scores), { value: 39_871, estimated: false });
  assert.equal(entryPoints(challenge, c, scores), null);
});

test("damage groups by saved team (alternates count) or exact pairs, setup apart from attack", () => {
  const saved = { id: "t1", name: "Rock A", purpose: "attack", types: ["Rock"], slots: [
    { pairId: "a", alternates: ["x"] }, { pairId: "b", alternates: [] }, { pairId: "c", alternates: [] },
  ] } as unknown as TeamTemplate;
  const reports = [
    report({ memberId: "pab", team: ["a", "b", "c"], hp: { center: 6_000_000, left: 3_000_000, right: 3_000_000 } }),
    report({ memberId: "ryan", team: ["x", "c", "b"], tickets: 1, hp: { center: 5_000_000, left: 3_000_000, right: 3_000_000 } }),
    report({ memberId: "ryan", team: ["d", "e"], purpose: "setup", tickets: 1, hp: { center: 5_000_000, left: 2_000_000, right: 3_000_000 } }),
    report({ memberId: "pab", team: [], tickets: 1, hp: { center: 4_000_000, left: 2_000_000, right: 3_000_000 } }),
  ];
  const rows = damageByTeam(summarizeCell(challenge, emptyBattlePlan(), reports, 1, 4).entries, [saved]);
  assert.deepEqual(rows.map((r) => [r.key, r.purpose, r.attempts, r.tickets, r.damage, r.players]), [
    ["t1", "attack", 2, 3, 5_000_000, ["pab", "ryan"]],
    ["pairs:d,e", "setup", 1, 1, 1_000_000, ["ryan"]],
  ]);
  assert.equal(rows[0].best?.report.memberId, "pab");
});

test("team rows: per-enemy rates (a dead side doesn't drop the center), floors marked, tentative runs counted but left out", () => {
  const saved = { id: "t1", name: "Rock A", purpose: "attack", types: ["Rock"], slots: [
    { pairId: "a", alternates: [] }, { pairId: "b", alternates: [] }, { pairId: "c", alternates: [] },
  ] } as unknown as TeamTemplate;
  const sides = report({ leaderSlot: 2, team: ["a", "b", "c"], tickets: 2, hp: { center: 6_000_000, left: 0, right: 0 } }); // 2M center, sides killed
  const odd = report({ leaderSlot: 3, team: ["a", "b", "c"], tickets: 2, hp: { center: 0, left: 4_000_000, right: 4_000_000 } });
  const plan: BattlePlan = { ...emptyBattlePlan(), cells: [{ leaderSlot: 2, circuit: 4, overridden: false, notes: "", attempts: [
    { id: sides.attemptId, memberId: "pab", purpose: "attack", tickets: 2, day: 1, team: ["a", "b", "c"], notes: "" },
  ] }] };
  const entries = summarizeChallenge(challenge, plan, [sides, odd]).flatMap((c) => c.entries);
  assert.deepEqual(entries.map((e) => e.tentative?.reason ?? null), [null, "unplanned"]);
  assert.deepEqual(entries[0]!.killed, { center: false, left: true, right: true });
  const [row] = damageByTeam(entries, [saved]);
  assert.deepEqual([row!.attempts, row!.tentative, row!.centerPerTicket, row!.centerAtLeast, row!.perTicket, row!.perTicketAtLeast], [2, 1, 1_000_000, false, 5_000_000, true]);
  assert.equal(formatFloor(row!.perTicket, row!.perTicketAtLeast), "≥5.0M");
});