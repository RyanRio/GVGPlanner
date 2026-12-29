// Fills battles with attacks of the gym's members (GymPlanPanel.tsx), circuit by circuit, because the next circuit only opens once every
// leader is down. The rules:
//
// - A battle is cleared with as few tickets as possible, whoever they are from: a ticket saved early is a ticket saved.
// - With the same tickets, each attack goes to the player who can do the least later and is still enough. So a strong player is only
//   used where that takes fewer tickets, or where nobody weaker is enough.
// - Then fewer attacks.
// - When tickets run out anyway, it starts over with the tickets of the players who were missing counted as worth more, and keeps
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
/** "never": not even with everyone's 30 tickets; "tickets": only who is left can't. */
export interface PlanGap extends PlanBattle { why: "never" | "tickets" }
export interface GymPlan {
  battles: PlannedBattle[];
  gaps: PlanGap[];
  /** Tickets ran out here, so later circuits don't open; null when they lasted. */
  stops: number | null;
  /** By player. */
  spent: Map<string, number>;
}
export interface GymPlanInput {
  /** In circuit order, only those to fill. */
  battles: readonly PlanBattle[];
  attacks: ReadonlyMap<number, readonly PlanAttack[]>;
  players: readonly PlanPlayer[];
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
    const { missing, ...plan } = await fill(input, oracle, price, (battle, soFar) => onProgress({ round, battle, soFar }));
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

async function fill({ battles, attacks, players }: GymPlanInput, oracle: Oracle, price: ReadonlyMap<string, number>, onBattle: (n: number, soFar: GymPlan) => void): Promise<GymPlan & { missing: Set<string> }> {
  const byId = new Map(players.map((p) => [p.id, p])), spent = new Map<string, number>(), made = new Map<string, number>(), missing = new Set<string>();
  const circuits = [...new Set(battles.map((b) => b.circuit))], out: PlannedBattle[] = [], gaps: PlanGap[] = [];
  let stops: number | null = null;
  const settling = { byId, price, oracle };
  for (const [n, battle] of battles.entries()) {
    if (stops !== null && battle.circuit > stops) break;
    onBattle(n, { battles: [...out], gaps: [...gaps], stops, spent: new Map(spent) });
    const list = attacks.get(battle.slot) ?? [];
    // Nobody can make all attacks of the first circuits, because the later ones only open after them: a share of their attacks per circuit.
    const leftFor = ({ circuit }: PlanBattle, paced: boolean): Left => {
      const share = (circuits.indexOf(circuit) + 1) / circuits.length;
      return new Map(players.map((p) => [p.id, { tickets: p.tickets - (spent.get(p.id) ?? 0), attacks: (paced ? Math.max(2, Math.floor(p.attacks * share)) : p.attacks) - (made.get(p.id) ?? 0) }]));
    }, left = (paced: boolean) => leftFor(battle, paced);
    // Mostly the same until someone runs out of tickets.
    oracle.expect?.(battles.slice(n, n + AHEAD).filter((b) => stops === null || b.circuit <= stops).flatMap((b) => {
      const strongest = strongestFor(attacks.get(b.slot) ?? [], leftFor(b, true));
      return strongest.length ? [{ battle: b, from: strongest }] : [];
    }));
    const everyone = strongestFor(list, byId);
    let found = await cheapest(battle, list, left(true), settling);
    if (!found && everyone.length && (await oracle.ways(battle, everyone)).length) found = await cheapest(battle, list, left(false), settling);
    if (found) {
      out.push({ ...battle, ...found });
      for (const { attack, player } of found.picks) { spent.set(player, (spent.get(player) ?? 0) + list[attack]!.tickets); made.set(player, (made.get(player) ?? 0) + 1); }
      continue;
    }
    // Who would do it if nobody had spent anything?
    const fresh = await cheapest(battle, list, new Map(players.map((p) => [p.id, p])), settling);
    gaps.push({ slot: battle.slot, circuit: battle.circuit, why: fresh ? "tickets" : "never" });
    if (!fresh) continue;
    stops = battle.circuit;
    const now = left(false);
    for (const { player } of fresh.picks) { const theirs = fresh.picks.filter((p) => p.player === player); if (now.get(player)!.attacks < theirs.length || now.get(player)!.tickets < theirs.reduce((s, p) => s + list[p.attack]!.tickets, 0)) missing.add(player); }
  }
  return { battles: out, gaps, stops, spent, missing };
}

export type Left = ReadonlyMap<string, { tickets: number; attacks: number }>;
/** Each attack with the strongest player who can still make it. */
export const strongestFor = (attacks: readonly PlanAttack[], left: Left, allowed: (id: string) => boolean = () => true) => attacks.flatMap((a, attack): PlanPick[] => { const player = pickBest(a, (id) => allowed(id) && affords(left, id, a.tickets)); return player ? [{ attack, player }] : []; });
interface Settling { byId: ReadonlyMap<string, PlanPlayer>; price: ReadonlyMap<string, number>; oracle: Oracle }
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
  // Not even the strongest, each as often as it helps: then nobody.
  if (!ways.length) return null;
  let found = clears([await settled(ways)]);
  // Dear players are also left out altogether, since a way without them may be worth more tickets.
  const without = strongest((id) => !price.has(id));
  if (without.length && found.length && found.every((f) => f.picks.some((p) => price.has(p.player)))) found = [...found, ...clears([await settled(await oracle.ways(battle, without))])];
  // The strongest don't have the tickets for as many attacks as that takes, and those who would stand in aren't enough: more tickets, together.
  if (!found.length) found = clears([await settled(await oracle.ways(battle, together(attacks, left), left), true)]);
  const cost = (f: Found) => f.picks.reduce((s, { attack, player }) => s + attacks[attack]!.tickets * (price.get(player) ?? 1), 0);
  const worth = (f: Found) => f.picks.reduce((s, { attack, player }) => s + attacks[attack]!.tickets * settling.byId.get(player)!.worth, 0);
  return found.sort((a, b) => cost(a) - cost(b) || near(worth(a), worth(b)) || a.picks.length - b.picks.length || b.chance - a.chance)[0] ?? null;
}
/** Differences under a tenth don't count. */
const near = (a: number, b: number) => (Math.abs(a - b) <= 0.1 * Math.max(a, b) ? 0 : a - b);
const affords = (left: Left, id: string, tickets: number, used: readonly number[] = []) => { const l = left.get(id); return Boolean(l && l.tickets - used.reduce((s, t) => s + t, 0) >= tickets && l.attacks - used.length >= 1); };
const pickBest = (attack: PlanAttack, can: (id: string) => boolean) => attack.players.filter((p) => can(p.id)).sort((a, b) => b.power - a.power)[0]?.id ?? null;

/** Each attack with its strongest players, until they have the tickets for a whole battle. */
function together(attacks: readonly PlanAttack[], left: Left): PlanPick[] {
  return attacks.flatMap((a, attack) => {
    const out: PlanPick[] = [];
    let tickets = 0;
    for (const { id } of a.players.filter((p) => affords(left, p.id, a.tickets)).sort((x, y) => y.power - x.power)) {
      if (tickets >= MOST_TICKETS || out.length >= TOGETHER) break;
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
