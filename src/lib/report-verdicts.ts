// Compares reported attacks with the rotations they can have been, one after the other in the chains' worker (chain-results.ts).
import { useEffect, useMemo, useState } from "react";
import type { BattlePlan, BattleReport } from "./battle-plan";
import { useChainResults, type ChainJob } from "./chain-results";
import type { ChainSources } from "./play-chain";
import { expectedJobs, startJobs, verdictOf, type ReportedAttack, type ReviewedReports, type RunVerdict } from "./reported-rotations";
import { fetchReportReviews, reviewReport } from "./report-reviews-data";

const NONE: readonly ChainJob[] = [], NO_STARTS: readonly ReportedAttack[] = [];
/** `sourcesOf` null: nothing is worked out. All three must keep their identity while nothing changed. `starts`: what the attacks before these left is worked out too. */
export function useReportVerdicts(attacks: readonly ReportedAttack[], plan: Pick<BattlePlan, "cells">, sourcesOf: ((slot: number) => ChainSources | null) | null, starts: readonly ReportedAttack[] = NO_STARTS) {
  const jobs = useMemo(() => {
    if (!sourcesOf) return NONE;
    const attemptsOf = (r: BattleReport) => plan.cells.find((c) => c.leaderSlot === r.leaderSlot && c.circuit === r.circuit)?.attempts ?? [];
    return [...expectedJobs(attacks, attemptsOf, sourcesOf), ...startJobs(starts, attemptsOf, sourcesOf)];
  }, [attacks, plan.cells, sourcesOf, starts]);
  const { answers, busy } = useChainResults(jobs);
  const verdicts = useMemo(() => new Map(attacks.map((run): [string, RunVerdict] => [run.entry.report.id, verdictOf(run, answers)])), [attacks, answers]);
  return { verdicts, answers, busy: busy.size };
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
