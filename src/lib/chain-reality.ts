// What is known about a chain's attempts besides their rotations: what members reported, and what a team did before. A battle can be
// planned with only teams and tickets, and every report replaces what was expected of that attempt. Pure, without the engine.
import type { BattleAttempt, BattleReport } from "./battle-plan";
import type { ClearRun } from "./clear-check";

/** Average damage of an attempt without a rotation, to the center and to each side. */
export interface KnownDamage { center: number; side: number; /** Where it comes from, without a period. */ by: string }
/** One attempt that was played in game. */
export interface ReportedRun {
  attemptId: string; memberId: string;
  /** After it; null for an enemy nobody reported. */
  hp: BattleReport["hp"];
  /** The planned team with the planned tickets, so its planned effects count. */
  asPlanned: boolean;
  skipped: boolean;
}
export interface ChainReality { known: Readonly<Record<string, KnownDamage>>; /** In the order they were played. */ reported: readonly ReportedRun[] }

const runs = (n: number) => `${n} recorded ${n === 1 ? "run" : "runs"} of this team`;
/** By attempt id, from the clear check's figures for the same attempts (clear-check.ts). */
export function knownDamage(list: readonly ClearRun[]): Record<string, KnownDamage> {
  return Object.fromEntries(list.flatMap(({ id, damage, calculated }): [string, KnownDamage][] => {
    if (damage) {
      const by = damage.source === "measured" ? `By ${runs(damage.samples)}` : damage.source === "scaled" ? "By this team's damage with other tickets" : "By the team's own estimate";
      return [[id, { center: damage.center, side: damage.side, by: `${by}${damage.from ? ` in ${damage.from}` : ""}` }]];
    }
    return calculated ? [[id, { ...calculated, by: "By this team's calculated damage" }]] : [];
  }));
}

/** `ordered`: a battle's reports in play order. One that only says that somebody started isn't known yet. */
export function reportedRuns(attempts: readonly BattleAttempt[], ordered: readonly BattleReport[]): ReportedRun[] {
  return ordered.flatMap((r) => {
    const planned = attempts.find((a) => a.id === r.attemptId), skipped = r.status === "skipped", nothing = !r.cleared && r.hp.center === null && r.hp.left === null && r.hp.right === null;
    if (r.status === "void" || (r.status === "in_progress" && nothing) || (skipped && !planned)) return [];
    return [{ attemptId: r.attemptId, memberId: r.memberId, hp: r.cleared ? { center: 0, left: 0, right: 0 } : { ...r.hp }, skipped,
      asPlanned: Boolean(planned) && r.tickets === planned!.tickets && (!r.team.length || !planned!.team.length || samePairs(r.team, planned!.team)) }];
  });
}
const samePairs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
