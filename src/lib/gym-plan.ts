// Fills battles with attacks of the gym's members (GymPlanPanel.tsx), circuit by circuit, because the next circuit only opens once every
// leader is down. The rules:
//
// - A battle is cleared with as few tickets as possible, whoever they are from: a ticket saved early is a ticket saved.
// - With the same tickets, each attack goes to the player who can do the least later and is still enough. So a strong player is only
//   used where that takes fewer tickets, or where nobody weaker is enough.
// - Then fewer attacks.
// - Every attack gets a day: within everyone's days and daily limit, after the circuit before. Each circuit has its share of the days that
//   are left, by how many attacks it takes, and only goes on longer where it can't be cleared by then.
//   A battle that nobody is left for goes first in its circuit instead.
// - When tickets or days run out anyway, it starts over with the tickets of the players who were missing counted as worth more, and keeps
//   whichever plan gets further.
//
// What clears comes from the damage engine, which is slow, so it is asked through `Oracle` (gym-plan-engine.ts). Pure otherwise.
import { CLEARS, MOST_TICKETS } from "./clear-table";

/** An attack of a leader's rotations and who has its pairs. */
export interface PlanAttack {
  tickets: number;
  /** `power` = share of the enemies of the leader's last circuit it takes for them alone; only compared within one attack. */
  players: { id: string; power: number }[];
}
export interface PlanBattle { slot: number; circuit: number }
export interface PlanPlayer {
  id: string;
  tickets: number;
  /** Attacks they can still make by days and daily limit. */
  attacks: number;
  /** What a ticket of theirs does at best on the last circuit. */
  worth: number;
}
/** `attack` = its place among the leader's. */
export interface PlanPick { attack: number; player: string }
export interface Oracle {
  /** Orders of these attacks that clear with the fewest tickets, each used as often as it helps. `left` = within what their players have left. */
  ways(battle: PlanBattle, from: readonly PlanPick[], left?: Left): Promise<PlanPick[][]>;
  chance(battle: PlanBattle, picks: readonly PlanPick[]): Promise<number>;
  /** `ways` that will probably be asked for, the next one first, so that they can be worked out meanwhile. */
  expect?(questions: { battle: PlanBattle; from: PlanPick[] }[]): void;
}
export interface PlannedBattle extends PlanBattle {
  picks: PlanPick[];
  tickets: number;
  chance: number;
}
/** "never": not even with everyone's 30 tickets; "tickets": only who is left can't; "days": they could, but not in the days left. */
export interface PlanGap extends PlanBattle { why: "never" | "tickets" | "days" }
export interface GymPlan {
  battles: PlannedBattle[];
  gaps: PlanGap[];
  /** Tickets or days ran out here, so later circuits don't open; null when they lasted. */
  stops: number | null;
  /** By player. */
  spent: Map<string, number>;
}
export interface GymPlanInput {
  /** In circuit order, only those to fill. */
  battles: readonly PlanBattle[];
  attacks: ReadonlyMap<number, readonly PlanAttack[]>;
  players: readonly PlanPlayer[];
  /** Left out: no limit by days. */ days?: PlanDays;
  /** About how many attacks a battle takes, to share out the days. Left out: all the same. */ work?: (battle: PlanBattle) => number;
}
/** gym-plan-days.ts */
export interface PlanDays {
  /** Of the event. */ first: number; last: number;
  /** What everyone can still do for this battle until the end of day `through`, after what is planned. */
  left(planned: readonly PlannedBattle[], battle: PlanBattle, through: number): Left;
  /** The day by which everything up to this circuit is done; null when an attack has no day. */
  done(planned: readonly PlannedBattle[], circuit: number): number | null;
}

/** Times it starts over when tickets run out. */
const AGAIN = 2;
/** Tickets of players that were missing later count this many times more, each time. */
const DEARER = 1.5;
/** Players per attack when the strongest alone don't have the tickets. */
const TOGETHER = 3;
/** Battles looked ahead at, for workers with nothing else to do. */
const AHEAD = 16;

export async function gymPlan(input: GymPlanInput, oracle: Oracle, { onProgress = () => {}, onPlan = () => {} }: { /** `soFar` = the plan up to this battle. */ onProgress?: (done: { round: number; battle: number; soFar: GymPlan }) => void; /** A plan that gets further than the last one. */ onPlan?: (plan: GymPlan) => void } = {}): Promise<GymPlan> {
  const price = new Map<string, number>();
  let best: GymPlan | null = null;
  for (let round = 0; round <= AGAIN; round++) {
    const { missing, ...plan } = await fill(input, oracle, price, best?.stops ?? Infinity, (battle, soFar) => onProgress({ round, battle, soFar }));
    if (!best || further(plan, best)) onPlan((best = plan));
    if (!missing.size) break;
    for (const id of missing) price.set(id, (price.get(id) ?? 1) * DEARER);
  }
  return best!;
}

const reach = (plan: GymPlan) => plan.stops ?? Infinity;
const total = (plan: GymPlan) => plan.battles.reduce((s, b) => s + b.tickets, 0);
function further(a: GymPlan, b: GymPlan) {
  if (reach(a) !== reach(b)) return reach(a) > reach(b);
  return a.battles.length !== b.battles.length ? a.battles.length > b.battles.length : total(a) < total(b);
}

async function fill({ battles: given, attacks, players, days, work = () => 1 }: GymPlanInput, oracle: Oracle, price: ReadonlyMap<string, number>, /** How far it got before. */ reached: number, onBattle: (n: number, soFar: GymPlan) => void): Promise<GymPlan & { missing: Set<string> }> {
  const byId = new Map(players.map((p) => [p.id, p])), spent = new Map<string, number>(), made = new Map<string, number>(), missing = new Set<string>();
  const battles = [...given], first = new Set<PlanBattle>(), out: PlannedBattle[] = [], gaps: PlanGap[] = [], settling = { byId, price, oracle };
  const count = ({ slot, picks }: PlannedBattle, by: 1 | -1) => { for (const { attack, player } of picks) { spent.set(player, (spent.get(player) ?? 0) + by * attacks.get(slot)![attack]!.tickets); made.set(player, (made.get(player) ?? 0) + by); } };
  const until = days && sharedDays(battles.filter((b) => b.circuit <= reached), work, days);
  let stops: number | null = null;
  for (let n = 0; n < battles.length; n++) {
    const battle = battles[n]!;
    if (stops !== null && battle.circuit > stops) break;
    onBattle(n, { battles: [...out], gaps: [...gaps], stops, spent: new Map(spent) });
    const list = attacks.get(battle.slot) ?? [], left: Left = new Map(players.map((p) => [p.id, { tickets: p.tickets - (spent.get(p.id) ?? 0), attacks: p.attacks - (made.get(p.id) ?? 0) }]));
    // Mostly the same until someone runs out of tickets.
    oracle.expect?.(battles.slice(n, n + AHEAD).filter((b) => stops === null || b.circuit <= stops).flatMap((b) => {
      const strongest = strongestFor(attacks.get(b.slot) ?? [], left);
      return strongest.length ? [{ battle: b, from: strongest }] : [];
    }));
    let found: Found | null, /** With as many days as it takes, asked once its share of them isn't enough. */ longer: Found | null = null;
    if (days) {
      const share = until!(battle.circuit), widely = { ...settling, widely: true };
      const by = async (day: number, how: Settling) => {
        const within = await cheapest(battle, list, least(left, days.left(out, battle, day)), how), done = within && days.done([...out, { ...battle, ...within }], battle.circuit);
        return done && done <= day ? within : null;
      };
      found = await by(share, settling);
      if (!found) longer = await cheapest(battle, list, new Map([...left].map(([id, l]) => [id, { ...l, attacks: Infinity }])), widely);
      for (let day = share; day <= days.last && !found && longer; day++) found = await by(day, widely);
    } else found = await cheapest(battle, list, left, settling);
    if (found) {
      out.push({ ...battle, ...found });
      count(out.at(-1)!, 1);
      continue;
    }
    // Who would do it if nobody had spent anything?
    const fresh = longer ?? (await cheapest(battle, list, new Map(players.map((p) => [p.id, { ...p, attacks: Infinity }])), { ...settling, widely: Boolean(days) }));
    // The rest of the circuit took who this one needs: the circuit once more, with this one first.
    const begin = battles.findIndex((b) => b.circuit === battle.circuit);
    if (days && fresh && stops === null && n > begin && !first.has(battle)) {
      first.add(battle);
      while (out.at(-1)?.circuit === battle.circuit) count(out.pop()!, -1);
      while (gaps.at(-1)?.circuit === battle.circuit) gaps.pop();
      battles.splice(begin, 0, ...battles.splice(n, 1));
      n = begin - 1;
      continue;
    }
    gaps.push({ slot: battle.slot, circuit: battle.circuit, why: longer ? "days" : fresh ? "tickets" : "never" });
    if (!fresh) continue;
    stops = battle.circuit;
    const now = days ? least(left, days.left(out, battle, days.last)) : left;
    for (const { player } of fresh.picks) { const theirs = fresh.picks.filter((p) => p.player === player); if (now.get(player)!.attacks < theirs.length || now.get(player)!.tickets < theirs.reduce((s, p) => s + list[p.attack]!.tickets, 0)) missing.add(player); }
  }
  return { battles: out.sort((a, b) => a.circuit - b.circuit || a.slot - b.slot), gaps, stops, spent, missing };
}

/** The day by which each circuit should be done, when the days are shared out by the attacks they take. */
export function sharedDays(battles: readonly PlanBattle[], work: (battle: PlanBattle) => number, { first, last }: Pick<PlanDays, "first" | "last">): (circuit: number) => number {
  const all = battles.reduce((s, b) => s + work(b), 0);
  return (circuit) => Math.min(last, first - 1 + Math.max(1, Math.ceil((last - first + 1) * battles.filter((b) => b.circuit <= circuit).reduce((s, b) => s + work(b), 0) / all - 1e-9)));
}

export type Left = ReadonlyMap<string, { tickets: number; attacks: number }>;
const least = (a: Left, b: Left): Left => new Map([...a].map(([id, l]) => [id, { tickets: Math.min(l.tickets, b.get(id)?.tickets ?? 0), attacks: Math.min(l.attacks, b.get(id)?.attacks ?? 0) }]));
/** Each attack with the strongest player who can still make it. */
export const strongestFor = (attacks: readonly PlanAttack[], left: Left, allowed: (id: string) => boolean = () => true) => attacks.flatMap((a, attack): PlanPick[] => { const player = pickBest(a, (id) => allowed(id) && affords(left, id, a.tickets)); return player ? [{ attack, player }] : []; });
interface Settling { byId: ReadonlyMap<string, PlanPlayer>; price: ReadonlyMap<string, number>; oracle: Oracle; /** Also with other players than the strongest, before it says that nobody can. */ widely?: boolean }
type Found = Pick<PlannedBattle, "picks" | "tickets" | "chance">;

/** The cheapest way for a battle with who is left; null when none clears. */
async function cheapest(battle: PlanBattle, attacks: readonly PlanAttack[], left: Left, settling: Settling): Promise<Found | null> {
  const { price, oracle } = settling;
  const strongest = (allowed: (id: string) => boolean) => strongestFor(attacks, left, allowed);
  const settled = async (ways: PlanPick[][], known = false) => Promise.all(ways.map((way) => settle(battle, attacks, way.map((p) => p.attack), left, settling, known ? way : undefined)));
  const clears = (list: (Found | null)[][]) => list.flat().filter((f): f is Found => f !== null);
  const all = strongest(() => true);
  if (!all.length) return null;
  const ways = await oracle.ways(battle, all);
  let found = clears([await settled(ways)]);
  // Dear players are also left out altogether, since a way without them may be worth more tickets.
  const without = strongest((id) => !price.has(id));
  if (without.length && found.length && found.every((f) => f.picks.some((p) => price.has(p.player)))) found = [...found, ...clears([await settled(await oracle.ways(battle, without))])];
  // The strongest don't have the tickets for as many attacks as that takes, and those who would stand in aren't enough: more tickets, together.
  if (!found.length) found = clears([await settled(await oracle.ways(battle, together(attacks, left), left), true)]);
  // Who does the most alone isn't always who does the most in this battle.
  if (!found.length && settling.widely) found = clears([await settled(await oracle.ways(battle, together(attacks, left, true), left), true)]);
  const cost = (f: Found) => f.picks.reduce((s, { attack, player }) => s + attacks[attack]!.tickets * (price.get(player) ?? 1), 0);
  const worth = (f: Found) => f.picks.reduce((s, { attack, player }) => s + attacks[attack]!.tickets * settling.byId.get(player)!.worth, 0);
  return found.sort((a, b) => cost(a) - cost(b) || near(worth(a), worth(b)) || a.picks.length - b.picks.length || b.chance - a.chance)[0] ?? null;
}
/** Differences under a tenth don't count. */
const near = (a: number, b: number) => (Math.abs(a - b) <= 0.1 * Math.max(a, b) ? 0 : a - b);
const affords = (left: Left, id: string, tickets: number, used: readonly number[] = []) => { const l = left.get(id); return Boolean(l && l.tickets - used.reduce((s, t) => s + t, 0) >= tickets && l.attacks - used.length >= 1); };
const pickBest = (attack: PlanAttack, can: (id: string) => boolean) => attack.players.filter((p) => can(p.id)).sort((a, b) => b.power - a.power)[0]?.id ?? null;

/** Each attack with its strongest players, until they have the tickets for a whole battle. */
function together(attacks: readonly PlanAttack[], left: Left, all = false): PlanPick[] {
  return attacks.flatMap((a, attack) => {
    const out: PlanPick[] = [];
    let tickets = 0;
    for (const { id } of a.players.filter((p) => affords(left, p.id, a.tickets)).sort((x, y) => y.power - x.power)) {
      if ((!all && tickets >= MOST_TICKETS) || out.length >= TOGETHER) break;
      out.push({ attack, player: id });
      tickets += Math.min(left.get(id)!.tickets, left.get(id)!.attacks * a.tickets);
    }
    return out;
  });
}

/** Who plays an order of attacks: the strongest first, to see whether it clears, then for each attack the one with the least to do later who is still enough. `known` = who starts, when that is settled. */
async function settle(battle: PlanBattle, attacks: readonly PlanAttack[], path: readonly number[], left: Left, { byId, oracle }: Settling, known?: readonly PlanPick[]): Promise<Found | null> {
  const picks: PlanPick[] = [...(known ?? [])];
  const usedBy = (id: string, except: number) => picks.flatMap((p, i) => (i !== except && p.player === id ? [attacks[p.attack]!.tickets] : []));
  const can = (place: number) => (id: string) => affords(left, id, attacks[path[place]!]!.tickets, usedBy(id, place));
  if (!known) for (const [place, attack] of path.entries()) {
    const player = pickBest(attacks[attack]!, can(place));
    if (!player) return null;
    picks.push({ attack, player });
  }
  let chance = await oracle.chance(battle, picks);
  if (chance < CLEARS) return null;
  const worth = (id: string) => byId.get(id)!.worth;
  // The one who could do the most later is replaced first, while the others are still at their strongest.
  for (const place of path.map((_, i) => i).sort((a, b) => worth(picks[b]!.player) - worth(picks[a]!.player))) {
    const now = picks[place]!, others = attacks[now.attack]!.players.filter((p) => p.id !== now.player && worth(p.id) < worth(now.player) && can(place)(p.id));
    const withPlayer = (player: string) => oracle.chance(battle, picks.map((p, i) => (i === place ? { ...p, player } : p)));
    // The least that is enough: more investment never does less, so it can be halved.
    const steps = [...new Set(others.map((p) => p.power))].sort((a, b) => a - b);
    let from = 0, to = steps.length;
    while (from < to) {
      const mid = Math.floor((from + to) / 2);
      if ((await withPlayer(others.find((p) => p.power === steps[mid])!.id)) >= CLEARS) to = mid; else from = mid + 1;
    }
    for (const { id } of others.filter((p) => from < steps.length && p.power >= steps[from]!).sort((a, b) => worth(a.id) - worth(b.id))) {
      const next = await withPlayer(id);
      if (next < CLEARS) continue;
      picks[place] = { ...now, player: id };
      chance = next;
      break;
    }
  }
  return { picks, tickets: path.reduce((s, i) => s + attacks[i]!.tickets, 0), chance };
}
