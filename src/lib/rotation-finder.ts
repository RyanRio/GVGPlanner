// Finds a strong move order for a team with BattlePlanner's search. In the rotation window (Find a rotation) the builds are the user's, so only
// the order is looked for. In the Rotations tab everyone is at full investment, so the sync grids and lucky skills are searched too: the
// best ones depend on the order. It takes a while, so it runs in workers (rotation-finder-worker.ts) and only the order and the builds come
// back, to be played here like any other rotation. The number of actions is the user's estimate of how long the team survives; how
// long fields last, the gauge, the enemies' turns and the MP refreshes it may count on follow from it (limitsOf).
import type { BattleSession, GaugeGainOf, RotationResult, SessionSetup } from "@battleplanner/engine";
import { settleByAverage, startHp } from "./enemy-health";
import type { RotationStep } from "./rotation-replay";

export const FINDER_ACTIONS = { min: 4, max: 30 } as const;
/** Actions a team gets with one ticket (90 seconds). Real 3-ticket attacks had 24 to 30. */
const ACTIONS_PER_TICKET = 9;
export const usualActions = (tickets: number) => ACTIONS_PER_TICKET * tickets;
/** Searches with grids that run side by side; the best one counts, because a single one can get stuck. */
const SEARCHES = 4;

/** `setup` without the mechanics, which are large and which a worker loads itself. */
export type FinderSetup = Omit<SessionSetup, "lookup">;
export type FinderQuery = { maxActions: number } & ({ session: BattleSession } | { setup: FinderSetup; seed: number });
export interface FoundRotation {
  steps: RotationStep[];
  /** Sync grid cells per pair, in the team's order, most important first; null = the builds were left alone. */
  grids: number[][] | null;
  /** Lucky skill per pair, in the team's order; null = left alone. */
  luckySkills: (number | null)[] | null;
  /** Average damage, none counted past an enemy's HP. */
  total: number;
}
export type FinderReply = { found: FoundRotation } | { error: string };

type Engine = Pick<typeof import("@battleplanner/engine"), "searchRotation" | "searchRotationAndGrids" | "luckySkillsFor" | "gaugeInTime" | "enemyTurnLimits" | "FIELD_SECONDS_PER_ACTION" | "SECONDS_PER_ACTION">;
/** What of a BattleKit the finder needs. */
type Search = { engine: Engine; gaugeGain: GaugeGainOf };
interface Effort { beamWidth?: number; tries?: number; rounds?: number; gridTries?: number }

/** What an attack of this many actions allows: gauge (with what the team gives itself back), fields that run out, enemy turns (no pair moves twice before the enemies act), and one lucky MP refresh for each ticket after the first. */
const limitsOf = ({ engine, gaugeGain }: Search, maxActions: number) => ({ maxActions, maxGauge: engine.gaugeInTime(maxActions * engine.SECONDS_PER_ACTION, true), gaugeGain,
  secondsPerAction: engine.FIELD_SECONDS_PER_ACTION, enemyTurns: engine.enemyTurnLimits(maxActions / ACTIONS_PER_TICKET), luck: Math.floor((maxActions - 1) / ACTIONS_PER_TICKET) });

const stepsOf = (engine: Engine, found: RotationResult): RotationStep[] => found.steps.map(({ action, lucky, fieldSeconds }) => ({ kind: "action", label: action.label, actorId: action.actorPairId, actionId: action.id,
  targetId: found.session.initialEnemies[0]!.id, selected: lucky ? [lucky.id] : [], note: "", durationSeconds: fieldSeconds ?? engine.FIELD_SECONDS_PER_ACTION, observed: null }));

/** The search for an order. Move Breaks stay up in it (Ryan, 2026-12-30): the enemies' order isn't known well enough to drop an order for it. The gauge is limited over the whole attack, not per move, as a player waits for it; damage past an enemy's HP doesn't count, and
 *  an enemy leaves the field once average damage brings it down, so the order moves on to the others. */
export function findSteps(kit: Search, { session, maxActions }: { session: BattleSession; maxActions: number }, effort: Effort = {}): RotationStep[] {
  const { enemyClock: _, ...battle } = session.battle;
  const found = kit.engine.searchRotation({ ...session, battle: { ...battle, enforceGauge: false } },
    { ...limitsOf(kit, maxActions), beamWidth: effort.beamWidth ?? 30, tries: effort.tries ?? 2500, enemyHp: startHp(session).map((hp) => hp ?? 0), settle: settleByAverage });
  return stepsOf(kit.engine, found).map((step) => ({ ...step, targetId: session.target }));
}

/** The search for an order, with the grids and lucky skills for it, on the same terms. */
export function findWithGrids(kit: Search, setup: SessionSetup, maxActions: number, seed: number, effort: Effort = {}): FoundRotation {
  const { enemyPace: _, ...stays } = setup;
  const found = kit.engine.searchRotationAndGrids({ ...stays, enforceGauge: false },
    { ...limitsOf(kit, maxActions), seed, beamWidth: effort.beamWidth ?? 14, tries: effort.tries ?? 1200, rounds: effort.rounds ?? 4, gridTries: effort.gridTries ?? 200, luckySkills: (pair) => kit.engine.luckySkillsFor(pair).map((s) => s.id), enemyHp: setup.enemyHp ?? [], settle: settleByAverage });
  return { steps: stepsOf(kit.engine, found), grids: found.builds.map((b) => b.selectedGridCellIds), luckySkills: found.builds.map((b) => b.luckySkillId ?? null), total: found.total };
}

/** The one with more damage; of two that do the same, the shorter one. */
export const betterFind = (a: FoundRotation, b: FoundRotation) => (b.total > a.total + 1 || (Math.abs(b.total - a.total) <= 1 && b.steps.length < a.steps.length) ? b : a);

/** One query off the page's own thread. `cancel` stops it; the promise then never settles. */
function runWorker(query: FinderQuery): { found: Promise<FoundRotation>; cancel: () => void } {
  const worker = new Worker(new URL("./rotation-finder-worker.ts", import.meta.url), { type: "module" });
  const found = new Promise<FoundRotation>((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
    worker.onmessage = ({ data }: MessageEvent<FinderReply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data.found));
    worker.postMessage(query);
  }).finally(() => worker.terminate());
  return { found, cancel: () => worker.terminate() };
}

export function startFinder(query: { session: BattleSession; maxActions: number }): { steps: Promise<RotationStep[]>; cancel: () => void } {
  const { found, cancel } = runWorker(query);
  return { steps: found.then((f) => f.steps), cancel };
}

/** Several searches with grids side by side, one processor core left free for the page. */
export function startGridFinder({ lookup: _, ...setup }: SessionSetup, maxActions: number): { found: Promise<FoundRotation>; cancel: () => void } {
  const searches = Array.from({ length: Math.max(1, Math.min(SEARCHES, (navigator.hardwareConcurrency || 2) - 1)) }, (_none, i) => runWorker({ setup, maxActions, seed: i + 1 }));
  const cancel = () => searches.forEach((s) => s.cancel());
  const found = Promise.all(searches.map((s) => s.found)).then((all) => all.reduce(betterFind), (e) => { cancel(); throw e; });
  return { found, cancel };
}
