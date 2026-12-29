// Reported attacks without a rotation, or with more damage than theirs does (src/lib/reported-rotations.ts).
//   npm.cmd run test:reported-rotations
import assert from "node:assert/strict";
import test from "node:test";
import { emptyBattlePlan, type BattleAttempt, type BattlePlan, type BattleReport } from "../../src/lib/battle-plan";
import type { ChainAnswer } from "../../src/lib/chain-results";
import { summarizeChallenge } from "../../src/lib/damage-log";
import type { ChainSources } from "../../src/lib/play-chain";
import { withSavedMoves, type RotationOption } from "../../src/lib/attempt-play";
import { wasCheered } from "../../shared/report-rotations.mjs";
import { averageDamage, expectedJobs, jobKey, markOf, otherCauses, playedAttempts, playedRotation, realClears, reportedAttacks, reportedDamage, reportedRotations, startJobs, overFull, overOwn, verdictOf } from "../../src/lib/reported-rotations";

const TEAM = ["a", "b", "c"], OTHER = ["a", "b", "d"];
const challenge = { roundStats: [{ roundNumber: 1, points: 0, middleHp: 100_000_000, sideHp: 50_000_000 }] };
let n = 0;
const report = (extra: Partial<BattleReport> = {}): BattleReport => ({ id: `r${++n}`, revision: 1, attemptId: `t${n}`, leaderSlot: 1, circuit: 1, memberId: "m", purpose: "attack", tickets: 1, day: 1, team: TEAM, status: "completed", cleared: false,
  hp: { center: 80_000_000, left: 50_000_000, right: 50_000_000 }, notes: "", updatedAt: new Date(1e12 + n * 1000).toISOString(), ...extra });
const option = (key: string, pairIds = TEAM, tickets: 1 | 2 | 3 = 1): RotationOption => ({ key, name: key, tickets, pairIds, run: { saved: { id: `${key}-v2` }, versions: [{ id: `${key}-v2` }, { id: `${key}-v1` }] } as unknown as RotationOption["run"] });
const plan = (attempts: BattleAttempt[] = []): BattlePlan => ({ ...emptyBattlePlan(), cells: attempts.length ? [{ leaderSlot: 1, circuit: 1, overridden: false, notes: "", attempts }] : [] });
const attacks = (reports: BattleReport[], options: RotationOption[] = [], p = plan()) => reportedAttacks(summarizeChallenge(challenge, p, reports), p, () => options);
const answer = (id: string, left: [number, number][]): ChainAnswer => ({ since: null, played: { steps: [{ id, damage: 1, health: left.map(([mean, low]) => ({ left: { mean, low, high: mean } })) }] } }) as unknown as ChainAnswer;

/** The player is at full investment already. */
const both = (run: Parameters<typeof verdictOf>[0], answers: Parameters<typeof verdictOf>[1]) => verdictOf(run, answers, answers);

test("the same pairs with the same tickets are one, in any order, the most used first", () => {
  const { rotations, withoutTeam } = reportedRotations(attacks([report({ team: OTHER }), report(), report({ team: ["c", "a", "b"], circuit: 1 }), report({ tickets: 2 }), report({ team: [] }), report({ uncertain: true }), report({ purpose: "setup" }), report({ status: "void" })]));
  assert.deepEqual(rotations.map((r) => [r.pairIds, r.tickets, r.runs.length]), [[TEAM, 1, 2], [OTHER, 1, 1], [TEAM, 2, 1]]);
  assert.equal(withoutTeam.length, 1);
});

test("marks: no team, no rotation, more than its best rolls; an admin's look counts until the report changes", () => {
  const one = option("one"), r = report(), [run] = attacks([r], [one]), quiet = new Map<string, number>();
  assert.equal(markOf(attacks([report({ team: [] })])[0]!, null, quiet), "team");
  assert.equal(markOf(attacks([report()], [option("x", OTHER), option("y", TEAM, 2)])[0]!, null, quiet), "rotation");
  const against = (best: number) => both(run!, new Map([[jobKey(run!, one), answer(r.attemptId, [[90_000_000, 100_000_000 - best], [50_000_000, 50_000_000], [50_000_000, 50_000_000]])]]));
  // 20M was reported.
  assert.deepEqual([against(19_000_000).over, against(17_000_000).over, against(17_000_000).closest!.best, against(17_000_000).closest!.mean], [false, true, 17_000_000, 10_000_000]);
  const over = against(17_000_000);
  assert.equal(markOf(run!, over, quiet), "review");
  assert.equal(markOf(run!, over, new Map([[r.id, 1]])), null);
  assert.equal(markOf({ ...run!, entry: { ...run!.entry, report: { ...r, revision: 2 } } }, over, new Map([[r.id, 1]])), "review");
  assert.equal(markOf(run!, over, null), null);
});

test("it only needs a look when it did more than every rotation of the team, so a better order saved for it ends that", () => {
  const list = [option("weak"), option("better")], r = report(), [run] = attacks([r], list);
  const answers = new Map([[jobKey(run!, list[0]!), answer(r.attemptId, [[90e6, 88e6], [50e6, 50e6], [50e6, 50e6]])]]);
  assert.deepEqual([both(run!, answers).busy, both(run!, answers).over], [true, false]);
  answers.set(jobKey(run!, list[1]!), answer(r.attemptId, [[81e6, 79e6], [50e6, 50e6], [50e6, 50e6]]));
  const v = both(run!, answers);
  assert.deepEqual([v.busy, v.over, v.closest!.option.key], [false, false, "better"]);
  // One that can't be worked out says nothing.
  assert.equal(both(run!, new Map(list.map((o): [string, ChainAnswer] => [jobKey(run!, o), { error: "x" }]))).over, false);
});

test("more than with the player's own levels, but not at 5/5, is about their levels", () => {
  const one = option("one"), r = report(), [run] = attacks([r], [one]), quiet = new Map<string, number>();
  const at = (best: number) => new Map([[jobKey(run!, one), answer(r.attemptId, [[90e6, 100e6 - best], [50e6, 50e6], [50e6, 50e6]])]]), own = at(5e6);
  // 20M was reported.
  assert.deepEqual([overOwn([run!], own).length, overOwn([run!], at(19e6)).length, overOwn([run!], new Map()).length], [1, 0, 0]);
  const waiting = verdictOf(run!, own, new Map());
  assert.deepEqual([waiting.busy, markOf(run!, waiting, quiet)], [true, null]);
  const levels = verdictOf(run!, own, at(25e6));
  assert.deepEqual([levels.over, levels.levels!.best, levels.closest!.best, markOf(run!, levels, quiet), markOf(run!, levels, new Map([[r.id, 1]]))], [false, 25e6, 5e6, "levels", null]);
  assert.equal(markOf(run!, verdictOf(run!, own, at(15e6)), quiet), "review");
  assert.equal(expectedJobs([run!], () => [], () => ({ options: [one] }) as unknown as ChainSources, "full")[0]!.players, false);
});

test("after a setup nobody described, it only needs a look when weakened enemies don't explain it either", () => {
  const one = option("one"), setup = report({ purpose: "setup", team: OTHER, hp: { center: 100e6, left: 50e6, right: 50e6 } }), r = report(), [run] = attacks([setup, r], [one]), quiet = new Map<string, number>();
  const at = (best: number) => new Map([[jobKey(run!, one), answer(r.attemptId, [[100e6 - best / 2, 100e6 - best], [50e6, 50e6], [50e6, 50e6]])]]), low = at(5e6);
  assert.deepEqual(run!.unknown, [OTHER]);
  // 20M was reported.
  assert.deepEqual([overFull([run!], low, low).length, overFull([run!], low, new Map()).length, overFull([run!], low, at(25e6)).length], [1, 0, 0]);
  assert.equal(markOf(run!, verdictOf(run!, low, low), quiet), null);
  const setupDid = verdictOf(run!, low, low, at(25e6));
  assert.deepEqual([setupDid.over, setupDid.setup!.best, markOf(run!, setupDid, quiet), markOf(run!, setupDid, new Map([[r.id, 1]]))], [false, 25e6, "setup", null]);
  assert.equal(markOf(run!, verdictOf(run!, low, low, at(15e6)), quiet), "review");
  // The most its pairs can leave, by their tags; a setup without a report can have left everything.
  const tags = { a: ["Stat Drop: Defense: All Opponents"], b: ["Rebuff: Rock"], d: ["Interference: Trap"] }, byId = new Map(Object.entries(tags).map(([pairId, t]) => [pairId, { pairId, tags: t }]));
  const sources = { options: [one], challenge: { leaders: [{ slotNumber: 1, weaknessType: "Rock" }] }, catalog: { byId } } as unknown as ChainSources, start = (x: typeof run) => expectedJobs([x!], () => [], () => sources, "weakened")[0]!.attempts.at(-1)!.play!.before;
  assert.deepEqual(start(run), { defenseRank: -6, specialDefenseRank: 0, rebuffRanks: 3, conditions: ["Trapped"] });
  assert.equal(start(attacks([report({ setupBefore: true })], [one])[0])!.specialDefenseRank, -6);
  assert.equal(expectedJobs([run!], () => [], () => sources, "full")[0]!.attempts.at(-1)!.play!.before, undefined);
  // One whose effects are planned is known.
  const planned: BattleAttempt = { id: "p9", memberId: "m", purpose: "setup", tickets: 1, day: null, team: OTHER, notes: "", play: { ends: { defenseRank: -2, specialDefenseRank: 0, rebuffRanks: 0 } } };
  assert.deepEqual(attacks([{ ...setup, attemptId: "p9" }, report()], [one], plan([planned]))[0]!.unknown, []);
});

test("an order that does nothing under the circuit's rule isn't the one that was played", () => {
  const one = option("one"), r = report(), [run] = attacks([r], [one]), none = new Map([[jobKey(run!, one), answer(r.attemptId, [[100e6, 100e6], [50e6, 50e6], [50e6, 50e6]])]]), v = both(run!, none);
  assert.deepEqual([v.over, v.idle, markOf(run!, v, new Map())], [false, true, "rotation"]);
});

test("a cheer the bot only wrote in the notes counts", () => {
  assert.deepEqual([{ cheerPairId: "z" }, { notes: "left HP estimated (cut off in screenshot) · Cheer: Ash" }, { notes: "Cheer: Ash" }, { notes: "no Cheer: here" }, { notes: "Cheer:" }, {}].map(wasCheered), [true, true, true, false, false, false]);
});

test("only enemies whose HP was reported are compared", () => {
  const one = option("one"), r = report({ hp: { center: 80_000_000, left: null, right: null } }), [run] = attacks([r], [one]);
  const v = both(run!, new Map([[jobKey(run!, one), answer(r.attemptId, [[85e6, 82e6], [10e6, 5e6], [10e6, 5e6]])]]));
  assert.deepEqual([v.real, v.closest!.mean, v.closest!.best, v.over], [20e6, 15e6, 18e6, true]);
  assert.equal(both(attacks([report({ hp: { center: null, left: null, right: null } })], [one])[0]!, new Map()).busy, false);
});

test("a run is played by its member on what was reported before it, with a cheer only if one was reported", () => {
  const one = option("one"), planned: BattleAttempt = { id: "p1", memberId: "m", purpose: "setup", tickets: 1, day: null, team: OTHER, notes: "", play: { ends: { defenseRank: -6, specialDefenseRank: 0, rebuffRanks: 0 } } };
  const first = report({ attemptId: "p1", purpose: "setup", team: OTHER, hp: { center: 100e6, left: 50e6, right: 50e6 } }), second = report({ cheerPairId: "z" }), sources = { options: [one] } as unknown as ChainSources;
  const p = plan([planned]), runs = attacks([first, second], [one], p), [job, ...rest] = expectedJobs(runs, () => [planned], () => sources);
  assert.equal(rest.length, 0);
  assert.deepEqual([job!.attempts.map((a) => a.id), job!.attempts[1]!.play, job!.players, job!.reality!.reported.map((r) => [r.attemptId, r.asPlanned])], [["p1", second.attemptId], { rotation: "one", version: "one-v2", cheer: true }, true, [["p1", true]]]);
  assert.equal(job!.attempts[0]!.play, planned.play);
  assert.equal(startJobs(runs, () => [planned], () => sources)[0]!.attempts.length, 1);
  assert.equal(startJobs(runs, () => [], () => sources).length, 0);
  // Played with another team than planned, so what was planned doesn't count.
  assert.equal(playedAttempts([{ ...first, team: TEAM }], [planned], [one])[0]!.play!.rotation, "one");
});

test("other causes come first: a missing report, another team, a cheer nobody mentioned", () => {
  const planned: BattleAttempt = { id: "p2", memberId: "m", purpose: "attack", tickets: 1, day: null, team: OTHER, notes: "" }, [run] = attacks([report({ attemptId: "p2", setupBefore: true })], [], plan([planned]));
  const causes = otherCauses(run!, false);
  assert.ok(causes[0]!.includes("missing report") && causes[1]!.includes("Another team") && causes[2]!.includes("cheer") && causes[3]!.includes("setup run"));
  assert.ok(!otherCauses(run!, true)[0]!.includes("missing report"));
});

const HP = (center: number, left: number, right = left) => ({ center: center * 1e6, left: left * 1e6, right: right * 1e6 });
test("real clears: attacks in order with who played them, none with a report that may be wrong", () => {
  const one = report({ memberId: "x", hp: HP(40, 20) }), two = report({ memberId: "y", tickets: 2, cleared: true, hp: HP(0, 0) });
  assert.deepEqual(realClears(summarizeChallenge(challenge, plan(), [one, two])), [{ slot: 1, circuit: 1, tickets: 3, pattern: "1-2", memberIds: ["x", "y"] }]);
  assert.deepEqual(realClears(summarizeChallenge(challenge, plan(), [{ ...one, uncertain: true }, two])), []);
  assert.deepEqual(realClears(summarizeChallenge(challenge, plan(), [one])), []);
});

test("reported damage is a member's own, by what came before it, and only without a rotation", () => {
  const list = [report({ hp: HP(80, 50) }), report({ circuit: 2, hp: HP(60, 40, 44) }), report({ circuit: 2, team: OTHER, hp: HP(30, 40, 44) })];
  const two = { roundStats: [1, 2].map((roundNumber) => ({ ...challenge.roundStats[0]!, roundNumber })) };
  const of = (options: RotationOption[]) => reportedDamage(reportedAttacks(summarizeChallenge(two, plan(), list), plan(), () => options), () => "same");
  assert.deepEqual(of([]).map((r) => [r.pairIds, r.first, r.runs, r.damage]), [[TEAM, true, 2, { center: 30e6, side: 4e6 }], [OTHER, false, 1, { center: 30e6, side: 0 }]]);
  assert.deepEqual(of([option("one")]).map((r) => r.pairIds), [OTHER]);
  // An enemy that was down before says nothing.
  const cell = summarizeChallenge(challenge, plan(), [report({ hp: HP(50, 0, 50) }), report({ hp: HP(20, 0, 30) })])[0]!;
  assert.deepEqual(averageDamage([cell.entries[1]!]), { center: 30e6, side: 20e6 });
});

test("a cleared battle becomes a rotation: moves where they are known, reported damage until they are", () => {
  const one = report({ hp: HP(40, 20) }), two = report({ team: OTHER, tickets: 2, cleared: true, hp: HP(0, 0), rotationText: "Sync first" });
  const [cell] = summarizeChallenge(challenge, plan(), [one, two]), known = option("one"), attempts = playedRotation(cell!, [], [known]);
  assert.deepEqual(attempts.map((a) => [a.tickets, a.memberId, a.play?.rotation ?? null, a.play?.ends?.damage ?? null, a.play?.reported ?? false, a.notes]), [[1, "", "one", null, false, ""], [2, "", null, { center: 40e6, side: 20e6 }, true, "Sync first"]]);
  assert.equal(withSavedMoves(attempts, [known]), attempts);
  const later = withSavedMoves(attempts, [known, option("wrong", OTHER, 1), option("two", ["d", "b", "a"], 2)]);
  assert.deepEqual([later[0], later[1]!.play], [attempts[0], { rotation: "two", version: "two-v2" }]);
});
