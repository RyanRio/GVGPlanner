// Builds & Damage › Rotations: which rotations there are for a leader (its own and those for every Gym Battle) and what their
// damage means for a planner. Pure and without the engine, so the Teams page can list them too; the damage at full investment
// comes from max-rotation.ts.
import { gearTypeName } from "../../shared/gear-sets.mjs";
import { lineOf, rotationId, rotationVersions, runLabel, runOrder, sharedOf } from "../../shared/rotation-versions.mjs";
import type { GymChallenge } from "../types";
import { breakName, type EnemySetupState } from "./battle-engine-bridge";
import type { SharedRotation } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";
import { gymTeams, teamsForLeader, type TeamTemplate, type TicketCount } from "./team-planning";

/** One run: a team's steps in one attack. */
export interface RotationRunSource {
  /** Its line: the same for every version (`lineOf`). */
  key: string;
  label: string;
  pairIds: readonly string[];
  tickets: TicketCount;
  /** The saved team it belongs to; its default gear is used. */
  team: TeamTemplate | null;
  /** Set for the gym's rotations for every Gym Battle. */
  shared: SharedRotation | null;
  /** The guest who made it; null = the gym's own. */
  guestName: string | null;
  guestId: string | null;
  /** The newest version. */
  saved: SavedSimulation;
  /** Every saved version, newest first. */
  versions: readonly SavedSimulation[];
  /** Its place in a chain of attacks on the same enemies (attack-chain.ts), from 0; `before` = the one it goes on from. */
  attack: number;
  before: RotationRunSource | null;
}
/** A rotation as the planner sees it: one run, or a first run and the one repeated after it. */
export interface RotationEntry {
  /** The same for every leader it is listed under. */
  id: string;
  name: string;
  slot: number;
  runs: RotationRunSource[];
  /** Listed under every leader. */
  anyLeader: boolean;
  /** The type most of its damage has; null when nobody said. */
  attackType: string | null;
}

/** Whether a rotation of this type does neutral damage to a leader: said next to its figures. */
export const isNeutral = ({ attackType }: Pick<RotationEntry, "attackType">, weaknessType: string) => attackType !== null && weaknessType !== "" && attackType !== weaknessType;

/**
 * Every rotation once, best first. One for any leader stands under the leader that shows what it is made for: neutral damage. Where only
 * supereffective hits count that is nothing, and then under the leader it does most against.
 */
export function onePerRotation<T extends { entry: RotationEntry; damage: number | null | undefined }>(ranked: readonly T[], weaknessOf: (slot: number) => string): T[] {
  const place = (id: string) => ranked.find(({ entry, damage }) => entry.id === id && damage && isNeutral(entry, weaknessOf(entry.slot))) ?? ranked.find(({ entry }) => entry.id === id);
  return ranked.filter((row) => !row.entry.anyLeader || place(row.entry.id) === row);
}

/** Whether the team can be exactly these pairs, alternates included. */
export function teamHasPairs(team: Pick<TeamTemplate, "slots">, pairIds: readonly string[]): boolean {
  if (team.slots.length !== pairIds.length) return false;
  const fits = (slot: number, left: readonly string[]): boolean => slot === team.slots.length
    || left.some((id) => (team.slots[slot]!.pairId === id || team.slots[slot]!.alternates.includes(id)) && fits(slot + 1, left.filter((x) => x !== id)));
  return fits(0, pairIds);
}

/* ---------- versions ---------- */
export { lineOf, rotationVersions, sharedOf };
export const latestVersions = (saved: readonly SavedSimulation[]) => [...rotationVersions(saved).values()].map((versions) => versions[0]!);

export function rotationsForLeader(challenge: GymChallenge, slot: number, templates: TeamTemplate[], saved: readonly SavedSimulation[]): RotationEntry[] {
  const leader = challenge.leaders.find((l) => l.slotNumber === slot);
  if (!leader) return [];
  const teams = teamsForLeader(templates, challenge, slot);
  // The gym's own team first: a guest's team of the same pairs mustn't change the gear a rotation is played with.
  const gymTeamOf = (pairIds: readonly string[]) => gymTeams(teams).find((t) => teamHasPairs(t, pairIds)) ?? null;
  const chains = new Map<string, RotationEntry>(), own: RotationEntry[] = [];
  for (const [line, versions] of rotationVersions(saved)) {
    const newest = versions[0]!, shared = sharedOf(versions), team = gymTeamOf(newest.pairIds);
    const run = { key: line, pairIds: newest.pairIds, tickets: newest.tickets, shared, guestName: newest.guestName, guestId: newest.guestId, saved: newest, versions, attack: 0, before: null };
    if (!shared) {
      if (newest.leaderSlot !== slot || newest.challengeId !== challenge.id) continue;
      const teamFor = (id: string | null, pairIds: readonly string[]) => templates.find((t) => t.id === id) ?? gymTeamOf(pairIds) ?? teams.find((t) => teamHasPairs(t, pairIds)) ?? null, next = newest.recipe?.next ?? [];
      const runs: RotationRunSource[] = [{ ...run, label: next.length ? attackLabel(0) : "", team: teamFor(newest.teamId, newest.pairIds) }];
      next.forEach((a, i) => {
        const pairIds = a.builds.map((b) => b.pairId);
        runs.push({ ...run, key: `${line}#${i + 2}`, label: attackLabel(i + 1), pairIds, tickets: a.tickets, team: teamFor(a.teamId, pairIds), attack: i + 1, before: runs[i]! });
      });
      own.push({ id: line, name: newest.name || "Untitled", slot, anyLeader: false, attackType: null, runs });
      continue;
    }
    if (shared.leaderType !== "any" && shared.leaderType !== leader.weaknessType && !team) continue;
    const entry = chains.get(shared.chain) ?? { id: rotationId(line, shared), name: shared.chain, slot, runs: [], anyLeader: shared.leaderType === "any", attackType: shared.attackType };
    entry.runs = [...entry.runs, { ...run, label: runLabel(shared), team }].sort((a, b) => runOrder(a.shared) - runOrder(b.shared));
    chains.set(shared.chain, entry);
  }
  return [...[...chains.values()].sort((a, b) => a.name.localeCompare(b.name)), ...own];
}

const attackLabel = (attack: number) => `Attack ${attack + 1}`;
/** Whether its runs are attacks in a row that each go on from the one before, unlike a first run and the one repeated after it. */
export const isChain = (entry: Pick<RotationEntry, "runs">) => entry.runs.some((r) => r.attack > 0);

export const usesTeam = (entry: RotationEntry, team: TeamTemplate) => entry.runs.some((r) => r.team?.id === team.id || teamHasPairs(team, r.pairIds));

/** Whether an earlier run has to leave something on the enemies. A cheer comes from another player and leaves nothing. */
export const isPrepared = (setup: EnemySetupState) => Boolean(setup.defenseRank || setup.specialDefenseRank || setup.rebuffRanks || setup.affected || setup.conditions?.length || setup.breaks?.length || Object.values(setup.otherRebuffs ?? {}).some(Boolean));

/** From this share of its damage on fresh enemies, a run is worth playing without a setup run: that takes a ticket too. */
const WORKS_FRESH = 0.75;
/** From here a setup run makes no difference worth naming, for instance because the enemies fall either way. */
const SAME_FRESH = 0.97;
/** What a setup run is worth to a run that does this share of its damage on fresh enemies. */
export const setupUse = (freshShare: number): "same" | "helps" | "needed" => (freshShare >= SAME_FRESH ? "same" : freshShare >= WORKS_FRESH ? "helps" : "needed");

const signedRank = (rank: number) => `${rank > 0 ? "+" : "−"}${Math.abs(rank)}`;
/** What an earlier run has to leave on the enemies, piece by piece. */
export const setupParts = (setup: EnemySetupState, leaderType: string): string[] => [
  ...(setup.defenseRank ? [`Def ${signedRank(setup.defenseRank)}`] : []), ...(setup.specialDefenseRank ? [`Sp. Def ${signedRank(setup.specialDefenseRank)}`] : []),
  ...(setup.rebuffRanks ? [`${leaderType} rebuff −${setup.rebuffRanks}`] : []),
  ...Object.entries(setup.otherRebuffs ?? {}).filter(([, rank]) => rank).map(([type, rank]) => `${gearTypeName(Number(type))} rebuff −${rank}`),
  ...(setup.conditions?.length ? setup.conditions : setup.affected ? ["A status or interference"] : []),
  ...(setup.breaks ?? []).map(breakName),
];

/**
 * What must be true before the run starts, in sentences without a period. `freshShare`: how much of the damage is left against fresh
 * enemies.
 */
export function runNeeds(setup: EnemySetupState, leaderType: string, { afterFirstRun = false, freshShare = 0 }: { afterFirstRun?: boolean; freshShare?: number } = {}): string[] {
  const drop = (rank: number | undefined, what: string) => (rank ? [`${what} ${signedRank(rank)}`] : []);
  const rebuff = (rank: number, type: string) => `a −${rank} ${type} rebuff`;
  const left = [
    ...drop(setup.defenseRank, "Def"), ...drop(setup.specialDefenseRank, "Sp. Def"), ...(setup.rebuffRanks ? [rebuff(setup.rebuffRanks, leaderType)] : []),
    ...Object.entries(setup.otherRebuffs ?? {}).filter(([, rank]) => rank).map(([type, rank]) => rebuff(rank, gearTypeName(Number(type)))),
    ...(setup.affected && !setup.conditions?.length ? ["a status condition or interference"] : []),
    ...(setup.breaks ?? []).map((b) => `a ${breakName(b)}`),
  ];
  const and = new Intl.ListFormat("en-US");
  const what = [and.format((setup.conditions ?? []).map((c) => c.toLowerCase())), left.length ? `with ${and.format(left)}` : ""].filter(Boolean).join(", ");
  return [
    ...(setup.cheer ? ["Needs a cheer (+50% power)"] : []),
    ...(!what ? [] : [afterFirstRun ? `Needs the enemies as the first run leaves them: ${what}`
      : setupUse(freshShare) === "same" ? `Made for enemies that a setup run left ${what}, but does as much here without one`
      : `${setupUse(freshShare) === "helps" ? "Does more after a setup run" : "Needs a setup run first"}, usually 1 ticket, that leaves the enemies ${what}`]),
  ];
}

/** One enemy's share of a run. `mean` stops at its HP, `full` doesn't. */
export interface EnemyFigure { label: string; mean: number; full: number; min: number; p25: number; maxHp: number | null }

/** Attacks until every enemy is down on average, repeating the last run; null when an enemy takes nothing or has no known HP. */
export function runsToClear(runs: readonly (readonly EnemyFigure[])[]): number | null {
  const count = runs[0]?.length ?? 0;
  const last = runs.at(-1);
  if (!count || !last) return null;
  let most = 0;
  for (let i = 0; i < count; i++) {
    const hp = last[i]!.maxHp;
    if (!hp) return null;
    let left = hp * 0.999, n = 0;
    for (const run of runs) { if (left > 0) { left -= run[i]!.full; n++; } }
    if (left > 0) {
      if (last[i]!.full <= 0) return null;
      n += Math.ceil(left / last[i]!.full);
    }
    most = Math.max(most, n);
  }
  return most;
}

export type Verdict = { kind: "clears" | "maybe" | "short" | "none"; text: string };
/** `chance` = how likely one run clears it (outcomeOf in attack-chain.ts), which the figures alone can put too low where a side may fall early. */
export function clearVerdict(runs: readonly (readonly EnemyFigure[])[], chance = 0): Verdict {
  const first = runs[0] ?? [];
  if (first.some((e) => !e.maxHp)) return { kind: "none", text: "Enemy HP isn't known yet" };
  const n = runsToClear(runs);
  if (n === null) return { kind: "none", text: first.every((e) => e.full <= 0) ? "No damage here" : "Doesn't reach every enemy" };
  if (n > 1 && chance < 0.5) return { kind: "short", text: `About ${n} runs to clear` };
  if (first.every((e) => e.min >= e.maxHp!)) return { kind: "clears", text: "Clears in one run" };
  return chance >= 0.75 || first.every((e) => e.p25 >= e.maxHp!) ? { kind: "clears", text: "Usually clears in one run" } : { kind: "maybe", text: "Can clear in one run" };
}

/** What rotations are ranked by: damage per ticket. A chain counts as the average of its runs. */
export function damagePerTicket(runs: readonly { total: number; tickets: number }[]): number {
  return runs.length ? runs.reduce((s, r) => s + r.total / r.tickets, 0) / runs.length : 0;
}
