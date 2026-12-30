import assert from "node:assert/strict";
import test from "node:test";
import { challengeEntries, challengeShortName, chainDamage, compareRun, describeComparison, describeHits, enemySummary, markTentative, orderCellReports, setupRanBefore, tentativeReason } from "./damage-chain.mjs";

// C1: 2M total HP for 100k points; C2: 4M total HP for 150k points.
const roundStats = [
  { roundNumber: 1, points: 100000, middleHp: 1000000, sideHp: 500000 },
  { roundNumber: 2, points: 150000, middleHp: 2000000, sideHp: 1000000 },
];
let n = 0;
const report = (patch) => ({
  id: `r${++n}`, attemptId: `a${n}`, leaderSlot: 1, circuit: 1, memberId: "pab", purpose: "attack", tickets: 2,
  team: [], status: "completed", cleared: false, hp: { center: null, left: null, right: null }, updatedAt: `2026-12-0${n}T00:00:00Z`, ...patch,
});
const reports = [
  report({ team: ["a", "b", "c"], hp: { center: 500000, left: 250000, right: 250000 } }), // 1M over 2t
  report({ team: ["x", "y", "z"], tickets: 1, cleared: true }), // the other 1M in 1t
  report({ circuit: 2, team: ["a", "b", "c"], hp: { center: 1000000, left: 500000, right: 500000 } }), // 2M over 2t
];
const templates = [{ id: "t1", name: "Rock A", purpose: "attack", slots: [{ pairId: "a", alternates: ["q"] }, { pairId: "b" }, { pairId: "c" }] }];
const base = { leaderSlot: 1, circuit: 2, tickets: 2, purpose: "attack" };

test("chain: a clear counts as zero left; an in-progress report without HP keeps the chain", () => {
  const entries = chainDamage({ center: 10, left: 5, right: 5 }, [
    report({ hp: { center: 6, left: 5, right: 5 } }),
    report({ status: "in_progress" }),
    report({ cleared: true, tickets: 1 }),
  ]);
  assert.deepEqual(entries.map((e) => e.total), [4, 0, 16]);
  assert.equal(entries[2].perTicket, 16);
});

test("same saved team (alternates count) compares in absolute damage per ticket across circuits", () => {
  const c = compareRun({ ...base, team: ["q", "b", "c"], damage: 1500000 }, { reports, roundStats, templates });
  assert.equal(c.basis, "team");
  assert.equal(c.team.name, "Rock A");
  assert.equal(c.reference.perTicket, 750000); // (1M + 2M) / 4 tickets, C1 and C2 alike
  assert.equal(c.ratio, 1);
  assert.equal(c.expectedScore, 56250); // 750K × 2 / 4M × 150K
  const text = describeComparison(c, { leaderName: "Brock", runScore: 56000 }).join("\n");
  assert.match(text, /Rock A.*750K\/ticket/);
  assert.match(text, /\+0%, in line/);
  assert.match(text, /about 56,250 \(you got 56,000\)/);
});

test("no history for this team: compare with other teams on the leader, same tickets preferred", () => {
  const c = compareRun({ ...base, team: ["m", "n", "o"], damage: 1000000 }, { reports, roundStats, templates });
  assert.equal(c.basis, "leader");
  assert.equal(c.reference.attempts, 2); // the two 2-ticket runs; the 1-ticket clear is left out
  assert.equal(Math.round(c.ratio * 100), 67);
  assert.deepEqual(c.others.map((o) => [o.name, o.perTicket, o.attempts]), [[null, 1000000, 1], ["Rock A", 750000, 2]]);
  const text = describeComparison(c, { leaderName: "Brock" }).join("\n");
  assert.match(text, /No earlier Brock runs with this lineup; comparing with all Brock runs/);
  assert.match(text, /-33%, lower/);
  assert.match(text, /Teams on Brock: unsaved lineup ≥1\.0M\/t \(1\) · Rock A 750K\/t \(2\)/);
});

test("nothing reported on the leader yet, and the run's own attempt is left out", () => {
  const none = compareRun({ ...base, leaderSlot: 2, team: ["a", "b", "c"], damage: 1 }, { reports, roundStats, templates });
  assert.equal(none.basis, "none");
  assert.match(describeComparison(none, { leaderName: "Misty" })[0], /No earlier Misty runs/);
  const own = compareRun({ ...base, team: ["a", "b", "c"], damage: 2000000, excludeAttemptId: "a3" }, { reports, roundStats, templates });
  assert.equal(own.reference.attempts, 1);
});

test("sides that died cap total damage, so the comparison uses center damage per ticket", () => {
  // Earlier: the same team at C1 killed both sides: 1.5M over 2t, only 500K of it on the center.
  const early = [report({ team: ["a", "b", "c"], hp: { center: 500000, left: 0, right: 0 } })];
  const c = compareRun(
    { ...base, team: ["a", "b", "c"], damage: 2000000,
      hpBefore: { center: 2000000, left: 1000000, right: 1000000 }, hpAfter: { center: 1000000, left: 500000, right: 500000 } },
    { reports: early, roundStats, templates },
  );
  assert.equal(c.mode, "center");
  assert.equal(c.reference.centerPerTicket, 250000);
  assert.equal(c.centerPerTicket, 500000);
  assert.equal(c.centerRatio, 2);
  const text = describeComparison(c, { leaderName: "Brock" }).join("\n");
  assert.match(text, /before: \*\*center 250K\/ticket\*\*/);
  assert.match(text, /Sides died in earlier runs.*\*\*500K\/ticket\*\* → \+100%, higher/);
  assert.match(text, /Total: 1\.0M\/ticket vs ≥750K\/ticket before/);
  assert.match(text, /Damage: center 1\.0M · left 500K · right 500K\./);
  // No side died anywhere: plain total comparison.
  const plain = compareRun(
    { ...base, team: ["q", "b", "c"], damage: 1500000, hpBefore: { center: 2000000, left: 1000000, right: 1000000 }, hpAfter: { center: 1500000, left: 500000, right: 500000 } },
    { reports, roundStats, templates },
  );
  assert.equal(plain.mode, "total");
});

test("play order: enemies never get HP back, so the HP left decides where the plan or a later correction says otherwise", () => {
  const at = (id, day, hp, extra = {}) => report({ id, attemptId: id, leaderSlot: 4, updatedAt: `2026-12-${day + 10}T00:00:00Z`, hp: { center: hp, left: hp, right: hp }, ...extra });
  const setup = at("setup", 10, 9), attack = at("attack", 9, 5), unknown = at("unknown", 8, null), last = at("last", 7, null, { cleared: true });
  const order = (plan, list) => orderCellReports(plan, list, 4, 1).map((r) => r.id);
  assert.deepEqual(order([], [attack, setup]), ["setup", "attack"], "the setup was corrected a day later");
  assert.deepEqual(order(["attack", "setup"], [attack, setup]), ["setup", "attack"], "played in another order than planned");
  assert.deepEqual(order([], [last, unknown, attack, setup]), ["setup", "unknown", "attack", "last"], "without HP a run keeps its place");
  assert.deepEqual(order(["b", "a"], [at("a", 1, 5), at("b", 2, 5)]), ["b", "a"], "the same HP says nothing");
});

test("setup before: a counted setup earlier in the battle's play order", () => {
  const setup = report({ leaderSlot: 3, attemptId: "s1", purpose: "setup", tickets: 1, hp: { center: 9, left: 9, right: 9 } });
  const voided = report({ leaderSlot: 3, attemptId: "s2", purpose: "setup", status: "void", tickets: 0 });
  const attack = report({ leaderSlot: 3, attemptId: "k1", hp: { center: 5, left: 5, right: 5 } });
  const battle = { leaderSlot: 3, circuit: 1 };
  // A run reported for the first time comes after everything already reported.
  assert.equal(setupRanBefore([], [setup, attack], { ...battle, attemptId: "new" }), true);
  assert.equal(setupRanBefore([], [voided, attack], { ...battle, attemptId: "new" }), false);
  // An existing report keeps its place: the attack is planned before the setup, so no setup ran before it.
  const late = { ...setup, hp: { center: 4, left: 5, right: 5 } };
  assert.equal(setupRanBefore(["k1", "s1"], [late, attack], { ...battle, attemptId: "k1" }), false);
  assert.equal(setupRanBefore(["s1", "k1"], [setup, attack], { ...battle, attemptId: "k1" }), true);
  // The setup run itself doesn't count; other battles don't either.
  assert.equal(setupRanBefore([], [setup], { ...battle, attemptId: "s1" }), false);
  assert.equal(setupRanBefore([], [setup], { leaderSlot: 3, circuit: 2, attemptId: "new" }), false);
});

test("per enemy: a kill caps only that enemy; enemies that survived stay exact", () => {
  const [e] = chainDamage({ center: 10, left: 5, right: 5 }, [report({ hp: { center: 6, left: 0, right: 0 } })]);
  assert.deepEqual(e.killed, { center: false, left: true, right: true });
  assert.deepEqual(e.exact, { center: true, left: false, right: false });
  assert.equal(describeHits(e.damage, e.killed), "center 4 · left ≥5 (killed) · right ≥5 (killed)");
  // Already dead before the run: neither killed nor exact.
  const [, later] = chainDamage({ center: 10, left: 5, right: 5 }, [report({ hp: { center: 6, left: 0, right: 5 } }), report({ hp: { center: 3, left: 0, right: 2 } })]);
  assert.deepEqual([later.killed.left, later.exact.left, later.exact.right], [false, false, true]);
});

test("enemy summary: exact values per enemy first, floors only when nothing survived; tentative left out", () => {
  const sidesDied = chainDamage({ center: 10, left: 5, right: 5 }, [report({ tickets: 1, hp: { center: 6, left: 0, right: 0 } })]);
  const clean = chainDamage({ center: 10, left: 5, right: 5 }, [report({ tickets: 1, hp: { center: 8, left: 4, right: 4 } })]);
  const odd = chainDamage({ center: 10, left: 5, right: 5 }, [report({ tickets: 1, hp: { center: 0, left: 5, right: 5 } })]);
  odd[0].tentative = { reason: "unplanned", text: "unplanned run" };
  const s = enemySummary([...sidesDied, ...clean, ...odd]);
  assert.deepEqual(s.center, { value: 3, atLeast: false, samples: 2 }); // (4 + 2) / 2: the side kills don't drop the center
  assert.deepEqual(s.side, { value: 1, atLeast: false, samples: 2 });
  assert.deepEqual(s.total, { value: 4, atLeast: false, samples: 1 });
  const floors = enemySummary(sidesDied);
  assert.deepEqual(floors.side, { value: 5, atLeast: true, samples: 2 });
  assert.deepEqual(floors.total, { value: 14, atLeast: true, samples: 1 });
});

test("tentative: unplanned, or score and HP chain disagree by more than 5% of full HP", () => {
  assert.equal(tentativeReason({ planned: false }).reason, "unplanned");
  assert.equal(tentativeReason({ chainTotal: 10, scoreTotal: 16, fullTotal: 100 }).reason, "mismatch");
  assert.match(tentativeReason({ chainTotal: 10, scoreTotal: 16, fullTotal: 100 }).text, /score says 16, HP drop 10/);
  assert.equal(tentativeReason({ chainTotal: 10, scoreTotal: 14, fullTotal: 100 }), null);
  assert.equal(tentativeReason({ chainTotal: 10, scoreTotal: null, fullTotal: 100 }), null);

  const full = { center: 1000000, left: 500000, right: 500000 };
  const planned = report({ attemptId: "p1", hp: { center: 800000, left: 400000, right: 400000 } }); // 400K by HP
  const lineup = report({ attemptId: "u1", memberId: "crew", hp: { center: 700000, left: 350000, right: 350000 } });
  const stray = report({ attemptId: "u2", hp: { center: 600000, left: 300000, right: 300000 } });
  const entries = markTentative(chainDamage(full, [planned, lineup, stray]), {
    plannedIds: new Set(["p1"]),
    opening: [{ circuits: [1], crew: [{ memberId: "crew" }] }],
    scores: new Map([[planned.id, { score: 50000, baseScore: 100000 }]]), // score says 1M dealt
    fullHp: full,
  });
  assert.deepEqual(entries.map((e) => e.tentative?.reason ?? null), ["mismatch", null, "unplanned"]);
  // No plan at all: nothing is flagged as unplanned.
  assert.equal(markTentative(chainDamage(full, [stray]), { plannedIds: new Set() })[0].tentative, null);
});

test("compare: tentative runs are left out of the reference, and a tentative run says so", () => {
  const rs = [
    report({ attemptId: "p1", team: ["a", "b", "c"], hp: { center: 500000, left: 250000, right: 250000 } }), // 1M over 2t, planned
    report({ attemptId: "u1", team: ["a", "b", "c"], hp: { center: 400000, left: 200000, right: 200000 } }), // unplanned
  ];
  const data = { reports: rs, cells: [{ leaderSlot: 1, circuit: 1, attemptIds: ["p1"] }], roundStats, templates };
  const c = compareRun({ ...base, circuit: 1, team: ["a", "b", "c"], damage: 1000000, planned: false }, data);
  assert.equal(c.reference.attempts, 1);
  assert.equal(c.reference.perTicket, 500000);
  assert.equal(c.leftOut, 1);
  assert.equal(c.tentative.reason, "unplanned");
  const text = describeComparison(c, { leaderName: "Brock" }).join("\n");
  assert.match(text, /⚠ Tentative \(unplanned run\)/);
  assert.match(text, /\(1 run, 1 tentative left out\)/);
  // Score and HP drop disagree on this run.
  const odd = compareRun({ ...base, circuit: 1, team: ["a", "b", "c"], damage: 1000000, scoreDamage: 1000000,
    hpBefore: { center: 1000000, left: 500000, right: 500000 }, hpAfter: { center: 900000, left: 450000, right: 450000 } }, data);
  assert.equal(odd.tentative.reason, "mismatch");
});

test("compare: a team new to this leader falls back to its runs in the most recent earlier challenge", () => {
  const otherStats = [{ roundNumber: 1, points: 50000, middleHp: 4000000, sideHp: 2000000 }];
  const no4 = { name: "Pasio Gym Battle No. 4", reports: [report({ leaderSlot: 5, team: ["a", "b", "c"], hp: { center: 3000000, left: 1500000, right: 1500000 } })], roundStats: otherStats };
  const no5 = { name: "Pasio Gym Battle No. 5", reports: [report({ leaderSlot: 7, team: ["c", "b", "q"], hp: { center: 3600000, left: 1800000, right: 1800000 } })], roundStats: otherStats };
  const c = compareRun({ ...base, leaderSlot: 4, team: ["a", "b", "c"], damage: 1000000 }, { reports, roundStats, templates, earlier: [no5, no4] });
  assert.equal(c.basis, "earlier");
  assert.equal(c.from, "No. 5");
  assert.equal(c.reference.perTicket, 400000); // 800K over 2t, with No. 5's own HP
  assert.match(describeComparison(c, { leaderName: "Misty" }).join("\n"), /\*\*Rock A\*\* has no Misty runs yet; from No\. 5: \*\*400K\/ticket\*\*/);
  // Runs on this leader in the current challenge win over the fallback.
  assert.equal(compareRun({ ...base, team: ["a", "b", "c"], damage: 1 }, { reports, roundStats, templates, earlier: [no5] }).basis, "team");
  assert.equal(challengeShortName("New Challenge (8/1/2026)"), "New Challenge (8/1/2026)");
  assert.equal(challengeEntries(no5).length, 1);
});
