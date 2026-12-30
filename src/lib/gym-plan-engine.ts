// What the planner (gym-plan.ts) asks the damage engine. Runs in workers (gym-plan-worker.ts). Players whose levels and builds are the same
// for an attack are the same to the engine, so each is only worked out once.
import type { BattleSession } from "@battleplanner/engine";
import type { ChainField } from "./attack-chain";
import type { BattleKit } from "./battle-engine";
import { attackOn, CLEARS, opener, overall, pathPlayer, playerHas, searchWays, wayOf, type ClearPlayer, type ClearPool, type Opened, type PathDone } from "./clear-table";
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
  /** What orders of attacks do (searchWays in clear-table.ts). `from` = who plays which attack, `paths` = places in it. */
  | { kind: "tries"; slot: number; circuit: number; field: ChainField; start?: BattleSession | null; from: PlanPick[]; paths: number[][] }
  | { kind: "chance"; slot: number; field: ChainField; start?: BattleSession | null; picks: PlanPick[] };
export type PlanAnswer<Q extends PlanQuestion = PlanQuestion> = Q["kind"] extends "tries" ? PathDone[] : Q["kind"] extends "start" ? BattleSession | null : number;

/** Battles whose orders are remembered. */
const MOST_BATTLES = 3;

export function planEngine(kit: BattleKit, pools: ReadonlyMap<number, ClearPool>, players: readonly ClearPlayer[]) {
  const byId = new Map(players.map((p) => [p.id, p])), opened = new Map<string, Promise<Opened | null>>();
  const playing = new Map<string, { opened: Map<string, Opened | null>; play: (path: readonly string[]) => PathDone }>();
  const open = (slot: number, attack: number, id: string, field: ChainField) => {
    const pool = pools.get(slot)!, player = byId.get(id)!, key = `${slot}|${attack}|${lineupOf(pool.attacks[attack]!, player)}`;
    let is = opened.get(key);
    if (!is) opened.set(key, (is = opener(kit, pool, player)(pool.attacks[attack]!, field)));
    return is;
  };
  return async (q: PlanQuestion): Promise<PlanAnswer | PathDone[] | BattleSession | null> => {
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
    if (q.kind === "tries") {
      const everyone = new Map(await Promise.all([...new Set(q.paths.flat())].map(async (i) => { const { attack, player } = q.from[i]!, name = `${attack}/${player}`; return [name, await open(q.slot, attack, player, q.field)] as const; })));
      // The orders so far come from here or from another worker; those of the last battles are remembered.
      const key = `${q.slot}|${q.circuit}`;
      let battle = playing.get(key);
      if (!battle) {
        const opened = new Map<string, Opened | null>();
        playing.set(key, (battle = { opened, play: pathPlayer<string>(kit, q.field, pool.settings.cheers, q.start ?? null, (name) => opened.get(name)!) }));
        if (playing.size > MOST_BATTLES) playing.delete(playing.keys().next().value!);
      }
      for (const [name, is] of everyone) battle.opened.set(name, is);
      return q.paths.map((path) => battle.play(path.map((i) => `${q.from[i]!.attack}/${q.from[i]!.player}`)));
    }
    const attacks = await Promise.all(q.picks.map((p) => open(q.slot, p.attack, p.player, q.field)));
    return attacks.some((a) => !a) ? 0 : overall(wayOf(kit, pool, q.field, attacks, attacks.map((_, i) => i), false, q.start));
  };
}

/** Attacks of a search that are worked out together. */
const PART = 4;
/** The ways to clear a battle with the fewest tickets, as places in `from`. It only puts questions together, so it needs no engine itself. */
export async function planWays(ask: (question: PlanQuestion & { kind: "tries" }) => Promise<PathDone[]>, { slot, circuit, field, start = null, battle, attacks, from, left, chance }: {
  slot: number; circuit: number; field: ChainField; start?: BattleSession | null; /** battleKey */ battle: string; attacks: ClearPool["attacks"]; from: PlanPick[];
  /** What each player has left; left out: enough. */ left?: ReadonlyMap<string, { tickets: number; attacks: number }>;
  chance: (picks: PlanPick[]) => Promise<number>;
}): Promise<number[][]> {
  const of = from.map((p) => attacks[p.attack]!);
  return (await searchWays<number[]>({
    attacks: of, battle, started: Boolean(start), several: true,
    allowed: (path) => !left || [...left].every(([id, has]) => {
      const theirs = path.filter((i) => from[i]!.player === id);
      return theirs.length <= has.attacks && theirs.reduce((s, i) => s + of[i]!.tickets, 0) <= has.tickets;
    }),
    // In parts, so that several workers can help; an attack's orders stay together, since they have the most in common.
    play: async (paths) => {
      const parts = new Map<number, number[]>(), out: PathDone[] = [];
      paths.forEach((path, n) => { const part = Math.floor((path.at(-1) ?? 0) / PART); parts.set(part, [...(parts.get(part) ?? []), n]); });
      await Promise.all([...parts.values()].map(async (places) => { (await ask({ kind: "tries", slot, circuit, field, start, from, paths: places.map((n) => paths[n]!) })).forEach((done, i) => { out[places[i]!] = done; }); }));
      return out;
    },
    exact: async (path) => ({ way: path, clears: (await chance(path.map((i) => from[i]!))) >= CLEARS }),
  })).ways;
}
