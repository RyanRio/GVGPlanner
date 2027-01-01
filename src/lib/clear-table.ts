// The clear table (ClearTable.tsx): for each circuit of a leader, the cheapest ways to clear it with the saved rotations, one after the
// other on the same enemies, and what each way needs. Every attack goes on from what the ones before it left, as in a chain (play-chain.ts).
//
// Nobody can try every order of every rotation, so it goes ticket by ticket and only builds on the best few orders so far (BEAM). A cheaper
// clear can therefore be missed, but one that is shown is real as far as the damage engine goes. It takes seconds per circuit, so it runs
// in workers (clear-table-worker.ts).
import type { BattleSession } from "@battleplanner/engine";
import type { ExportBattle, ExportUnit, TicketRow } from "../../shared/challenge-export.mjs";
import { gearTypeId, gymGearTypeId } from "../../shared/gear-sets.mjs";
import type { CatalogPair, ImportedMember, ImportedPair, PairCatalog } from "../types";
import { countedUp, fallsCounted, luckOfAttack, type ChainField } from "./attack-chain";
import { defaultBuildFor, hasGear, withRotationGrid } from "./battle-builds";
import { prepareTeam, startPreparedSimulation, type BattleKit, type GearedBuild } from "./battle-engine";
import { aboutMoves, type EnemySetupState } from "./battle-engine-bridge";
import { gearAttacks, MOST_GEAR, withGear, type GearAttack } from "./chain-gear";
import { leaveOn, untouched as unhurt } from "./chain-ends";
import { allDown, healthAtEnd, startHealth } from "./enemy-health";
import { atItsEnd } from "./move-breaks";
import { maxSlot } from "./max-rotation";
import type { BuildAccess } from "./member-builds-data";
import { atLevel, playerGear } from "./rotation-compare";
import { luckOdds, Replays, replayRotation, type NextAttack, type RotationStep } from "./rotation-replay";
import type { TeamTemplate, TicketCount } from "./team-planning";

/** From this chance on, a way counts as clearing. */
export const CLEARS = 0.9;
/** More tickets than this for one battle aren't looked at. */
export const MOST_TICKETS = 9;
const BEAM = 6, FIRST_BEAM = 10;
/** Orders kept on top of those: they did less damage but leave more type rebuff, which the attacks after them all get. */
const REBUFF_BEAM = 3;
/** Ways worked out in full per circuit: those with the fewest tickets, and those with one ticket fewer that more gear might make enough. */
const SHOWN = 4, NEARLY = 2;
export type Cheers = "none" | "last" | "all";
export interface ClearSettings {
  /** Moves ↑ of everyone's gear, in %. */
  gear: number;
  cheers: Cheers;
  /** Everyone's move level; 5 = full investment, with superawakening where a pair has it. */
  level: 3 | 4 | 5;
  /** Instead of the battle's own (battle-parameters.ts). */
  parameter?: string;
}
/** A saved attack that can be used. */
export interface PoolAttack { key: string; name: string; tickets: TicketCount; pairIds: string[]; recipe: NextAttack; team: TeamTemplate | null; /** The type most of its damage has. */ attackType: string;
  /** Without moves: what one member did with it, which only counts for them, on the same battle and as early in it. */ reported?: { memberId: string; battle: string; first: boolean; damage: { center: number; side: number } } }
/** The same for battles with the same enemies and rule. */
export const battleKey = ({ rule, units }: Pick<ExportBattle, "rule" | "units">) => JSON.stringify([rule, units]);
export interface ClearPool {
  attacks: PoolAttack[]; settings: ClearSettings; leaderType: string; ticketTable: readonly TicketRow[]; access: Pick<BuildAccess, "builds">; pairs: [string, CatalogPair][];
}
/** One member instead of full investment: their pairs, and the builds and gear they saved for them. */
export interface ClearPlayer extends Pick<ImportedMember, "id" | "pairs"> { builds: BuildAccess["builds"]; gearSets?: BuildAccess["gearSets"]; teamGear?: BuildAccess["teamGear"] }
export const clearPlayer = ({ id, pairs }: Pick<ImportedMember, "id" | "pairs">, ids: ReadonlySet<string>, { builds, gearSets = [], teamGear = [] }: Pick<BuildAccess, "builds"> & Partial<Pick<BuildAccess, "gearSets" | "teamGear">>): ClearPlayer => ({
  id, pairs: pairs.filter((p) => ids.has(p.pairId)), builds: builds.filter((b) => b.memberSlug === id && ids.has(b.pairId)), gearSets: gearSets.filter((g) => g.memberSlug === id), teamGear: teamGear.filter((g) => g.memberSlug === id),
});
/** Whether they have every pair of an attack. A rotation is for its exact pairs. */
export const playerHas = (player: Pick<ImportedMember, "pairs">, pairIds: readonly string[]) => pairIds.every((id) => player.pairs.some((p) => p.pairId === id));

export interface ClearWay {
  /** Places in the pool, in order. */
  attacks: number[];
  tickets: number;
  /** How likely the stage falls by the rolls, if every lucky effect it counts on happens. */
  chance: number;
  /** Lucky effects such as an MP refresh; empty for none. */
  luck: string[];
  /** How likely all of them happen; null when one doesn't say. */
  odds: number | null;
  /** The chance when none of them happens; null without any. */
  withoutLuck: number | null;
  /** The least gear (moves ↑ %) with which it clears; null when the most isn't enough. */
  gear: number | null;
  /** Average HP left per enemy. */
  left: { label: string; mean: number }[];
}
export interface ClearRow {
  /** Fewest tickets first. The first ones may need more gear than the setting. */
  ways: ClearWay[];
  /** The fewest tickets that clear it as set; null when nothing found does. */
  tickets: number | null;
  tried: number;
}

/** The chance with everything counted: all lucky effects happen, or as if none did. */
export const overall = ({ chance, odds, withoutLuck }: Pick<ClearWay, "chance" | "odds" | "withoutLuck">) => (withoutLuck === null ? chance : (odds ?? 0) * chance + (1 - (odds ?? 0)) * withoutLuck);

export interface Opened { /** Instead of being played. */ reported?: PoolAttack["reported"]; plan: RotationStep[]; tickets: TicketCount; labels: string[]; setup: EnemySetupState; gear: Pick<GearAttack, "session" | "moves" | "syncs">; builds: BattleSession["builds"]; /** The builds have the player's real gear, not what the settings say. */ ownGear?: boolean }
/** `all` = null for an attack the player doesn't have the pairs for. */
export interface OpenPool { pool: ClearPool; all: (field: ChainField) => Promise<(Opened | null)[]> }

/** Gets attacks of a pool ready. `player` = with one member's levels and builds; the move level of the settings doesn't count then. */
export function opener(kit: BattleKit, pool: ClearPool, player: ClearPlayer | null = null) {
  const pairs = new Map(pool.pairs), { level } = pool.settings;
  return async ({ recipe, tickets, pairIds, team, attackType, reported }: PoolAttack, field: ChainField): Promise<Opened | null> => {
    if (reported) return player?.id === reported.memberId ? { reported, plan: [], tickets, labels: [], setup: {}, gear: { session: null, moves: [], syncs: [] } as unknown as Opened["gear"], builds: [] } : null;
    if (player && !playerHas(player, pairIds)) return null;
    const labels = pairIds.map((id) => pairs.get(id)?.label ?? id);
    const slots = await Promise.all(pairIds.map(async (id, i) => {
      // Whose levels count is said by the settings or the player, also for a variant.
      const { at, ...made } = recipe.builds.find((b) => b.pairId === id) ?? { pairId: "", moveLevel: 5, gridCellIds: [], luckySkillId: null };
      const own = made.pairId ? { ...made, ...(at ? { moveLevel: 5 } : {}) } : undefined;
      // The rotation's grid, also over a build of their own, as when the way is opened (playedBuild in rotation-compare.ts).
      if (player) {
        const slot = await maxSlot(kit, id, labels[i]!, pool.access, own && { ...own, moveLevel: 5 });
        return { ...slot, roster: player.pairs.find((p) => p.pairId === id)!, build: withRotationGrid(defaultBuildFor(player.builds, player.id, id), own) ?? slot.build };
      }
      // Below 5/5 a grid that was made for that level fits better than the gym's.
      const slot = await maxSlot(kit, id, labels[i]!, pool.access, level < 5 && own ? { ...own, moveLevel: 5 } : own);
      return level < 5 ? { ...slot, roster: atLevel(null, id, level) as ImportedPair } : slot;
    }));
    const prepared = await prepareTeam(slots, undefined, kit), { parameter } = pool.settings;
    const setup: EnemySetupState = { ...aboutMoves(recipe.enemySetup), ...(parameter ? { parameter } : {}) };
    const { session } = startPreparedSimulation(prepared, { ...field, opponentCount: field.side ? 3 : 1, tickets, setup });
    // A team of three types without a saved type gets gear for the type the rotation attacks with.
    const typeOf = (id: string) => gearTypeId(pairs.get(id)?.type), slotsOf = { slots: pairIds.map((pairId) => ({ pairId })) }, own = team ?? slotsOf;
    const gearTeam = gymGearTypeId(own, { leaderTypeId: gearTypeId(pool.leaderType), pairTypeId: typeOf }) === null ? { ...slotsOf, types: [attackType] } : own;
    const gear = await gearAttacks(kit, [{ session, plan: recipe.steps, tickets, teamId: null, enemySetup: setup, details: null, rows: null }], gearTypeId(pool.leaderType), () => gearTeam, typeOf);
    if (!gear) throw new Error("This battle data has no gear catalog, so nothing can be compared by gear.");
    // The gear a member really has, when that is known; the settings stand in for everyone else's.
    const real = player && playerGear(player, team, { slots, investment: [], levels: [], buildNames: [] }, attackType, { builds: [], gearSets: player.gearSets ?? [], teamGear: player.teamGear ?? [] } as unknown as BuildAccess, { byId: pairs } as PairCatalog);
    if (real && real.choice.via !== "gym" && (real.choice.kind === "set" || real.choice.via === "team" || slots.some((s) => s.build && hasGear(s.build.gear)))) {
      const own = startPreparedSimulation(await prepareTeam(slots, real, kit), { ...field, opponentCount: field.side ? 3 : 1, tickets, setup }).session.builds;
      return { plan: recipe.steps, tickets, labels, setup, gear: gear[0]!, builds: own, ownGear: true };
    }
    return { plan: recipe.steps, tickets, labels, setup, gear: gear[0]!, builds: withGear(gear[0]!, { move: pool.settings.gear, sync: 0 }) };
  };
}
export function openPool(kit: BattleKit, pool: ClearPool, player: ClearPlayer | null = null): OpenPool {
  const open = opener(kit, pool, player);
  let opened: Promise<(Opened | null)[]> | null = null;
  // The builds are the same on every circuit.
  return { pool, all: (field) => (opened ??= Promise.all(pool.attacks.map((a) => open(a, field)))) };
}

/**
 * Attacks that were played before, per page or worker: on the same enemies in the same state one is only looked up, whatever HP they have
 * (Replays). Those not used for the longest go first, so that they don't fill the memory: a step takes about 25 kB.
 */
const played = new Map<string, { start: BattleSession; replays: Replays }>(), MOST_STEPS = 10_000;
let steps = 0;
const ids = new WeakMap<Opened, number>();
let nextId = 0;
/** All the engine reads of a stage: not the HP, which it leaves to enemy-health.ts, and not what only counts when an enemy attacks. */
const stageKey = ({ center, side, battle }: ChainField) => {
  const read = (u: ExportUnit | null) => u && { ...u, hp: Boolean(u.hp), attack: 0, specialAttack: 0, speed: 0 };
  return [read(center), read(side), battle.rule, battle.units.map(read)];
};
const stageKeys = new WeakMap<ChainField, string>();
/** All an attack finds of the one before, except HP (leftOn and goOn in battle-engine.ts). */
const leftKey = (after: BattleSession | null) => {
  if (!after) return null;
  const health = healthAtEnd(after), breaks = atItsEnd(after).battle.opponentBreaks;
  return after.enemies.map((e, i) => [e.attackRank, e.defenseRank, e.specialAttackRank, e.specialDefenseRank, e.speedRank, e.accuracyRank, e.evasivenessRank, e.criticalRateRank, e.typeRebuffRanks, e.conditions, Boolean(e.fainted || health[i]?.down), breaks?.[e.id]]);
};

/** One attack on what is there now; null = nobody attacked yet. */
export function attackOn(kit: BattleKit, field: ChainField, attack: Opened, after: BattleSession | null, { cheer, gear, change }: { cheer: boolean; gear?: number; change?: (plan: RotationStep[]) => RotationStep[] }): BattleSession {
  // What else it left isn't known, so the next attack only finds what was there before.
  if (attack.reported) return leaveOn(after ?? unhurt(field), { defenseRank: 0, specialDefenseRank: 0, rebuffRanks: 0, damage: attack.reported.damage });
  if (!stageKeys.has(field)) stageKeys.set(field, JSON.stringify(stageKey(field)));
  if (!ids.has(attack)) ids.set(attack, nextId++);
  const key = JSON.stringify([ids.get(attack), stageKeys.get(field), cheer, gear ?? null, leftKey(after)]);
  let known = played.get(key);
  if (known) played.delete(key);
  else {
    const builds = gear === undefined ? attack.builds : withGear(attack.gear, { move: gear, sync: 0 });
    known = { replays: new Replays(), start: startPreparedSimulation({ kit, builds: builds as unknown as GearedBuild[], labels: attack.labels, assumptions: [], gridProblems: [] },
      { ...field, opponentCount: field.side ? 3 : 1, tickets: attack.tickets, setup: { ...attack.setup, ...(cheer ? { cheer } : {}) }, after }).session };
  }
  played.set(key, known);
  const { start, replays } = known, before = replays.steps, hp = [field.center.hp, field.side?.hp, field.side?.hp];
  const health = after ? healthAtEnd(after) : startHealth({ initialEnemies: start.initialEnemies.map((e, i) => ({ ...e, maxHp: hp[i] ?? 0 })) });
  const { session } = replayRotation(kit.engine, start, change ? change(attack.plan) : attack.plan, { delaySync: true, replays, health });
  steps += replays.steps - before;
  for (const [oldest, { replays: { steps: its } }] of played) {
    if (steps <= MOST_STEPS || oldest === key) break;
    played.delete(oldest);
    steps -= its;
  }
  return session;
}

const downChance = (session: BattleSession) => healthAtEnd(session).reduce((p, e) => p * (e.down ? 1 : e.gone), 1);
const standing = (session: BattleSession) => healthAtEnd(session).filter((e) => e.left && !e.down).map((e) => ({ label: e.label, mean: e.left!.mean }));

interface Played { chance: number; left: ClearWay["left"]; luck: string[] }
/** All attacks of a way, with the better of the two ways to count enemies that may be down (stageWith in chain-gear.ts). */
function playWay(kit: BattleKit, field: ChainField, attacks: readonly Opened[], cheers: Cheers, { gear, noLuck = false, start = null }: { gear?: number; noLuck?: boolean; start?: BattleSession | null } = {}): Played {
  const once = (up: boolean): [Played, number] => {
    let session = start, counted = 1;
    const luck: string[] = [];
    for (const [i, attack] of attacks.entries()) {
      if (session && allDown(session)) break;
      session = attackOn(kit, field, attack, session, { cheer: cheers === "all" || (cheers === "last" && i === attacks.length - 1), gear, change: (plan) => {
        const steps = noLuck ? plan.map((s) => (s.kind === "action" ? { ...s, selected: [] } : s)) : plan;
        return up ? countedUp(steps, [{ id: "enemy" }, { id: "enemy-2" }, { id: "enemy-3" }]) : steps;
      } });
      counted *= fallsCounted(session);
      luck.push(...luckOfAttack(session));
    }
    return [{ chance: counted * downChance(session!), left: standing(session!), luck }, counted];
  };
  const [usual, counted] = once(false);
  if (counted === 1) return usual;
  const [up] = once(true);
  return up.chance > usual.chance ? up : usual;
}

interface State { session: BattleSession | null; counted: number; odds: number }
/** What an order of attacks does. */
export interface PathDone { chance: number; /** Shares of the enemies' HP that are left, added up. */ left: number; /** Ranks of rebuff to the leader's type on those still standing, added up. */ rebuff: number; /** How likely its lucky effects are together. */ odds: number; /** Everyone is down, so nothing comes after it. */ over: boolean }
interface Tried extends PathDone { path: number[] }
const patternOf = (pool: ClearPool, path: readonly number[]) => path.map((i) => pool.attacks[i]!.tickets).join("-");

const MOST_STATES = 1500;
/** Plays orders of attacks on one battle. `opened` = the attacks, `keyOf` tells them apart in what is remembered; the ones an order goes on from mostly still are. */
export function pathPlayer<A extends PropertyKey>(kit: BattleKit, field: ChainField, cheers: Cheers, start: BattleSession | null, opened: (attack: A) => Opened) {
  const maxHp = [field.center.hp ?? 0, field.side?.hp ?? 0, field.side?.hp ?? 0], states = new Map<string, State>();
  if (!maxHp[0]) throw new Error("Enemy HP isn't known yet.");
  const share = (session: BattleSession) => healthAtEnd(session).reduce((sum, e, i) => sum + (e.down || !maxHp[i] ? 0 : (e.left?.mean ?? 0) / maxHp[i]!), 0);
  const rebuffOn = (session: BattleSession) => healthAtEnd(session).reduce((sum, e, i) => sum + (e.down ? 0 : Math.max(0, -(session.enemies[i]!.typeRebuffRanks[session.context.weaknessTypeId] ?? 0))), 0);
  const untouched = start ? share(start) : maxHp.filter((hp) => hp > 0).length;
  const stateOf = (path: readonly A[]): State => {
    if (!path.length) return { session: start, counted: 1, odds: 1 };
    const key = path.join("|"), known = states.get(key);
    if (known) return known;
    const from = stateOf(path.slice(0, -1)), session = attackOn(kit, field, opened(path.at(-1)!), from.session, { cheer: cheers === "all" });
    const state: State = { session, counted: from.counted * fallsCounted(session), odds: from.odds * (luckOdds([{ luck: luckOfAttack(session) }]) ?? 0) };
    states.set(key, state);
    if (states.size > MOST_STATES) states.delete(states.keys().next().value!);
    return state;
  };
  return (path: readonly A[]): PathDone => {
    if (!path.length) return { chance: 0, left: untouched, rebuff: start ? rebuffOn(start) : 0, odds: 1, over: Boolean(start && allDown(start)) };
    const from = stateOf(path.slice(0, -1)), { session, odds } = stateOf(path);
    // The cheer for the last attack only counts for whether this one finishes.
    const last = cheers === "last" ? attackOn(kit, field, opened(path.at(-1)!), from.session, { cheer: true }) : session!;
    return { chance: from.counted * fallsCounted(last) * downChance(last) * odds, left: share(session!), rebuff: rebuffOn(session!), odds, over: allDown(session!) };
  };
}

/** Whoever plays the attacks for `searchWays`: here (clearRow), or shared out over workers (gym-plan-runs.ts). Orders are places in the list of attacks. */
export interface WaySearch<W> {
  /** Null for one that can't be used in this place. */
  attacks: readonly ({ tickets: number; reported?: PoolAttack["reported"] } | null)[];
  battle: string; /** Whether something was done in this battle before. */ started: boolean;
  allowed: (path: readonly number[]) => boolean;
  play: (paths: number[][]) => Promise<PathDone[]> | PathDone[];
  /** Worked out exactly, and whether it clears. */
  exact: (path: number[]) => Promise<{ way: W; clears: boolean }> | { way: W; clears: boolean };
  /** Every way found with that many tickets that clears, at most SHOWN, instead of the first one. */ several: boolean;
  onTickets?: (tickets: number) => void;
}
/** The orders worth going on from: those with the least left, and a few that leave more rebuff than any with less left. */
export function goingOn<T extends Pick<PathDone, "left" | "odds" | "rebuff">>(tries: readonly T[], most: number): T[] {
  const ranked = [...tries].sort((a, b) => a.left / Math.max(0.05, a.odds) - b.left / Math.max(0.05, b.odds)), kept = ranked.slice(0, most);
  let best = Math.max(0, ...kept.map((t) => t.rebuff));
  for (const t of ranked.slice(most)) if (kept.length < most + REBUFF_BEAM && t.rebuff > best) { kept.push(t); best = t.rebuff; }
  return kept;
}

/** Ticket by ticket, until something clears it. `found` = what was tried, best first, by tickets. */
export async function searchWays<W>({ attacks, battle, started, allowed, play, exact, several, onTickets = () => {} }: WaySearch<W>): Promise<{ tickets: number | null; ways: W[]; tried: number; hopeless: boolean; found: Map<number, Tried[]> }> {
  /** Reported damage only counts where it was done, and where in the battle. */
  const fits = (reported: PoolAttack["reported"], first: boolean) => !reported || (reported.battle === battle && reported.first === first);
  const [untouched] = await play([[]]);
  const beams = new Map<number, Tried[]>([[0, [{ path: [], ...untouched! }]]]), found = new Map<number, Tried[]>();
  let tried = 0;
  for (let tickets = 1; tickets <= MOST_TICKETS; tickets++) {
    onTickets(tickets);
    const paths = attacks.flatMap((attack, i) => (!attack ? [] : (beams.get(tickets - attack.tickets) ?? []).flatMap(({ path, over }) => (over || !fits(attack.reported, path.length === 0 && !started) || !allowed([...path, i]) ? [] : [[...path, i]]))));
    const done = paths.length ? await play(paths) : [], tries = paths.map((path, n): Tried => ({ path, ...done[n]! }));
    tried += tries.length;
    tries.sort((a, b) => b.chance - a.chance || a.left - b.left);
    found.set(tickets, tries);
    // Nothing hurts them, such as special attacks where only physical ones count: more of the same doesn't either.
    if (tickets === 3 && [1, 2, 3].every((t) => found.get(t)!.every((x) => x.left > untouched!.left - 0.01))) return { tickets: null, ways: [], tried, hopeless: true, found };
    // A sure finish isn't needed to go on, so those with the least left are; a lucky order only as far as it is likely.
    beams.set(tickets, goingOn(tries, tickets === 1 ? FIRST_BEAM : BEAM));
    // Only the best few are worked out exactly, which can also show that one clears that didn't seem to.
    const best = tries.slice(0, SHOWN).filter((t) => t.chance > 0.2), ways: W[] = [];
    if (several) for (const { way, clears } of await Promise.all(best.map((t) => exact(t.path)))) { if (clears) ways.push(way); }
    else for (const t of best) { const { way, clears } = await exact(t.path); if (clears) { ways.push(way); break; } }
    if (ways.length) return { tickets, ways, tried, hopeless: false, found };
  }
  return { tickets: null, ways: [], tried, hopeless: false, found };
}

/** The cheapest ways to clear a battle. `onTickets` hears how many tickets are being looked at. */
export async function clearRow(kit: BattleKit, open: OpenPool, field: ChainField, { brief = false, onTickets }: { /** Only how many tickets it takes, and one way to do it. */ brief?: boolean; onTickets?: (tickets: number) => void } = {}): Promise<ClearRow> {
  const { pool } = open, everyone = await open.all(field), player = pathPlayer<number>(kit, field, pool.settings.cheers, null, (i) => everyone[i]!);
  const { tickets: enough, ways: clearing, tried, hopeless, found } = await searchWays({
    attacks: everyone, battle: battleKey(field.battle as ExportBattle), started: false, allowed: () => true, several: false, onTickets, play: (paths) => paths.map(player),
    exact: (path) => { const way = wayOf(kit, pool, field, everyone, path, false); return { way, clears: overall(way) >= CLEARS }; },
  });
  if (hopeless) return { tickets: null, tried, ways: [] };
  if (brief) return { tickets: enough, tried, ways: clearing };
  const most = enough ?? MOST_TICKETS, ways: ClearWay[] = [];
  // One of each ticket split before a second one of any, and never the same attacks in another order.
  const pick = (list: readonly Tried[], n: number) => {
    const splits = new Set<string>(), sets = new Set<string>(), one: Tried[] = [], more: Tried[] = [];
    for (const t of list) {
      const set = t.path.map((i) => pool.attacks[i]!.pairIds.slice().sort().join()).sort().join("|"), split = patternOf(pool, t.path);
      if (sets.has(`${split} ${set}`)) continue;
      sets.add(`${split} ${set}`);
      (splits.has(split) ? more : one).push(t);
      splits.add(split);
    }
    return [...one, ...more].slice(0, n);
  };
  for (const t of pick(found.get(most - 1) ?? [], NEARLY)) { const way = wayOf(kit, pool, field, everyone, t.path, true); if (way.gear !== null) ways.push(way); }
  const last: ClearWay[] = [];
  for (const t of pick((found.get(most) ?? []).filter((x) => enough === null || x.chance > 0.2), SHOWN)) { const way = wayOf(kit, pool, field, everyone, t.path, true); if (way.gear !== null || overall(way) >= 0.01) last.push(way); }
  return { tickets: enough, tried, ways: [...ways, ...last].sort((a, b) => a.tickets - b.tickets || Number(overall(b) >= CLEARS) - Number(overall(a) >= CLEARS) || a.attacks.length - b.attacks.length || overall(b) - overall(a)) };
}

/** A way worked out exactly; `whole` = with the gear it needs, `start` = what was already done in this battle. */
export function wayOf(kit: BattleKit, pool: ClearPool, field: ChainField, everyone: readonly (Opened | null)[], path: readonly number[], whole: boolean, start: BattleSession | null = null): ClearWay {
  const { cheers, gear: set } = pool.settings, attacks = path.map((i) => everyone[i]!);
  const at = (gear?: number) => {
    const { chance, left, luck } = playWay(kit, field, attacks, cheers, { gear, start }), odds = luckOdds([{ luck }]);
    return { chance, left, luck, odds: luck.length ? odds : 1, withoutLuck: luck.length ? playWay(kit, field, attacks, cheers, { gear, noLuck: true, start }).chance : null };
  };
  const now = at();
  let gear: number | null = null;
  if (whole) {
    const does = (g: number) => overall(g === set && !attacks.some((a) => a.ownGear) ? now : at(g)) >= CLEARS;
    let [from, to] = does(set) ? [0, set] : does(MOST_GEAR) ? [set + 1, MOST_GEAR] : [1, 0];
    if (from <= to) {
      while (from < to) { const mid = Math.floor((from + to) / 2); if (does(mid)) to = mid; else from = mid + 1; }
      gear = to;
    }
  }
  return { attacks: [...path], tickets: attacks.reduce((s, a) => s + a.tickets, 0), ...now, gear };
}

/** Battles with the same enemies and rule need the same, so they are worked out once. Circuits in order. */
export function sameBattles(battles: readonly ExportBattle[], slot: number): number[][] {
  const groups = new Map<string, number[]>();
  for (const b of battles.filter((x) => x.slot === slot && x.units.some((u) => u.position === "center")).sort((x, y) => x.circuit - y.circuit)) {
    const key = battleKey(b);
    groups.set(key, [...(groups.get(key) ?? []), b.circuit]);
  }
  return [...groups.values()];
}
/** "C15 to C30", "C4", "C4, C9". */
export function circuitsText(circuits: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const c of circuits) { const last = runs.at(-1); if (last && last[1] === c - 1) last[1] = c; else runs.push([c, c]); }
  return runs.map(([a, b]) => (a === b ? `C${a}` : `C${a} to C${b}`)).join(", ");
}
