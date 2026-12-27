// How much gear % the attacks on a stage need before it falls: moves ↑, sync moves ↑, or both together. Every try plays all the
// attacks again, because an enemy that falls earlier changes what comes after. It takes a few seconds, so it runs in a worker
// (chain-gear-worker.ts).
//
// The % works like the gym's default gear (shared/gear-sets.mjs gymGearSet): the same conditions, such as the type's zone, in the same
// proportions, on the pairs whose theme fits. Past 36% real gear needs the 5% effects, whose conditions are others (a paralyzed enemy,
// full HP); their % still counts here with the default set's conditions, and the answer says so. Every attack has the same gear %, and the Atk and Sp. Atk of the gear it counts with now.
import type { BattleSession, EngineResolvedGear } from "@battleplanner/engine";
import { gymGearSet, gymGearTypeId } from "../../shared/gear-sets.mjs";
import { leaveOn, type ChainEnds } from "./chain-ends";
import { percent, startAfter, type ChainAttack, type ChainField } from "./attack-chain";
import type { BattleKit, EnginePair } from "./battle-engine";
import { formatDamage } from "./damage-log";
import { faintPick, healthAtEnd, healthOf, isFaintPick, isGamble } from "./enemy-health";
import { replayRotation, rewindSession, type RotationStep } from "./rotation-replay";
import type { TicketCount } from "./team-planning";

/** What the gym's default sets have. */
export const USUAL_GEAR = 30;
/** Nine effects of 4%, the most a weather, terrain or zone gives. */
const MOST_FIELD_GEAR = 36;
/** Nine effects of 5%, the highest in the game: 15% per piece, for moves and sync moves together, because each effect helps only one of them. */
export const MOST_GEAR = 45;
/** Steps in which moves ↑ and sync moves ↑ share the gear. */
const SHARE = 3;
const SURE = 0.99, HALF = 0.5;

export interface GearSplit { move: number; sync: number }
/** The least that is enough, each null when it isn't enough at its most. `both` only when it takes less than either alone. */
export interface GearNeed { move: number | null; sync: number | null; both: GearSplit | null }
export interface ChainGear {
  sure: GearNeed;
  half: GearNeed;
  /** With the most gear there is, when that doesn't surely do it: the best split, its chance, and what is left on average. */
  most: (GearSplit & { chance: number; left: { label: string; mean: number }[] }) | null;
}
/** One attack from its start, with what its pairs get from the gym's default sets for its type. */
export interface GearAttack { /** ChainAttack.ends */ ends?: ChainEnds | null; session: BattleSession; plan: ChainAttack["plan"]; tickets: TicketCount; enemySetup: ChainAttack["enemySetup"]; moves: EngineResolvedGear[]; syncs: EngineResolvedGear[] }
export interface ChainGearQuery {
  attacks: GearAttack[]; field: ChainField;
  /** A sync move that isn't ready is used as soon as it is, instead of being left out. It has to be as the attacks themselves were played. */
  delaySync: boolean;
  /** Described after the last attack. */
  ends?: ChainEnds | null;
}
export type ChainGearReply = { gear: ChainGear } | { error: string };

type Pairs = { types?: string[]; slots: { pairId: string }[] };
/** `teamOf` = the attack's team, `pairTypeId` = a pair's type; the type decides which moves the gear helps, as for the gym's default gear. */
export async function gearAttacks(kit: BattleKit, attacks: readonly ChainAttack[], leaderTypeId: number | null, teamOf: (attack: ChainAttack) => Pairs | null, pairTypeId: (pairId: string) => number | null): Promise<GearAttack[] | null> {
  const catalog = await kit.gearCatalog();
  if (!catalog) return null;
  const out: GearAttack[] = [];
  for (const attack of attacks) {
    const { session, plan, tickets, enemySetup } = attack;
    const typeId = gymGearTypeId(teamOf(attack) ?? { slots: session.builds.map((b) => ({ pairId: b.pair.trackerPairId })) }, { leaderTypeId, pairTypeId }) ?? leaderTypeId;
    const [moves, syncs] = (["moves", "sync"] as const).map((kind) => typeId === null ? null : gymGearSet(typeId, kind));
    if (!moves || !syncs) return null;
    const resolved = (slots: Parameters<typeof kit.engine.resolvePairGear>[1]) => session.builds.map((b) => kit.engine.resolvePairGear(catalog, slots, b.pair as unknown as EnginePair, { attackTypeId: typeId }));
    out.push({ session: rewindSession(session), plan, tickets, enemySetup, ends: attack.ends, moves: resolved(moves.slots), syncs: resolved(syncs.slots) });
  }
  return out;
}

/** An attack's builds with this much gear %. */
export function withGear({ session, moves, syncs }: Pick<GearAttack, "session" | "moves" | "syncs">, { move, sync }: GearSplit): BattleSession["builds"] {
  const part = (gear: EngineResolvedGear, percent: number) => gear.damageEffects.map((e) => ({ ...e, percent: (e.percent * percent) / USUAL_GEAR }));
  return session.builds.map((b, i) => {
    // Gear typed in by hand is only used without a set, so its stats move into one.
    const stats = b.resolvedGear ?? (b.gear.attack || b.gear.specialAttack ? { ...moves[i]!, attack: b.gear.attack, specialAttack: b.gear.specialAttack } : moves[i]!);
    return { ...b, resolvedGear: { ...stats, damageEffects: [...part(moves[i]!, move), ...part(syncs[i]!, sync)] } };
  });
}

/** The steps with every enemy that may be down counted as still up, until it surely is down. */
export const countedUp = (plan: readonly RotationStep[], enemies: readonly { id: string }[]): RotationStep[] => plan.map((step) =>
  step.kind === "action" ? { ...step, selected: [...step.selected.filter((id) => !isFaintPick(id)), ...enemies.map((e) => faintPick(e.id, false))] } : step);
/** How likely it is that all those the rolls decide about fell where the battle goes on as if they had. */
export const fallsCounted = (session: BattleSession) => healthOf(session).flatMap((t) => t.calls).reduce((p, c) => p * (isGamble(c) && c.down ? c.chance : 1), 1);

interface Stage { chance: number; left: { label: string; mean: number }[] }
/**
 * Every attack with this much gear %: how likely the stage falls by the rolls, and what is left on average. A battle that goes on as if an
 * enemy fell says nothing about when it didn't, although later moves may well finish it. So then the attacks are also played with everyone
 * counted as up until they surely fell, and the better of the two counts: both leave ways to win out, so neither says too much.
 */
export function stageWith(kit: BattleKit, query: ChainGearQuery, split: GearSplit): Stage {
  const [usual, counted] = stageOnce(kit, query, split, false);
  if (counted === 1) return usual;
  const [up] = stageOnce(kit, query, split, true);
  return up.chance > usual.chance ? up : usual;
}
function stageOnce(kit: BattleKit, { attacks, field, delaySync, ends }: ChainGearQuery, split: GearSplit, up: boolean): [Stage, number] {
  let last: BattleSession | null = null, counted = 1;
  for (const attack of attacks) {
    const builds = withGear(attack, split), { session, tickets, enemySetup } = attack;
    const start: BattleSession = last ? startAfter(kit, builds, builds.map((b) => b.pair.displayName), field, { tickets, setup: enemySetup ?? {} }, leaveOn(last, attack.ends)).session
      : { ...session, builds, context: { ...session.context, builds } };
    last = replayRotation(kit.engine, start, up ? countedUp(attack.plan, session.enemies) : attack.plan, { delaySync }).session;
    counted *= fallsCounted(last);
  }
  const health = healthAtEnd(leaveOn(last!, ends));
  return [{
    chance: health.length ? health.reduce((p, e) => p * (e.down ? 1 : e.gone), counted) : 0,
    left: health.filter((e) => e.left && !e.down).map((e) => ({ label: e.label, mean: e.left!.mean })),
  }, counted];
}

/** The first whole number from `from` to `to` that is enough, when `to` is. */
function least(from: number, to: number, enough: (n: number) => boolean): number {
  let [low, high] = [from, to];
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (enough(mid)) high = mid; else low = mid + 1;
  }
  return high;
}

export function chainGear(kit: BattleKit, query: ChainGearQuery): ChainGear {
  const known = new Map<string, ReturnType<typeof stageWith>>();
  const at = (move: number, sync: number) => {
    const key = `${move}/${sync}`;
    if (!known.has(key)) known.set(key, stageWith(kit, query, { move, sync }));
    return known.get(key)!;
  };
  const splits = (total: number): GearSplit[] => Array.from({ length: Math.max(0, Math.ceil(total / SHARE) - 1) }, (_, i) => ({ sync: (i + 1) * SHARE, move: total - (i + 1) * SHARE }));
  const need = (target: number): GearNeed => {
    const alone = (chance: (n: number) => number) => (chance(MOST_GEAR) >= target ? least(0, MOST_GEAR, (n) => chance(n) >= target) : null);
    const move = alone((n) => at(n, 0).chance), sync = alone((n) => at(0, n).chance);
    const enough = (total: number) => splits(total).find((s) => at(s.move, s.sync).chance >= target);
    const most = Math.min(move ?? MOST_GEAR + 1, sync ?? MOST_GEAR + 1) - 1;
    return { move, sync, both: most > SHARE && enough(most) ? enough(least(SHARE + 1, most, (t) => Boolean(enough(t))))! : null };
  };
  const sure = need(SURE), half = need(HALF);
  if (sure.move !== null || sure.sync !== null || sure.both) return { sure, half, most: null };
  const left = (r: ReturnType<typeof stageWith>) => r.left.reduce((sum, e) => sum + e.mean, 0);
  const [best] = [{ move: MOST_GEAR, sync: 0 }, { move: 0, sync: MOST_GEAR }, ...splits(MOST_GEAR)].map((s) => ({ ...s, ...at(s.move, s.sync) }))
    .sort((a, b) => b.chance - a.chance || left(a) - left(b));
  return { sure, half, most: best! };
}

/** The gear % the attacks count with now, when it is the same for all of them and every pair with any. */
export function gearInUse(attacks: readonly Pick<ChainAttack, "session">[]): GearSplit | null {
  const all = attacks.map(({ session }) => session.builds.map((b): GearSplit => {
    const sum = (family: string) => b.resolvedGear!.damageEffects.filter((e) => e.family === family).reduce((s, e) => s + e.percent, 0);
    return b.resolvedGear ? { move: sum("moveDamage"), sync: sum("syncMoveDamage") } : { move: b.gear.moveDamagePercent ?? 0, sync: b.gear.syncDamagePercent ?? 0 };
  }).reduce((a, b) => (b.move + b.sync > a.move + a.sync ? b : a)));
  return all.length && all.every((g) => g.move === all[0]!.move && g.sync === all[0]!.sync) ? all[0]! : null;
}

/** "27% moves", "12% moves and 9% sync moves". */
export const splitText = ({ move, sync }: GearSplit) => [move ? `${move}% moves` : "", sync ? `${sync}% sync moves` : ""].filter(Boolean).join(" and ") || "no gear %";

const needText = ({ move, sync, both }: GearNeed) =>
  [move === null ? null : { move, sync: 0 }, sync === null ? null : { move: 0, sync }, both].flatMap((s) => (s ? [splitText(s)] : [])).join(", or ");
const needsNone = ({ move, sync }: GearNeed) => move === 0 || sync === 0;
/** The answer in sentences. */
export function gearLines({ sure, half, most }: ChainGear): string[] {
  const lines: string[] = [];
  const surely = needText(sure), often = needText(half);
  if (needsNone(sure)) return ["The stage falls without any gear %."];
  if (surely) lines.push(`To surely clear it: ${surely}.`);
  if (often && often !== surely) lines.push(needsNone(half) ? "For an even chance: no gear %." : `For an even chance: ${often}.`);
  if (!most && (sure.move === null) !== (sure.sync === null)) lines.push(`${sure.move === null ? "Moves" : "Sync moves"} gear alone can't surely do it.`);
  if (most) {
    const best = `even ${splitText(most)}, the most there is, ${most.chance > 0 ? `clears it in ${percent(most.chance)} of cases` : `leaves ${most.left.map((e) => `${e.label} ${formatDamage(e.mean)}`).join(", ")}`}`;
    lines.push(often || most.chance > 0 ? `No gear surely clears it: ${best}.` : `No gear is enough: ${best}.`);
  }
  const highest = Math.max(...[sure, half].flatMap(({ move, sync, both }) => [move ?? 0, sync ?? 0, both ? both.move + both.sync : 0]), most ? most.move + most.sync : 0);
  if (highest > MOST_FIELD_GEAR) lines.push(`More than ${MOST_FIELD_GEAR}% takes 5% effects, which only work on a condition such as a paralyzed or trapped enemy or full HP. This counts as if it is met.`);
  else if (highest > USUAL_GEAR) lines.push(`More than ${USUAL_GEAR}% takes pieces that rolled the same effect twice.`);
  return lines;
}

/** Works it out off the page's own thread. `cancel` stops it; the promise then never settles. */
export function startChainGear(query: ChainGearQuery): { gear: Promise<ChainGear>; cancel: () => void } {
  const worker = new Worker(new URL("./chain-gear-worker.ts", import.meta.url), { type: "module" });
  const gear = new Promise<ChainGear>((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || "The damage engine could not be started."));
    worker.onmessage = ({ data }: MessageEvent<ChainGearReply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data.gear));
    worker.postMessage(query);
  }).finally(() => worker.terminate());
  return { gear, cancel: () => worker.terminate() };
}
