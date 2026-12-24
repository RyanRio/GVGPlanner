// Builds & Damage › Rotations: which rotations there are for a leader (the gym's known ones and the saved ones) and what their
// damage means for a planner. Pure and without the engine, so the Teams page can list them too; the damage at full investment
// comes from max-rotation.ts.
import { gearTypeName } from "../../shared/gear-sets.mjs";
import type { GymChallenge } from "../types";
import type { EnemySetupState } from "./battle-engine-bridge";
import { KNOWN_ROTATIONS, knownRunName, type KnownRotation } from "./known-rotations";
import type { SavedSimulation } from "./simulations-data";
import { teamsForLeader, type TeamTemplate, type TicketCount } from "./team-planning";

/** One run: a team's steps in one attack. */
export interface RotationRunSource {
  /** Its line: the same for every version (`lineOf`). */
  key: string;
  label: string;
  pairIds: readonly string[];
  tickets: TicketCount;
  /** The saved team it belongs to; its default gear is used. */
  team: TeamTemplate | null;
  known: KnownRotation | null;
  /** The newest saved version; null for a known run nobody has edited. */
  saved: SavedSimulation | null;
  /** Every saved version, newest first. */
  versions: readonly SavedSimulation[];
}
/** A rotation as the planner sees it: one run, or a first run and the one repeated after it. */
export interface RotationEntry {
  /** The same for every leader it is listed under. */
  id: string;
  name: string;
  slot: number;
  runs: RotationRunSource[];
  /** Made for neutral damage, so it is listed under every leader. */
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
// Saved rotations are never changed in the database. Saving one again adds a row that names the rotation it belongs to (its line), and
// the newest row counts. A line is "known:<name>" for a rotation from known-rotations.ts and "saved:<id of its first row>" for others.
export const lineOfKnown = (known: KnownRotation) => `known:${known.name}`;
export function lineOf(sim: Pick<SavedSimulation, "id" | "name" | "pairIds" | "recipe">): string {
  if (sim.recipe?.line) return sim.recipe.line;
  // Edits of a known run from before there were versions (2026-12-24) were saved apart, under the run's own name.
  const known = sim.recipe && sim.recipe.line === undefined
    ? KNOWN_ROTATIONS.find((k) => knownRunName(k) === sim.name && k.pairIds.length === sim.pairIds.length && k.pairIds.every((id) => sim.pairIds.includes(id))) : undefined;
  return known ? lineOfKnown(known) : `saved:${sim.id}`;
}

/** Every line's versions, newest first. */
export function rotationVersions(saved: readonly SavedSimulation[]): Map<string, SavedSimulation[]> {
  const lines = new Map<string, SavedSimulation[]>();
  for (const sim of [...saved].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const line = lineOf(sim);
    lines.set(line, [...(lines.get(line) ?? []), sim]);
  }
  return lines;
}
export const latestVersions = (saved: readonly SavedSimulation[]) => [...rotationVersions(saved).values()].map((versions) => versions[0]!);

/** Where a rotation is in the list; `run` = the run to show of a chain. */
export interface RotationPlace { id: string; slot: number; run?: string }
export function placeOfLine(line: string, slot: number): RotationPlace {
  const known = KNOWN_ROTATIONS.find((k) => lineOfKnown(k) === line);
  return known ? { id: `known:${known.chain.name}`, slot, run: line } : { id: line, slot };
}

export function rotationsForLeader(challenge: GymChallenge, slot: number, templates: TeamTemplate[], saved: readonly SavedSimulation[]): RotationEntry[] {
  const leader = challenge.leaders.find((l) => l.slotNumber === slot);
  if (!leader) return [];
  const teams = teamsForLeader(templates, challenge, slot);
  const teamOf = (pairIds: readonly string[]) => teams.find((t) => teamHasPairs(t, pairIds)) ?? null;
  const lines = rotationVersions(saved);
  const chains = new Map<string, RotationEntry>();
  for (const known of KNOWN_ROTATIONS) {
    const versions = lines.get(lineOfKnown(known)) ?? [];
    const team = teamOf(known.pairIds);
    if (known.leaderType !== "any" && known.leaderType !== leader.weaknessType && !team) continue;
    const entry = chains.get(known.chain.name) ?? { id: `known:${known.chain.name}`, name: known.chain.name, slot, runs: [], anyLeader: known.leaderType === "any", attackType: known.attackType };
    entry.runs.push({ key: lineOfKnown(known), label: known.chain.run === "first" ? "First run" : "Next runs", pairIds: known.pairIds, tickets: versions[0]?.tickets ?? known.tickets, team, known, saved: versions[0] ?? null, versions });
    chains.set(known.chain.name, entry);
  }
  const own = [...lines].map(([line, versions]) => ({ line, versions, s: versions[0]! })).filter(({ line, s }) => s.leaderSlot === slot && !KNOWN_ROTATIONS.some((k) => lineOfKnown(k) === line)).map(({ line, versions, s }): RotationEntry => ({
    id: line, name: s.name || "Untitled", slot, anyLeader: false, attackType: null,
    runs: [{ key: line, label: "", pairIds: s.pairIds, tickets: s.tickets, team: templates.find((t) => t.id === s.teamId) ?? teamOf(s.pairIds), known: null, saved: s, versions }],
  }));
  return [...chains.values(), ...own];
}

export const usesTeam = (entry: RotationEntry, team: TeamTemplate) => entry.runs.some((r) => r.team?.id === team.id || teamHasPairs(team, r.pairIds));

/** What must be true before the run starts, in words. */
export function runNeeds(setup: EnemySetupState, leaderType: string, afterFirstRun = false): string[] {
  const from = afterFirstRun ? "from the first run" : "from an earlier run";
  const drop = (rank: number | undefined, what: string) => (rank ? [`${what} at ${rank > 0 ? "+" : "−"}${Math.abs(rank)} ${from}`] : []);
  const rebuff = (rank: number, type: string) => `a −${rank} ${type} rebuff ${from}`;
  return [
    ...(setup.cheer ? ["a cheer (+50% power)"] : []), ...drop(setup.defenseRank, "Def"), ...drop(setup.specialDefenseRank, "Sp. Def"),
    ...(setup.rebuffRanks ? [rebuff(setup.rebuffRanks, leaderType)] : []),
    ...Object.entries(setup.otherRebuffs ?? {}).filter(([, rank]) => rank).map(([type, rank]) => rebuff(rank, gearTypeName(Number(type)))),
    ...(setup.affected ? ["a status condition or interference on the enemies"] : []),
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
export function clearVerdict(runs: readonly (readonly EnemyFigure[])[]): Verdict {
  const first = runs[0] ?? [];
  if (first.some((e) => !e.maxHp)) return { kind: "none", text: "Enemy HP isn't known yet" };
  const n = runsToClear(runs);
  if (n === null) return { kind: "none", text: first.every((e) => e.full <= 0) ? "No damage here" : "Doesn't reach every enemy" };
  if (n > 1) return { kind: "short", text: `About ${n} runs to clear` };
  if (first.every((e) => e.min >= e.maxHp!)) return { kind: "clears", text: "Clears in one run" };
  return first.every((e) => e.p25 >= e.maxHp!) ? { kind: "clears", text: "Usually clears in one run" } : { kind: "maybe", text: "Can clear in one run" };
}

/** What rotations are ranked by: damage per ticket. A chain counts as the average of its runs. */
export function damagePerTicket(runs: readonly { total: number; tickets: number }[]): number {
  return runs.length ? runs.reduce((s, r) => s + r.total / r.tickets, 0) / runs.length : 0;
}
