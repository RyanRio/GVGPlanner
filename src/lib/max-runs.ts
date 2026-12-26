// Works out rotations at full investment (max-rotation.ts) one after the other, for the Rotations tab and the team cards. The damage
// engine only loads once there is something to work out.
import { useEffect, useState } from "react";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import type { GymChallenge, PairCatalog } from "../types";
import type { MaxContext, MaxRun } from "./max-rotation";
import type { BuildAccess } from "./member-builds-data";
import { withDraft, type RotationDraft } from "./rotation-builds";
import type { RotationRecipe } from "./rotation-replay";
import { damagePerTicket, isChain, type EnemyFigure, type RotationEntry, type RotationRunSource } from "./rotation-list";

export type MaxResult = MaxRun | { error: string };
export interface MaxJob { key: string; cacheKey: string; source: RotationRunSource; context: MaxContext }

export const maxKey = (entry: Pick<RotationEntry, "slot">, run: Pick<RotationRunSource, "key">) => `${entry.slot}|${run.key}`;

const before = (source: RotationRunSource): RotationRunSource[] => (source.before ? [...before(source.before), source.before] : []);

interface MaxOptions { exported: ChallengeExport; challenge: GymChallenge; circuit: number; access: BuildAccess; catalog: PairCatalog; cheer: boolean }
export const maxContext = (slot: number, { exported, challenge, circuit, access, catalog, cheer }: MaxOptions): MaxContext => (
  { battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "", access, catalog, cheer });

export function maxJobs(entries: readonly RotationEntry[], options: MaxOptions): MaxJob[] {
  const { circuit, cheer } = options;
  return entries.flatMap((entry) => entry.runs.map((source): MaxJob => ({
    key: maxKey(entry, source), source, cacheKey: [entry.slot, source.key, source.saved.id, circuit, cheer, source.team?.id, source.team?.defaultGear, ...before(source).map((r) => `${r.team?.id}:${r.team?.defaultGear}`)].join("|"),
    context: maxContext(entry.slot, options),
  })));
}

/** Results by enemy data, then builds; both are replaced when they change, which drops the old figures. */
const cache = new WeakMap<object, WeakMap<object, Map<string, MaxResult>>>();
function resultsFor({ battles, access }: MaxContext): Map<string, MaxResult> {
  const byAccess = cache.get(battles) ?? new WeakMap<object, Map<string, MaxResult>>();
  cache.set(battles, byAccess);
  const results = byAccess.get(access) ?? new Map<string, MaxResult>();
  byAccess.set(access, results);
  return results;
}

/** Tickets a setup run is taken to cost. */
const SETUP_TICKETS = 1;

/**
 * What a run is ranked by. One made for prepared enemies counts with the ticket its setup run costs, or on fresh enemies without it,
 * whichever is more per ticket.
 */
export function rankedRun(run: Pick<MaxRun, "total" | "figures"> & { fresh: Pick<MaxRun, "total" | "figures"> | null }, tickets: number): { total: number; tickets: number; figures: readonly EnemyFigure[]; setup: "none" | "counted" | "skipped" } {
  const prepared = { total: run.total, tickets: tickets + (run.fresh ? SETUP_TICKETS : 0), figures: run.figures };
  if (!run.fresh) return { ...prepared, setup: "none" };
  return run.fresh.total / tickets >= prepared.total / prepared.tickets ? { total: run.fresh.total, figures: run.fresh.figures, tickets, setup: "skipped" } : { ...prepared, setup: "counted" };
}

/** Whether it is made for enemies an earlier run prepared, with a figure for fresh enemies next to it. */
export const afterSetup = (r: MaxResult | undefined) => Boolean(r && "fresh" in r && r.fresh);

/** Whether to look at it with its setup when nobody chose: whichever does more, and without one when that changes nothing. */
export const setupPays = (run: Pick<MaxRun, "total"> & { fresh: Pick<MaxRun, "total"> | null }) => Boolean(run.fresh && run.total > run.fresh.total * 1.001);

/** Runs of a rotation with unsaved builds or gear in one attack. Unlike the saved ones' they aren't kept. */
export async function playDraft(sources: readonly RotationRunSource[], attack: number, draft: RotationDraft, context: MaxContext): Promise<{ recipe: RotationRecipe; runs: MaxRun[] }> {
  const { playAtMax, savedRecipe } = await import("./max-rotation");
  const recipe = withDraft(await savedRecipe(sources[0]!.saved, context), attack, draft);
  const changed = (r: RotationRunSource): RotationRunSource => ({ ...r, saved: { ...r.saved, recipe }, before: r.before && changed(r.before) });
  const runs: MaxRun[] = [];
  for (const source of sources) runs.push(await playAtMax(changed(source), context));
  return { recipe, runs };
}

/** `jobs` must keep its identity while nothing changed. Results appear one by one. */
export function useMaxRuns(jobs: readonly MaxJob[]): ReadonlyMap<string, MaxResult> {
  const [results, setResults] = useState<ReadonlyMap<string, MaxResult>>(new Map());
  useEffect(() => {
    let stale = false;
    const done = new Map<string, MaxResult>();
    const open: MaxJob[] = [];
    for (const job of jobs) {
      const known = resultsFor(job.context).get(job.cacheKey);
      if (known) done.set(job.key, known); else open.push(job);
    }
    setResults(new Map(done));
    if (open.length) void (async () => {
      let drawn = performance.now();
      const engine = import("./max-rotation");
      for (const job of open) {
        let result: MaxResult;
        try {
          result = await (await engine).playAtMax(job.source, job.context);
          resultsFor(job.context).set(job.cacheKey, result);
        } catch (e) { result = { error: e instanceof Error ? e.message : String(e) }; }
        if (stale) return;
        done.set(job.key, result);
        if (performance.now() - drawn < 40 && job !== open.at(-1)) continue;
        setResults(new Map(done));
        await new Promise((resolve) => setTimeout(resolve));
        drawn = performance.now();
      }
    })();
    return () => { stale = true; };
  }, [jobs]);
  return results;
}

/** A rotation's damage per ticket; undefined while a run is still being worked out, null when one can't be. */
export function damageOf(entry: RotationEntry, result: (run: RotationRunSource) => MaxResult | undefined): number | null | undefined {
  const runs = entry.runs.map((r) => ({ r, result: result(r) }));
  if (runs.some((x) => !x.result)) return undefined;
  if (runs.some((x) => "error" in x.result!)) return null;
  // The attacks of a chain belong together: all their damage by all their tickets.
  if (isChain(entry)) return runs.reduce((s, x) => s + (x.result as MaxRun).total, 0) / runs.reduce((s, x) => s + x.r.tickets, 0);
  return damagePerTicket(runs.map((x) => rankedRun(x.result as MaxRun, x.r.tickets)));
}
