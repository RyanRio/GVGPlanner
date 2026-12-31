// How a single attack does next to what is saved already: its place among the attacks for the same leader, circuit and investment, and
// the full clears of that battle with it in the place of one of their attacks. Everything is worked out as a chain (chain-results.ts),
// on fresh enemies or on what the attacks before it leave. Pure, without the engine.
import type { BattleAttempt } from "./battle-plan";
import type { PlayedAttempts } from "./play-chain";

export type Attack = Pick<BattleAttempt, "tickets" | "team" | "play">;
const samePairs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** The attempts with the attack in the place of each one by the same team, one place at a time. */
export const withAttack = (attempts: readonly BattleAttempt[], attack: Attack): BattleAttempt[][] => attempts.flatMap((a, at) => {
  if (!samePairs(a.team, attack.team)) return [];
  // What the enemies have before it belongs to its place, not to its moves.
  const { before } = a.play ?? {};
  return [attempts.map((x, i) => (i === at ? { ...x, tickets: attack.tickets, team: [...attack.team], play: { ...attack.play, ...(before ? { before } : {}) } } : x))];
});

export interface ClearResult { /** Tickets of the attacks that are needed, "1-3". */ pattern: string; tickets: number; kind: PlayedAttempts["outcome"]["kind"]; /** HP left on average. */ left: number }
export function clearResult(attempts: readonly Pick<BattleAttempt, "id" | "tickets">[], played: Pick<PlayedAttempts, "steps" | "health" | "outcome">): ClearResult {
  const over = new Set(played.steps.filter((s) => s.over).map((s) => s.id)), used = attempts.filter((a) => !over.has(a.id));
  return { pattern: used.map((a) => a.tickets).join("-"), tickets: used.reduce((sum, a) => sum + a.tickets, 0), kind: played.outcome.kind, left: played.health.reduce((sum, e) => sum + (e.down ? 0 : e.left?.mean ?? 0), 0) };
}
const ORDER = { falls: 0, maybe: 1, stands: 2, unknown: 3 };
/** Below 0 when `a` is better: a surer clear, then fewer tickets, then less HP left. */
export const compareClears = (a: ClearResult, b: ClearResult) => ORDER[a.kind] - ORDER[b.kind] || a.tickets - b.tickets || a.left - b.left;

export interface Ranked { id: string; perTicket: number }
/** Best first, with the place of `id`; equal ones share a place. */
export function placeOf(list: readonly Ranked[], id: string): { sorted: Ranked[]; place: number } {
  const sorted = [...list].sort((a, b) => b.perTicket - a.perTicket), own = sorted.find((r) => r.id === id);
  return { sorted, place: own ? 1 + sorted.filter((r) => r.perTicket > own.perTicket).length : 0 };
}
