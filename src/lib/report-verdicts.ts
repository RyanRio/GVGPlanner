// Compares reported attacks with the rotations they can have been, one after the other in the chains' worker (chain-results.ts).
import { useCallback, useEffect, useMemo, useState } from "react";
import type { BattlePlan, BattleReport } from "./battle-plan";
import { useChainResults, type ChainJob } from "./chain-results";
import type { ChainSources } from "./play-chain";
import { expectedJobs, overFull, overOwn, startJobs, verdictOf, type ReportedAttack, type ReviewedReports, type RunVerdict } from "./reported-rotations";
import { fetchReportReviews, reviewReport } from "./report-reviews-data";

const NONE: readonly ChainJob[] = [], NO_STARTS: readonly ReportedAttack[] = [];
/** `sourcesOf` null: nothing is worked out. All three must keep their identity while nothing changed. `starts`: what the attacks before these left is worked out too. */
export function useReportVerdicts(attacks: readonly ReportedAttack[], plan: Pick<BattlePlan, "cells">, sourcesOf: ((slot: number) => ChainSources | null) | null, starts: readonly ReportedAttack[] = NO_STARTS) {
  const attemptsOf = useCallback((r: BattleReport) => plan.cells.find((c) => c.leaderSlot === r.leaderSlot && c.circuit === r.circuit)?.attempts ?? [], [plan.cells]);
  const jobs = useMemo(() => (sourcesOf ? [...expectedJobs(attacks, attemptsOf, sourcesOf), ...startJobs(starts, attemptsOf, sourcesOf)] : NONE), [attacks, attemptsOf, sourcesOf, starts]);
  const { answers, busy, current } = useChainResults(jobs), done = current && !busy.size;
  // Those that did more than the player's own levels allow are played at full investment too, once it is known which.
  const again = useMemo(() => { const over = sourcesOf && done ? overOwn(attacks, answers) : []; return over.length ? expectedJobs(over, attemptsOf, sourcesOf!, "full") : NONE; }, [attacks, attemptsOf, sourcesOf, done, answers]);
  const full = useChainResults(again), fullDone = full.current && !full.busy.size;
  // And those that did more than that too on weaker enemies, where nobody said what the attempts before left.
  const last = useMemo(() => { const over = sourcesOf && done && fullDone ? overFull(attacks, answers, full.answers) : []; return over.length ? expectedJobs(over, attemptsOf, sourcesOf!, "weakened") : NONE; }, [attacks, attemptsOf, sourcesOf, done, fullDone, answers, full.answers]);
  const weakened = useChainResults(last);
  const verdicts = useMemo(() => new Map(attacks.map((run): [string, RunVerdict] => [run.entry.report.id, verdictOf(run, answers, full.answers, weakened.answers)])), [attacks, answers, full.answers, weakened.answers]);
  return { verdicts, answers, busy: busy.size + (full.current ? full.busy.size : again.length) + (weakened.current ? weakened.busy.size : last.length) };
}

/** The reports of a Gym Battle that an admin found to be fine, and how to add one. */
export function useReportReviews(challengeId: string): { reviewed: ReviewedReports; error: string; review: (reports: readonly BattleReport[]) => Promise<void> } {
  const [known, setKnown] = useState<{ of: string; reviewed: ReviewedReports } | null>(null), [error, setError] = useState("");
  const say = (e: unknown) => setError(e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e));
  useEffect(() => {
    let live = true;
    fetchReportReviews(challengeId).then((reviewed) => { if (live) setKnown({ of: challengeId, reviewed }); }, (e) => { if (live) say(e); });
    return () => { live = false; };
  }, [challengeId]);
  return {
    reviewed: known?.of === challengeId ? known.reviewed : null, error,
    review: async (reports) => {
      setError("");
      try {
        for (const r of reports) await reviewReport(challengeId, r);
        setKnown((k) => (k?.of === challengeId ? { ...k, reviewed: new Map([...(k.reviewed ?? []), ...reports.map((r): [string, number] => [r.id, r.revision])]) } : k));
      } catch (e) { say(e); }
    },
  };
}
