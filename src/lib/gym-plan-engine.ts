// What the planner (gym-plan.ts) asks the damage engine. Runs in workers (gym-plan-worker.ts). Players whose levels and builds are the same
// for an attack are the same to the engine, so each is only worked out once.
import type { BattleSession } from "@battleplanner/engine";
import type { ChainField } from "./attack-chain";
import type { BattleKit } from "./battle-engine";
import { attackOn, clearRow, opener, overall, playerHas, wayOf, type ClearPlayer, type ClearPool, type Opened } from "./clear-table";
import { healthAtEnd } from "./enemy-health";
import type { PlanPick } from "./gym-plan";
import { playChain, type ReadyChain } from "./play-chain";

/** What of a player counts for an attack, as a key; null when they can't play it. */
export function lineupOf({ pairIds, reported }: ClearPool["attacks"][number], player: ClearPlayer): string | null {
  if (reported) return reported.memberId === player.id ? player.id : null;
  if (!playerHas(player, pairIds)) return null;
  return JSON.stringify(pairIds.map((id) => { const { rawValue, syncLevel, isEx } = player.pairs.find((p) => p.pairId === id)!; return [rawValue, syncLevel, isEx, player.builds.filter((b) => b.pairId === id)]; }).concat([[player.gearSets ?? [], player.teamGear ?? []]] as never));
}

export type PlanQuestion =
  | { kind: "power"; slot: number; field: ChainField; attack: number; player: string }
  /** What is left of a battle that has reports. */
  | { kind: "start"; ready: ReadyChain }
  | { kind: "ways"; slot: number; field: ChainField; start?: BattleSession | null; from: PlanPick[]; /** What each player has left; left out: enough. */ left?: [string, { tickets: number; attacks: number }][] }
  | { kind: "chance"; slot: number; field: ChainField; start?: BattleSession | null; picks: PlanPick[] };
export type PlanAnswer<Q extends PlanQuestion = PlanQuestion> = Q["kind"] extends "ways" ? number[][] : Q["kind"] extends "start" ? BattleSession | null : number;

export function planEngine(kit: BattleKit, pools: ReadonlyMap<number, ClearPool>, players: readonly ClearPlayer[]) {
  const byId = new Map(players.map((p) => [p.id, p])), opened = new Map<string, Promise<Opened | null>>();
  const open = (slot: number, attack: number, id: string, field: ChainField) => {
    const pool = pools.get(slot)!, player = byId.get(id)!, key = `${slot}|${attack}|${lineupOf(pool.attacks[attack]!, player)}`;
    let is = opened.get(key);
    if (!is) opened.set(key, (is = opener(kit, pool, player)(pool.attacks[attack]!, field)));
    return is;
  };
  return async (q: PlanQuestion): Promise<PlanAnswer | number[][] | BattleSession | null> => {
    if (q.kind === "start") return (await playChain(kit, q.ready)).real;
    const pool = pools.get(q.slot)!;
    if (q.kind === "power") {
      // Which rule the last battle has says nothing about who is stronger.
      const field = { ...q.field, battle: { ...q.field.battle, rule: null } } as ChainField, attack = await open(q.slot, q.attack, q.player, field);
      if (!attack) return 0;
      const health = healthAtEnd(attackOn(kit, field, attack, null, { cheer: false })), hp = [field.center.hp ?? 0, field.side?.hp ?? 0, field.side?.hp ?? 0];
      const left = health.reduce((s, e, i) => s + (e.down ? 0 : (e.left?.mean ?? hp[i] ?? 0)), 0), all = health.reduce((s, _, i) => s + (hp[i] ?? 0), 0);
      return all ? 1 - left / all : 0;
    }
    if (q.kind === "ways") {
      const everyone = await Promise.all(q.from.map((p) => open(q.slot, p.attack, p.player, q.field))), of = { ...pool, attacks: q.from.map((p) => pool.attacks[p.attack]!) }, left = q.left && new Map(q.left);
      const allowed = (path: readonly number[]) => !left || [...left].every(([id, has]) => {
        const theirs = path.filter((i) => q.from[i]!.player === id);
        return theirs.length <= has.attacks && theirs.reduce((s, i) => s + of.attacks[i]!.tickets, 0) <= has.tickets;
      });
      return (await clearRow(kit, { pool: of, all: async () => everyone }, q.field, { brief: true, several: true, allowed, start: q.start })).ways.map((w) => w.attacks);
    }
    const attacks = await Promise.all(q.picks.map((p) => open(q.slot, p.attack, p.player, q.field)));
    return attacks.some((a) => !a) ? 0 : overall(wayOf(kit, pool, q.field, attacks, attacks.map((_, i) => i), false, q.start));
  };
}
