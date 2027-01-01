// How a single attack does next to what is saved already: its place among the attacks for the same leader, circuit and investment, and
// the full clears of that battle with it in the place of one of their attacks. Everything is worked out as a chain (chain-results.ts),
// on fresh enemies or on what the attacks before it leave. Pure, without the engine.
import type { BattleAttempt } from "./battle-plan";
import type { PlayedAttempts } from "./play-chain";

export type Attack = Pick<BattleAttempt, "tickets" | "team" | "play">;
const samePairs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

export interface NamedAttack { id: string; name: string; attack: Attack }
export interface Trial {
  attempts: BattleAttempt[];
  /** Another attack that was swapped too, for one of its team with fewer tickets, and the clear with only that changed. */
  also: { id: string; name: string; without: BattleAttempt[] } | null;
}
const put = (attempts: readonly BattleAttempt[], at: number, attack: Attack) => attempts.map((x, i) => {
  if (i !== at) return x;
  // What the enemies have before it belongs to its place, not to its moves.
  const { before } = x.play ?? {};
  return { ...x, tickets: attack.tickets, team: [...attack.team], play: { ...attack.play, ...(before ? { before } : {}) } };
});
/**
 * The full clear with the attack in the place of each one by the same team, one place at a time. A better attack often saves its ticket
 * elsewhere (1-3 becomes 1-2), so each is also tried with one other attack swapped for a saved one of its team with fewer tickets.
 */
export const trialsOf = (attempts: readonly BattleAttempt[], attack: Attack, saved: readonly NamedAttack[]): Trial[] => attempts.flatMap((a, at) => {
  if (!samePairs(a.team, attack.team)) return [];
  const placed = put(attempts, at, attack);
  return [{ attempts: placed, also: null }, ...attempts.flatMap((other, i): Trial[] => (i === at ? [] : saved.filter((s) => s.attack.tickets < other.tickets && samePairs(s.attack.team, other.team))
    .map((s) => ({ attempts: put(placed, i, s.attack), also: { id: `${i} ${s.id}`, name: s.name, without: put(attempts, i, s.attack) } }))))];
}).sort((a, b) => Number(Boolean(a.also)) - Number(Boolean(b.also)));

/** The full clear once the rotation it is linked to is saved like this: every attack that plays it changes. Null when it has no link to it. */
export function linkedWith(attempts: readonly BattleAttempt[], line: string, attack: Attack): BattleAttempt[] | null {
  const places = attempts.flatMap((a, i) => (a.play?.rotation === line && !a.play.own ? [i] : []));
  return places.length ? places.reduce<BattleAttempt[]>((now, at) => put(now, at, attack), [...attempts]) : null;
}

/** The full clears with a link to the rotation, as they are once it is saved like this. */
export const linksOf = <C extends { attempts: readonly BattleAttempt[] }>(clears: readonly C[], line: string | null, attack: Attack): { clear: C; attempts: BattleAttempt[] }[] => clears.flatMap((clear) => {
  const attempts = line === null ? null : linkedWith(clear.attempts, line, attack);
  return attempts ? [{ clear, attempts }] : [];
});

export interface ClearResult { /** Tickets of the attacks that are needed, "1-3". */ pattern: string; tickets: number; kind: PlayedAttempts["outcome"]["kind"]; /** HP left on average. */ left: number }
export function clearResult(attempts: readonly Pick<BattleAttempt, "id" | "tickets">[], played: Pick<PlayedAttempts, "steps" | "health" | "outcome">): ClearResult {
  const over = new Set(played.steps.filter((s) => s.over).map((s) => s.id)), used = attempts.filter((a) => !over.has(a.id));
  return { pattern: used.map((a) => a.tickets).join("-"), tickets: used.reduce((sum, a) => sum + a.tickets, 0), kind: played.outcome.kind, left: played.health.reduce((sum, e) => sum + (e.down ? 0 : e.left?.mean ?? 0), 0) };
}
const ORDER = { falls: 0, maybe: 1, stands: 2, unknown: 3 };
/** Below 0 when `a` is better: a surer clear, then fewer tickets, then less HP left. */
export const compareClears = (a: ClearResult, b: ClearResult) => ORDER[a.kind] - ORDER[b.kind] || a.tickets - b.tickets || a.left - b.left;

/** The best trial. What the other attack's swap does by itself isn't this attack's doing, so there it has to be better than that. */
export const bestTrial = <T extends { result: ClearResult; without: ClearResult | null }>(tried: readonly T[]): T | undefined =>
  tried.filter((t) => !t.without || compareClears(t.result, t.without) < 0).sort((a, b) => compareClears(a.result, b.result))[0];
/** Worth showing first: a better clear, or one that may do it with fewer tickets. */
export const helps = (result: ClearResult, was: ClearResult) => (result.kind === "falls" || result.kind === "maybe") && (compareClears(result, was) < 0 || result.tickets < was.tickets);

export interface Ranked { id: string; perTicket: number }
/** Best first, with the place of `id`; equal ones share a place. */
export function placeOf(list: readonly Ranked[], id: string): { sorted: Ranked[]; place: number } {
  const sorted = [...list].sort((a, b) => b.perTicket - a.perTicket), own = sorted.find((r) => r.id === id);
  return { sorted, place: own ? 1 + sorted.filter((r) => r.perTicket > own.perTicket).length : 0 };
}
