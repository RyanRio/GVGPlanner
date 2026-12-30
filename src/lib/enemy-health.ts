// How much health each enemy has left through a rotation, and when it is down. Every hit rolls on its own, so what an enemy has left is
// a spread of values that is carried from hit to hit. An enemy that is down leaves the field: the engine then no longer hits it, and
// its spread reduction and "opponents on the field" effects follow. Where the rolls decide, someone has to say which way to count it.
// Once every enemy left may be down there is nothing to decide: the team goes on hitting until they surely are, and the chance is kept.
//
// The choice is kept among the action's picked outcomes ("faint:<enemy id>:down" or ":up"), so it is saved and played again with it.
// An enemy without a known HP never goes down by itself. Pure: no engine needed.
import type { BattleSession, SessionTurn } from "@battleplanner/engine";
import { HIT_CAP, hitRolls } from "./damage-distribution";

/** A chance below this, or as close to certain, isn't worth a decision. */
export const FAINT_CERTAIN = 0.01;
const STEPS = 2000;

export interface EnemyHealth {
  id: string;
  label: string;
  maxHp: number | null;
  /** Average health left, and with every roll so far high or low; 0 when down. Null without a known HP. */
  left: { mean: number; low: number; high: number } | null;
  /** Average damage so far, not capped at its HP. */
  dealt: number;
  down: boolean;
  /** Damage so far: how likely each 1/2000 of its HP is; together with `gone` this adds up to 1. */
  spread: Float64Array | null;
  /** How likely it is down although it isn't counted as down; only once every enemy left may be. */
  gone: number;
  /** Least and most damage so far. */
  range: [number, number];
}
/** An enemy that this action may bring down. */
export interface FaintCall {
  enemyId: string; label: string; chance: number;
  /** The way it is counted. */
  down: boolean;
  /** Every enemy left may be down, so nothing depends on it. */
  open: boolean;
  /** The rolls hardly matter, so there is nothing to choose. */
  certain: boolean;
  /** Someone chose it; otherwise the likelier way counts. */
  picked: boolean;
}
export interface TurnHealth { health: EnemyHealth[]; calls: FaintCall[] }

export const faintPick = (enemyId: string, down: boolean) => `faint:${enemyId}:${down ? "down" : "up"}`;
export const isFaintPick = (outcomeId: string) => outcomeId.startsWith("faint:");
/** The picked outcomes with another choice for this enemy. */
export const withFaintPick = (selected: readonly string[], enemyId: string, down: boolean) => [...selected.filter((id) => !id.startsWith(`faint:${enemyId}:`)), faintPick(enemyId, down)];
/** Whether the rotation relies on the rolls going this way. */
export const isGamble = (call: FaintCall) => !call.certain && !call.open;
/** As a lucky effect, like those of moves (`luckText` in rotation-replay.ts). */
export const faintLuck = (call: FaintCall) => `${Math.round((call.down ? call.chance : 1 - call.chance) * 100)}% chance: ${call.label} ${call.down ? "faints" : "survives"}`;

export const isFaintLuck = (luck: string) => /chance: .+ (faints|survives)$/.test(luck);
/** What a step goes by, in words. Whether the stage falls doesn't hang on an enemy fainting here (outcomeOf in attack-chain.ts), so it is no lucky effect. */
export const luckLine = (luck: string) => { const [, odds, what] = (isFaintLuck(luck) && luck.match(/^(.+?%) chance: (.+)$/)) || []; return what ? `Goes on as if ${what}, ${odds} likely` : `Counts on a ${luck}`; };

/** Nobody changes a spread, so enemies without damage share one, and both sides stay together as long as they take the same (hitSpread). */
const UNHURT = new Float64Array(STEPS);
UNHURT[0] = 1;

/** What an earlier attack left of the enemies. It is kept on the session, which the engine hands on as it is, so everything that reads health starts from it. */
export interface Carried { carried?: readonly EnemyHealth[] }

export const startHealth = (session: Pick<BattleSession, "initialEnemies"> & Carried): EnemyHealth[] => session.carried ? [...session.carried] : session.initialEnemies.map((e) => {
  const maxHp = e.maxHp || null, spread = maxHp ? UNHURT : null;
  return { id: e.id, label: e.label, maxHp, left: maxHp ? { mean: maxHp, low: maxHp, high: maxHp } : null, dealt: 0, down: Boolean(e.fainted), spread, gone: 0, range: [0, 0] };
});

/** One more hit: the damage spread below its HP, and the chance that the hit brings it down. */
function hitSpread(spread: Float64Array, maxHp: number, rolls: readonly number[]): { spread: Float64Array; chance: number } {
  const next = new Float64Array(STEPS);
  let gone = 0, first = 0, end = STEPS;
  while (first < STEPS && !spread[first]) first++;
  while (end > first && !spread[end - 1]) end--;
  for (const roll of rolls) {
    // Between two steps, both get a share, so the average stays right.
    const at = (roll / maxHp) * STEPS, whole = Math.floor(at + 1e-9), share = Math.max(0, at - whole);
    for (let i = first; i < end; i++) {
      const p = spread[i]! / rolls.length;
      if (!p) continue;
      if (i + whole < STEPS) next[i + whole]! += p * (1 - share); else gone += p * (1 - share);
      if (i + whole + 1 < STEPS) next[i + whole + 1]! += p * share; else gone += p * share;
    }
  }
  return { spread: next, chance: Math.min(1, gone) };
}

const total = (spread: Float64Array) => { let sum = 0; for (let i = 0; i < STEPS; i++) sum += spread[i]!; return sum; };
const downed = (e: EnemyHealth): EnemyHealth => ({ ...e, down: true, gone: 0, left: e.maxHp ? { mean: 0, low: 0, high: 0 } : null });

/** The last few answers, for the sides, which mostly take the same hits from the same start. */
let lastHits: { spread: Float64Array; maxHp: number; rolls: string; is: ReturnType<typeof hitSpread> }[] = [];
function sameHit(spread: Float64Array, maxHp: number, rolls: readonly number[]): ReturnType<typeof hitSpread> {
  const key = rolls.join(), known = lastHits.find((h) => h.spread === spread && h.maxHp === maxHp && h.rolls === key);
  if (known) return known.is;
  const is = hitSpread(spread, maxHp, rolls);
  lastHits = [{ spread, maxHp, rolls: key, is }, ...lastHits.slice(0, 2)];
  return is;
}

/** Health after a turn. `decide` says for each enemy it may bring down which way to count it. */
function afterTurn(health: readonly EnemyHealth[], turn: Pick<SessionTurn, "perEnemy">, decide: (id: string, chance: number) => Pick<FaintCall, "down" | "certain" | "picked">): TurnHealth {
  const hits = health.map((e) => {
    const hit = turn.perEnemy.find((h) => h.targetId === e.id);
    if (!hit || e.down) return { e, chance: e.gone, call: null };
    const rolls = hitRolls(hit);
    const range: [number, number] = [e.range[0] + Math.min(...rolls), e.range[1] + Math.max(...rolls)];
    const next = { ...e, range, dealt: e.dealt + rolls.reduce((s, r) => s + r, 0) / rolls.length };
    if (!e.maxHp || !e.spread) return { e: next, chance: 0, call: null };
    const { spread, chance: found } = sameHit(e.spread, e.maxHp, rolls);
    const chance = range[0] >= e.maxHp ? 1 : range[1] < e.maxHp ? 0 : Math.min(1, e.gone + found);
    return { e: { ...next, spread }, chance, call: chance > 0 ? { enemyId: e.id, label: e.label, chance, ...decide(e.id, chance) } : null };
  });
  const open = hits.every(({ e, chance }) => e.down || chance > FAINT_CERTAIN);
  const calls: FaintCall[] = [];
  return { calls, health: hits.map(({ e, chance, call }) => {
    if (!call) return e;
    const goesOn = open && !call.certain;
    calls.push({ ...call, open: goesOn, down: call.down && !goesOn });
    if (call.down && !goesOn) return downed(e);
    const maxHp = e.maxHp!, up = total(e.spread!);
    if (up < 1e-9) return downed(e);
    // Counted on to be still up, so the rolls that would have brought it down didn't happen.
    return goesOn ? { ...e, gone: chance } : { ...e, gone: 0, spread: e.spread!.map((p) => p / up), range: [e.range[0], Math.min(e.range[1], maxHp - 1)] as [number, number] };
  }).map((e) => {
    if (e.down || !e.maxHp || !e.spread) return e;
    const [low, high] = [Math.max(0, e.maxHp - e.range[1]), Math.max(0, e.maxHp - e.range[0])];
    let mean = 0;
    for (let i = 0; i < STEPS; i++) mean += e.spread[i]! * (e.maxHp - (i * e.maxHp) / STEPS);
    return { ...e, left: { mean: Math.min(high, Math.max(low, mean)), low, high } };
  }) };
}

const rule = (chance: number, picks: readonly string[], id: string): Pick<FaintCall, "down" | "certain" | "picked"> => {
  const certain = chance >= 1 - FAINT_CERTAIN || chance <= FAINT_CERTAIN;
  const pick = certain ? null : picks.includes(faintPick(id, true)) ? true : picks.includes(faintPick(id, false)) ? false : null;
  return { certain, picked: pick !== null, down: pick ?? chance >= 0.5 };
};

/** After damage that somebody stated instead of playing it: the same for every enemy's rolls, in the order of `health`. */
export function takeDamage(health: readonly EnemyHealth[], damage: readonly number[]): EnemyHealth[] {
  let now = [...health];
  // One hit does no more than the cap, so more is taken off in several.
  for (let left = damage.map((d) => Math.max(0, d)); left.some((d) => d > 0); left = left.map((d) => Math.max(0, d - HIT_CAP))) {
    const perEnemy = now.flatMap((e, i) => { const hit = Math.min(HIT_CAP, left[i] ?? 0); return hit > 0 && !e.down ? [{ targetId: e.id, range: [hit, hit] as [number, number], rolls: [{ roll: 1, damage: hit }] }] : []; });
    if (!perEnemy.length) break;
    now = afterTurn(now, { perEnemy }, (id, chance) => rule(chance, [], id)).health;
  }
  return now;
}

/** The same battle is asked about several times: its health, its lucky effects, what the next attack starts from. */
const worked = new WeakMap<object, { length: number; last: unknown; initialEnemies: unknown; carried: unknown; turns: TurnHealth[] }>();
/** Health after each turn of a battle as it was recorded: whoever the battle has as fainted is down. */
export function healthOf(session: Pick<BattleSession, "initialEnemies" | "history"> & Carried): TurnHealth[] {
  const { history, initialEnemies, carried } = session, known = worked.get(history), last = history.at(-1);
  // The engine adds a turn to its own copy of the battle, so the length and last turn tell whether it is still the same one.
  if (known && known.length === history.length && known.last === last && known.initialEnemies === initialEnemies && known.carried === carried) return known.turns;
  let health = startHealth(session);
  const turns = history.map((turn) => {
    const now = readTurn(health, turn);
    health = now.health;
    return now;
  });
  worked.set(history, { length: history.length, last, initialEnemies, carried, turns });
  return turns;
}
/** Notes the health after each turn that whoever played the battle worked out already. The history has to be its own. Only the last turn keeps the spread of the damage, which is most of the memory. */
export function keepHealth<S extends Pick<BattleSession, "initialEnemies" | "history"> & Carried>(session: S, turns: TurnHealth[]): S {
  const { history, initialEnemies, carried } = session;
  worked.set(history, { length: history.length, last: history.at(-1), initialEnemies, carried, turns: turns.map((t, i) => (i === turns.length - 1 ? t : { ...t, health: t.health.map((e) => ({ ...e, spread: null })) })) });
  return session;
}
/** What the enemies have left after the last turn. */
export const healthAtEnd = (session: Pick<BattleSession, "initialEnemies" | "history"> & Carried): EnemyHealth[] => healthOf(session).at(-1)?.health ?? startHealth(session);
/** Average HP each enemy starts this attack with, in the session's order; null when its HP isn't known. */
export const startHp = ({ carried, initialEnemies }: Pick<BattleSession, "initialEnemies"> & Carried): (number | null)[] => initialEnemies.map((e, i) => (carried ? carried[i]!.left?.mean ?? null : e.maxHp || null));

export function readTurn(health: readonly EnemyHealth[], turn: Pick<SessionTurn, "perEnemy" | "enemiesAfter" | "selectedOutcomeIds">): TurnHealth {
  const fainted = (id: string) => Boolean(turn.enemiesAfter.find((e) => e.id === id)?.fainted);
  const now = afterTurn(health, turn, (id, chance) => {
    const own = rule(chance, turn.selectedOutcomeIds, id);
    return { ...own, down: fainted(id) || (own.certain && own.down) };
  });
  // Enemies marked by hand, for those whose HP isn't known.
  return { ...now, health: now.health.map((e) => (fainted(e.id) && !e.down ? downed(e) : !fainted(e.id) && e.down && !e.maxHp ? { ...e, down: false } : e)) };
}

/** Takes enemies off the field, in the last recorded turn too. */
export function faintEnemies(session: BattleSession, ids: readonly string[]): BattleSession {
  if (!ids.length) return session;
  const faint = (enemies: BattleSession["enemies"]) => enemies.map((e) => (ids.includes(e.id) ? { ...e, fainted: true } : e));
  const enemies = faint(session.enemies), up = enemies.filter((e) => !e.fainted);
  const battle = <B extends BattleSession["battle"]>(b: B): B => ({ ...b, opponentsOnField: up.length });
  const last = session.history.at(-1);
  const target = up.find((e) => e.id === session.target) ?? up[0];
  return {
    ...session, enemies, battle: battle(session.battle), target: target?.id ?? session.target,
    context: (target ? { ...session.context, enemy: target } : session.context) as BattleSession["context"],
    history: last ? [...session.history.slice(0, -1), { ...last, after: battle(last.after), enemiesAfter: faint(last.enemiesAfter) }] : session.history,
  };
}

/** The rule for the action played last: whoever it brings down leaves the field. `health` = before that action, `picks` = the picked outcomes, when the turn doesn't have them all. */
export function settleTurn(session: BattleSession, health: readonly EnemyHealth[], { picks, faint = faintEnemies }: { picks?: readonly string[]; faint?: typeof faintEnemies } = {}): TurnHealth & { session: BattleSession } {
  const turn = session.history.at(-1)!;
  const now = afterTurn(health, turn, (id, chance) => rule(chance, picks ?? turn.selectedOutcomeIds, id)), ids = now.health.filter((e, i) => e.down && !health[i]!.down).map((e) => e.id);
  return { ...now, session: ids.length ? faint(session, ids) : session };
}

/** The same rule by averages, for the rotation search: `dealt` = average damage so far to each enemy, in the session's order. */
export const settleByAverage = (session: BattleSession & Carried, dealt: readonly number[]): BattleSession => {
  const hp = startHp(session);
  return faintEnemies(session, session.enemies.filter((e, i) => !e.fainted && hp[i] && dealt[i]! >= hp[i]!).map((e) => e.id));
};

export const allDown = (session: Pick<BattleSession, "enemies">) => session.enemies.every((e) => e.fainted);
