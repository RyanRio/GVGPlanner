// Finds a strong move order for a started battle (Simulator › Find a rotation). The search is BattlePlanner's searchRotation; it
// takes several seconds, so it runs in a worker (rotation-finder-worker.ts) and only the order comes back, to be played here like
// any other rotation. No clock: the number of actions is the user's estimate of how long the team survives.
import type { BattleSession } from "@battleplanner/engine";
import { settleByAverage } from "./enemy-health";
import type { RotationStep } from "./rotation-replay";

export const FINDER_ACTIONS = { min: 4, max: 16, usual: 9 } as const;

export interface FinderQuery { session: BattleSession; maxActions: number }
export type FinderReply = { steps: RotationStep[] } | { error: string };

type Search = Pick<typeof import("@battleplanner/engine"), "searchRotation">;

/** The search itself. Gauge isn't enforced, as a player waits for it; damage past an enemy's HP doesn't count, and
 *  an enemy leaves the field once average damage brings it down, so the order moves on to the others. */
export function findSteps(engine: Search, { session, maxActions }: FinderQuery, effort: { beamWidth?: number; tries?: number } = {}): RotationStep[] {
  const hp = session.enemies.map((e) => e.maxHp ?? 0);
  const found = engine.searchRotation({ ...session, battle: { ...session.battle, enforceGauge: false } },
    { maxActions, beamWidth: effort.beamWidth ?? 30, tries: effort.tries ?? 2500, enemyHp: hp, settle: settleByAverage });
  return found.steps.map(({ action }) => ({ kind: "action", label: action.label, actorId: action.actorPairId, actionId: action.id, targetId: session.target,
    selected: [], note: "", durationSeconds: 0, observed: null }));
}

/** findSteps off the page's own thread. `cancel` stops it; the promise then never settles. */
export function startFinder(query: FinderQuery): { steps: Promise<RotationStep[]>; cancel: () => void } {
  const worker = new Worker(new URL("./rotation-finder-worker.ts", import.meta.url), { type: "module" });
  const steps = new Promise<RotationStep[]>((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
    worker.onmessage = ({ data }: MessageEvent<FinderReply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data.steps));
    worker.postMessage(query);
  }).finally(() => worker.terminate());
  return { steps, cancel: () => worker.terminate() };
}
