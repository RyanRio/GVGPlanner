import assert from "node:assert/strict";
import test from "node:test";
import { battleRuleKey, emptyBattlePlan, getCell } from "../../src/lib/battle-plan";
import type { BattleReport } from "../../src/lib/battle-plan";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";
import { applyOp, buildTeam, clearEstimates, diffPlans, parseAttempt, parseEstimate, resolveLeader, type Ctx } from "./agent-ops";

const challenge = {
  id: "ch1",
  name: "Test",
  leaders: [
    { slotNumber: 1, leaderName: "Brock", weaknessType: "Water" },
    { slotNumber: 2, leaderName: "Misty", weaknessType: "Electric" },
  ],
  modifiers: { modifier1: "A", modifier2: "B", modifier3: "C" },
} as GymChallenge;
const pair = (pairId: string) => ({ pairId, label: pairId, syncLevel: 5, isEx: true, rawValue: "4|x|5|0|1|0" });
const members = [
  { id: "alice", displayName: "Alice", pairs: [pair("p1"), pair("p2"), pair("p3")] },
  { id: "bob", displayName: "Bob", pairs: [pair("p1"), pair("p4")] },
] as unknown as ImportedMember[];
const catalog = new Map(["p1", "p2", "p3", "p4"].map((id) => [id, { pairId: id, label: id.toUpperCase() } as CatalogPair]));
const team: TeamTemplate = {
  id: "t1", name: "Water hitters", types: ["Water"], challengeId: null, leaderSlot: null, purpose: "attack",
  slots: [{ pairId: "p1", alternates: [] }, { pairId: "p2", alternates: [] }, { pairId: "p3", alternates: [] }],
  estimates: {}, notes: "",
};
const ctx: Ctx = { challenge, members, templates: [team], catalog };

test("attempt specs resolve members, teams and pair ids", () => {
  const a = parseAttempt(ctx, "Alice:attack:2:3:@Water hitters");
  assert.deepEqual([a.memberId, a.purpose, a.tickets, a.day, a.team, a.notes], ["alice", "attack", 2, 3, ["p1", "p2", "p3"], "Water hitters"]);
  const s = parseAttempt(ctx, "bob:s:1:-:p1,p4");
  assert.deepEqual([s.memberId, s.purpose, s.day, s.team], ["bob", "setup", null, ["p1", "p4"]]);
  assert.throws(() => parseAttempt(ctx, "bob:attack:2:-:@Water hitters"), /can't field/);
  assert.throws(() => parseAttempt(ctx, "carol:attack:2"), /No member/);
  assert.throws(() => parseAttempt(ctx, "alice:attack:4"), /Tickets/);
  assert.throws(() => parseAttempt(ctx, "alice:attack:2:-:p1,nope"), /Unknown pair/);
});

test("leaders resolve by slot, name or weakness", () => {
  assert.equal(resolveLeader(challenge, 2), 2);
  assert.equal(resolveLeader(challenge, "brock"), 1);
  assert.equal(resolveLeader(challenge, "electric"), 2);
  assert.throws(() => resolveLeader(challenge, "gary"), /not found/);
});

test("set protects the battle and keeps reported attempts; fill copies forward unprotected", () => {
  let plan = emptyBattlePlan();
  plan = applyOp(ctx, plan, [], { op: "set", leader: 1, circuit: 7, attempts: ["bob:setup:1", "alice:attack:3:-:@Water hitters"] }).plan;
  const c7 = getCell(plan, 1, 7);
  assert.equal(c7.overridden, true);
  assert.equal(c7.attempts.length, 2);
  const filled = applyOp(ctx, plan, [], { op: "fill", leader: 1, circuit: 7, rules: "all", through: 9 });
  assert.match(filled.notes[0], /C8, C9/);
  assert.equal(getCell(filled.plan, 1, 9).attempts.length, 2);
  assert.equal(getCell(filled.plan, 1, 9).overridden, false);
  assert.notEqual(getCell(filled.plan, 1, 9).attempts[0].id, c7.attempts[0].id);

  // add --forward at C8 carries the extra attack only into later circuits with C8's rule
  const fwd = applyOp(ctx, filled.plan, [], { op: "add", leader: 1, circuit: 8, attempt: "alice:attack:2", forward: true });
  assert.equal(getCell(fwd.plan, 1, 8).attempts.length, 3);
  const rule = (c: number) => battleRuleKey(challenge, c, 1);
  for (let c = 9; c <= 15; c++)
    assert.equal(getCell(fwd.plan, 1, c).attempts.length, rule(c) === rule(8) ? 3 : c === 9 ? 2 : 0, `C${c}`);
  assert.ok([10, 11, 12, 13, 14, 15].some((c) => rule(c) === rule(8)), "fixture should repeat C8's rule later");

  // reported attempt survives a later set; removing it is refused
  const reported = getCell(plan, 1, 7).attempts[0];
  const reports = [{ attemptId: reported.id, leaderSlot: 1, circuit: 7, status: "completed" } as BattleReport];
  const reset = applyOp(ctx, plan, reports, { op: "set", leader: 1, circuit: 7, attempts: ["alice:attack:1"] }).plan;
  assert.deepEqual(getCell(reset, 1, 7).attempts.map((a) => a.tickets), [1, 1]);
  assert.equal(getCell(reset, 1, 7).attempts[0].id, reported.id);
  assert.throws(() => applyOp(ctx, plan, reports, { op: "remove", leader: 1, circuit: 7, position: 1 }), /has a report/);
  assert.throws(() => applyOp(ctx, plan, reports, { op: "clear", leader: 1, circuit: 7 }), /has reports/);

  assert.equal(diffPlans(ctx, plan, plan, []).length, 0);
  assert.equal(diffPlans(ctx, plan, reset, reports).length, 1);
});

test("team-save builds templates with estimates, alternates and leader pinning", () => {
  assert.deepEqual(parseEstimate("3=12.5/6"), [3, { center: 12.5e6, side: 6e6 }]);
  const t = buildTeam(ctx, { name: "Bolt", type: "electric", pairs: ["p1", "p4"], alternates: { 2: ["p2"] }, leaderSlot: 2, estimates: ["2=8/4"] });
  assert.deepEqual(t.types, ["Electric"]);
  assert.equal(t.challengeId, "ch1");
  assert.deepEqual(t.slots[1], { pairId: "p4", alternates: ["p2"] });
  assert.deepEqual(t.estimates[2], { center: 8e6, side: 4e6 });
  const updated = buildTeam(ctx, { name: "water hitters", type: "off-type", pairs: ["p1", "p2", "p3"] });
  assert.equal(updated.id, "t1");
  assert.deepEqual(updated.types, []);
  // Updating without --type keeps the types; comma lists and "all" are accepted.
  assert.deepEqual(buildTeam(ctx, { name: "Water hitters", pairs: ["p1", "p2", "p3"] }).types, ["Water"]);
  assert.deepEqual(buildTeam(ctx, { name: "Setup", type: "rock, ground", pairs: ["p1"], purpose: "setup" }).types, ["Rock", "Ground"]);
  assert.deepEqual(buildTeam(ctx, { name: "Cheer", type: "all", pairs: ["p1"], purpose: "cheer" }).types, []);
  assert.deepEqual(clearEstimates({ ...t, estimates: { 1: t.estimates[2]!, 2: t.estimates[2]! } }, [2]).estimates, { 1: { center: 8e6, side: 4e6 } });
  assert.deepEqual(clearEstimates(t).estimates, {});
  assert.throws(() => clearEstimates(t, [4]));
  assert.throws(() => buildTeam(ctx, { name: "New one", pairs: ["p1"] }), /--type is required/);
  assert.throws(() => buildTeam(ctx, { name: "x", type: "Wter", pairs: ["p1"] }), /Unknown type/);
  assert.throws(() => buildTeam(ctx, { name: "x", type: "Water", pairs: ["p1", "p1"] }), /same pair/);
});

test("availability import: replaces imported entries only, validates shapes and zones", async () => {
  const { planAvailabilityImport } = await import("./agent-ops");
  const members = [
    { id: "ryan", displayName: "Ryan" },
    { id: "justwally", displayName: "JustWally" },
  ] as unknown as ImportedMember[];
  const describe = (e: { kind: string; startTime: string | null; endTime: string | null; startAt: string | null }) =>
    `${e.kind} ${e.startAt ?? `${e.startTime}-${e.endTime}`}`;
  const valid = (z: string) => ["America/Los_Angeles", "Australia/Perth"].includes(z);
  const current = {
    profiles: [{ memberId: "ryan", timezone: "America/Los_Angeles", note: null }],
    entries: [
      { id: "old", memberId: "ryan", source: "import", kind: "free" as const, days: null, startDate: null, endDate: null, startTime: "17:00", endTime: "24:00", startAt: null, endAt: null, note: null },
      { id: "mine", memberId: "ryan", source: "discord", kind: "busy" as const, days: null, startDate: "2026-12-03", endDate: "2026-12-03", startTime: "13:00", endTime: "15:00", startAt: null, endAt: null, note: null },
    ],
  };
  const plan = planAvailabilityImport(
    { members },
    {
      members: [
        { member: "Ryan", entries: [{ kind: "free", startTime: "18:00", endTime: "24:00" }] },
        { member: "justwally", timezone: "Australia/Perth", note: "Military", entries: [{ kind: "free", startAt: "2026-12-04T03:00:00Z", endAt: "2026-12-04T15:00:00Z" }] },
        { member: "nobody", timezone: "UTC" },
        { member: "justwally" },
      ],
    },
    current,
    describe,
    valid,
  );
  assert.deepEqual(plan.removeIds, ["old"]);
  assert.deepEqual(plan.inserts.map((i) => [i.member_slug, i.entry.kind, i.entry.startTime ?? i.entry.startAt]), [
    ["ryan", "free", "18:00"],
    ["justwally", "free", "2026-12-04T03:00:00.000Z"],
  ]);
  assert.deepEqual(plan.profiles, [{ member_slug: "justwally", timezone: "Australia/Perth", note: "Military" }]);
  assert.match(plan.lines.join("\n"), /Ryan \(ryan\) — keeps 1 entry added in Discord\n  - free 17:00-24:00\n  \+ free 18:00-24:00/);
  assert.equal(plan.problems.length, 2);
  // Re-importing the same entries is a no-op.
  const again = planAvailabilityImport(
    { members },
    { members: [{ member: "ryan", entries: [{ kind: "free", startTime: "17:00", endTime: "24:00" }] }] },
    current,
    describe,
    valid,
  );
  assert.deepEqual([again.removeIds, again.inserts, again.lines], [[], [], []]);
  assert.throws(() =>
    planAvailabilityImport({ members }, { members: [{ member: "ryan", entries: [{ kind: "free", startTime: "09:00", endTime: "09:00" }] }] }, current, describe, valid).problems.forEach((p) => {
      throw new Error(p);
    }),
  /needs startTime and endTime/);
});
