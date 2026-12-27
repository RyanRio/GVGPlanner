// Rotations that only exist as reports: every leader, team and number of tickets that members attacked with, and whether a saved rotation
// explains it. They are read from the reports each time and never saved, so a corrected report corrects them too. Pure, without the engine.
import { isTeam, pairsKey, rotationsOfRun } from "../../shared/report-rotations.mjs";
import { withRotation, type AttemptPlay, type RotationOption } from "./attempt-play";
import type { BattleAttempt, BattlePlan, BattleReport } from "./battle-plan";
import { reportedRuns } from "./chain-reality";
import { positions, type CellSummary, type DamageEntry } from "./damage-log";
import type { ChainJob, ChainAnswer } from "./chain-results";
import { chainOf } from "./chain-results";
import type { ChainSources } from "./play-chain";

/** `team`: nobody said which team it was. `rotation`: none is saved for it. `review`: it did more than any saved one can, also at 5/5.
 * `levels`: only more than with the levels and builds known here, so those may be older than what the player used. */
export type ReportMark = "team" | "rotation" | "review" | "levels";
export const MARK_TEXT: Record<ReportMark, string> = { team: "Needs team", rotation: "Needs rotation", review: "Needs rotation review", levels: "Check levels" };
/** Damage above a rotation's best rolls by more than this isn't explained by a few HP or a rounded figure. */
export const OVER_BEST = 1.1;

export interface ReportedAttack {
  entry: DamageEntry;
  planned: BattleAttempt | null;
  /** What was played before it in the same battle. */
  earlier: readonly BattleReport[];
  /** Saved rotations it can have been, the likeliest first. */
  options: readonly RotationOption[];
}
export interface ReportedRotation { key: string; slot: number; pairIds: readonly string[]; tickets: number; runs: ReportedAttack[] }

interface Playable { key: string; pairIds: readonly string[]; tickets: number; ids: string[]; option: RotationOption }
const playable = (options: readonly RotationOption[]): Playable[] => options.map((option) => ({ key: option.key, pairIds: option.pairIds, tickets: option.tickets, ids: option.run.versions.map((v) => v.id), option }));

/** Every reported attack, in the order it was played in its battle. Ones marked as possibly wrong are left out. */
export function reportedAttacks(cells: readonly CellSummary[], plan: Pick<BattlePlan, "cells">, optionsOf: (slot: number) => readonly RotationOption[]): ReportedAttack[] {
  const bySlot = new Map<number, Playable[]>();
  const rotations = (slot: number) => { if (!bySlot.has(slot)) bySlot.set(slot, playable(optionsOf(slot))); return bySlot.get(slot)!; };
  return cells.flatMap((cell) => {
    const attempts = plan.cells.find((c) => c.leaderSlot === cell.leaderSlot && c.circuit === cell.circuit)?.attempts ?? [];
    return cell.entries.flatMap((entry, i): ReportedAttack[] => {
      const { report } = entry;
      if (report.purpose !== "attack" || report.status !== "completed" || report.uncertain) return [];
      const planned = attempts.find((a) => a.id === report.attemptId) ?? null;
      return [{ entry, planned, earlier: cell.entries.slice(0, i).map((e) => e.report), options: rotationsOfRun(report, planned, rotations(report.leaderSlot)).map((r) => r.option) }];
    });
  });
}

/** The same leader, team and tickets as one, those used most often first; attacks without a team apart. */
export function reportedRotations(attacks: readonly ReportedAttack[]): { rotations: ReportedRotation[]; withoutTeam: ReportedAttack[] } {
  const found = new Map<string, ReportedRotation>();
  for (const run of attacks) {
    const { team, leaderSlot: slot, tickets } = run.entry.report;
    if (!isTeam(team)) continue;
    const key = `${slot}:${tickets}:${pairsKey(team)}`, known = found.get(key);
    if (known) known.runs.push(run); else found.set(key, { key, slot, pairIds: team, tickets, runs: [run] });
  }
  return { rotations: [...found.values()].sort((a, b) => b.runs.length - a.runs.length || a.slot - b.slot || a.tickets - b.tickets), withoutTeam: attacks.filter((r) => !isTeam(r.entry.report.team)) };
}

const attemptOf = (report: BattleReport, option: RotationOption | undefined, play?: AttemptPlay): BattleAttempt => {
  const attempt: BattleAttempt = { id: report.attemptId, memberId: report.memberId, purpose: report.purpose, tickets: report.tickets, day: null, team: [...report.team], notes: "", ...(play ? { play } : {}) };
  // Its own number of tickets, also when the rotation is made for another.
  return option ? { ...withRotation(attempt, option), tickets: report.tickets } : attempt;
};
/** Only a cheer somebody reported counts; one that wasn't mentioned is named as a possible cause instead. */
const cheered = (report: BattleReport) => Boolean(report.cheerMemberId || report.cheerPairId);
export const jobKey = (run: ReportedAttack, option: RotationOption) => `${run.entry.report.id}:${option.key}`;
export const startKey = (run: ReportedAttack) => `start:${run.entry.report.id}`;

type AttemptsOf = (report: BattleReport) => readonly BattleAttempt[];
type SourcesOf = (slot: number) => ChainSources | null;
/** Reports as attempts of the plan: with the planned moves, or what they leave, if that team was used; else with the rotation they match. */
export function playedAttempts(reports: readonly BattleReport[], planned: readonly BattleAttempt[], options: readonly RotationOption[]): BattleAttempt[] {
  const rotations = playable(options);
  return reports.map((r) => {
    const plan = planned.find((a) => a.id === r.attemptId) ?? null, option = rotationsOfRun(r, plan, rotations)[0]?.option;
    if (plan?.play && !(option && option.key !== plan.play.rotation)) return { ...plan, tickets: r.tickets };
    return option ? attemptOf(r, option) : plan ? { ...plan, tickets: r.tickets } : attemptOf(r, undefined);
  });
}

/** A reported attack as each rotation it can have been, on what the attacks before it left: by the player who did it, or with `players` false at full investment. */
export function expectedJobs(runs: readonly ReportedAttack[], attemptsOf: AttemptsOf, sourcesOf: SourcesOf, players = true): ChainJob[] {
  return runs.flatMap((run) => {
    const { report } = run.entry, sources = run.options.length && comparable(run) ? sourcesOf(report.leaderSlot) : null;
    if (!sources) return [];
    const before = playedAttempts(run.earlier, attemptsOf(report), sources.options);
    return run.options.map((option): ChainJob => {
      const attempt = attemptOf(report, option), own = run.planned?.play?.rotation === option.key ? run.planned.play : null, play = { ...(own ?? attempt.play), cheer: cheered(report) || Boolean(own?.cheer) };
      return { key: jobKey(run, option), attempts: [...before, { ...attempt, play }], sources, slot: report.leaderSlot, circuit: report.circuit, players, brief: true, reality: { known: {}, reported: reportedRuns(before, run.earlier) } };
    });
  });
}
/** What the attacks before one left on the enemies, to start a rotation for it from; none where nobody knows what they did. */
export function startJobs(runs: readonly ReportedAttack[], attemptsOf: AttemptsOf, sourcesOf: SourcesOf): ChainJob[] {
  return runs.flatMap((run) => {
    const { report } = run.entry, sources = run.earlier.length ? sourcesOf(report.leaderSlot) : null;
    const attempts = sources ? playedAttempts(run.earlier, attemptsOf(report), sources.options) : [];
    if (!sources || !attempts.some((a) => a.play)) return [];
    return [{ key: startKey(run), attempts, sources, slot: report.leaderSlot, circuit: report.circuit, players: true, reality: { known: {}, reported: reportedRuns(attempts, run.earlier) } }];
  });
}

/** The HP before and after is known for an enemy, so there is something to compare. */
const seen = ({ entry }: ReportedAttack) => positions.map((p) => entry.damage[p] !== null);
export const comparable = (run: ReportedAttack) => seen(run).some(Boolean);

export interface Expected { option: RotationOption; /** On average, and with the best rolls. Neither counts past the enemies' HP. */ mean: number; best: number }
/** What a rotation does there to the enemies whose HP was reported; null until it is worked out, or when it can't be. */
export function expectedOf(run: ReportedAttack, option: RotationOption, answer: ChainAnswer | undefined): Expected | null {
  const steps = chainOf(answer)?.played.steps, at = steps?.at(-1), known = seen(run);
  if (!at || at.damage === null || at.id !== run.entry.report.attemptId) return null;
  // Its HP before is what was reported, else the full HP.
  const { report, damage, hpAfter } = run.entry;
  let mean = 0, best = 0;
  for (const [i, p] of positions.entries()) {
    const enemy = at.health[i];
    if (!known[i] || !enemy?.left) continue;
    const start = damage[p]! + (report.cleared ? 0 : hpAfter[p] ?? 0);
    mean += Math.max(0, start - enemy.left.mean); best += Math.max(0, start - enemy.left.low);
  }
  return { option, mean, best };
}

export interface RunVerdict { /** Damage to the enemies whose HP is known. */ real: number; /** One of them fell, so it is a minimum. */ atLeast: boolean; /** The rotation that comes closest. */ closest: Expected | null; /** More than every rotation can, also at full investment. */ over: boolean;
  /** More than with what is known of the player, but not at full investment: the rotation that comes closest there. */ levels: Expected | null; /** Not every rotation is worked out yet. */ busy: boolean }
const nearest = (expected: readonly Expected[], real: number): Expected | null => (expected.length ? expected.reduce((a, b) => (Math.abs(b.mean - real) < Math.abs(a.mean - real) ? b : a)) : null);
const beats = (expected: readonly Expected[], real: number) => expected.length > 0 && expected.every((e) => real > e.best * OVER_BEST);
/** `full`: the same rotations at full investment, only needed for a run that did more than the player's own. */
export function verdictOf(run: ReportedAttack, answers: ReadonlyMap<string, ChainAnswer>, full: ReadonlyMap<string, ChainAnswer>): RunVerdict {
  const real = positions.reduce((sum, p) => sum + (run.entry.damage[p] ?? 0), 0), atLeast = positions.some((p) => run.entry.killed[p]);
  if (!comparable(run)) return { real, atLeast, closest: null, over: false, levels: null, busy: false };
  const expectedIn = (from: ReadonlyMap<string, ChainAnswer>) => run.options.flatMap((o) => expectedOf(run, o, from.get(jobKey(run, o))) ?? []);
  const open = (from: ReadonlyMap<string, ChainAnswer>) => run.options.some((o) => !from.has(jobKey(run, o)));
  const expected = expectedIn(answers), closest = nearest(expected, real);
  if (open(answers) || !beats(expected, real)) return { real, atLeast, closest, over: false, levels: null, busy: open(answers) };
  if (open(full)) return { real, atLeast, closest, over: false, levels: null, busy: true };
  const best = expectedIn(full), over = !best.length || beats(best, real);
  return { real, atLeast, closest, over, levels: over ? null : nearest(best, real), busy: false };
}
/** Runs that did more than the player's own rotations can, for which full investment has to be worked out. */
export const overOwn = (runs: readonly ReportedAttack[], answers: ReadonlyMap<string, ChainAnswer>): ReportedAttack[] => runs.filter((run) => verdictOf(run, answers, new Map()).busy && run.options.every((o) => answers.has(jobKey(run, o))));

/** A clear that was reported: the tickets of its attacks in order, and who played them. */
export interface RealClear { slot: number; circuit: number; tickets: number; pattern: string; memberIds: string[] }
/** Battles that members cleared; ones with a report that may be wrong are left out. */
export const realClears = (cells: readonly CellSummary[]): RealClear[] => cells.flatMap(({ cleared, entries, leaderSlot: slot, circuit }) => {
  const last = entries.findIndex((e) => e.report.cleared), runs = entries.slice(0, last + 1).map((e) => e.report);
  return !cleared || last < 0 || runs.some((r) => r.uncertain) ? [] : [{ slot, circuit, tickets: runs.reduce((s, r) => s + r.tickets, 0), pattern: runs.map((r) => r.tickets).join("-"), memberIds: [...new Set(runs.map((r) => r.memberId))] }];
});

/** Average damage of runs to the center and to each side. An enemy that fell counts with what it had left, one that was down before not at all. */
export function averageDamage(entries: readonly DamageEntry[]): { center: number; side: number } {
  const of = (list: readonly (typeof positions)[number][]) => { const values = entries.flatMap((e) => list.flatMap((p) => (e.damage[p] !== null && (e.exact[p] || e.killed[p]) ? [e.damage[p]!] : []))); return values.length ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : 0; };
  return { center: of(["center"]), side: of(["left", "right"]) };
}

/** What a member did with a team that has no moves saved, on one battle. */
export interface ReportedDamage { memberId: string; pairIds: readonly string[]; tickets: number; circuit: number; /** Nobody attacked before it. */ first: boolean; damage: { center: number; side: number }; runs: number }
/** `battleOf`: the same for battles with the same enemies and rule. Runs whose score says otherwise don't count. */
export function reportedDamage(attacks: readonly ReportedAttack[], battleOf: (slot: number, circuit: number) => string): ReportedDamage[] {
  const groups = new Map<string, ReportedAttack[]>();
  for (const run of attacks) {
    const { report, tentative } = run.entry;
    if (!isTeam(report.team) || run.options.length || tentative?.reason === "mismatch") continue;
    const key = JSON.stringify([report.memberId, pairsKey(report.team), report.tickets, run.earlier.length === 0, battleOf(report.leaderSlot, report.circuit)]);
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  return [...groups.values()].flatMap((runs): ReportedDamage[] => {
    const { report } = runs[0]!.entry, damage = averageDamage(runs.map((r) => r.entry));
    return damage.center || damage.side ? [{ memberId: report.memberId, pairIds: report.team, tickets: report.tickets, circuit: report.circuit, first: runs[0]!.earlier.length === 0, damage, runs: runs.length }] : [];
  });
}

/** A battle as it was played, to save as one rotation: with the moves where they are known, else the reported damage until they are. */
export function playedRotation(cell: CellSummary, planned: readonly BattleAttempt[], options: readonly RotationOption[]): BattleAttempt[] {
  const entries = cell.entries.filter((e) => e.report.status === "completed"), attempts = playedAttempts(entries.map((e) => e.report), planned, options);
  return attempts.map((a, i): BattleAttempt => {
    const { report } = entries[i]!, own = { ...a, id: crypto.randomUUID(), memberId: "", tickets: report.tickets, team: [...report.team], day: null };
    const { ends } = a.play ?? {};
    // What it was planned to leave stays, with the damage it really did.
    if (ends && !ends.hp && !ends.damage) return { ...own, notes: "", play: { ends: { ...ends, damage: averageDamage([entries[i]!]) } } };
    if (a.play) return { ...own, notes: "" };
    return { ...own, notes: report.rotationText ?? "", play: { ends: { defenseRank: 0, specialDefenseRank: 0, rebuffRanks: 0, damage: averageDamage([entries[i]!]) }, reported: true } };
  });
}

/** Reports an admin looked at, with the revision that was seen: a report that is changed later counts again. null: not known here. */
export type ReviewedReports = ReadonlyMap<string, number> | null;
export function markOf(run: ReportedAttack, verdict: RunVerdict | null, reviewed: ReviewedReports): ReportMark | null {
  const { report } = run.entry;
  if (!isTeam(report.team)) return "team";
  if (!run.options.length) return "rotation";
  if (!reviewed || reviewed.get(report.id) === report.revision) return null;
  return verdict?.over ? "review" : verdict?.levels ? "levels" : null;
}

/** What else can explain more damage than a rotation does, checked before its order is doubted. */
export function otherCauses({ entry, planned, earlier }: ReportedAttack, hasScore: boolean): string[] {
  const { report, tentative } = entry, causes: string[] = [];
  if (tentative?.reason === "mismatch") causes.push(`${tentative.text.replace(/\.$/, "")}, so a report before it may be missing`);
  else if (!hasScore) causes.push("Check for a missing report: without a score, damage nobody reported counts for this attack");
  if (planned?.team.length && pairsKey(planned.team) !== pairsKey(report.team)) causes.push("Another team was planned, so check that this one is right");
  if (!cheered(report)) causes.push("No cheer was reported, which adds up to 50%");
  if (report.setupBefore && !earlier.some((r) => r.purpose === "setup")) causes.push("It followed a setup run that has no report");
  causes.push("Levels don't explain it, but the player's gear may be better than what is counted here");
  return causes;
}
