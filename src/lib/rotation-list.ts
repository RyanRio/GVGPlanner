// Builds & Damage › Rotations: which rotations there are for a leader (its own and those for every Gym Battle) and what their
// damage means for a planner. Pure and without the engine, so the Teams page can list them too; the damage at full investment
// comes from max-rotation.ts.
import { gearTypeName } from "../../shared/gear-sets.mjs";
import type { GymChallenge } from "../types";
import type { EnemySetupState } from "./battle-engine-bridge";
import type { SharedRotation } from "./rotation-replay";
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
  /** Set for the gym's rotations for every Gym Battle. */
  shared: SharedRotation | null;
  /** The newest version. */
  saved: SavedSimulation;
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
// Saved rotations are never changed in the database. Saving one again adds a row that names the rotation it belongs to (its line), and
// the newest row counts. A line is "saved:<id of its first row>", or the name a shared rotation was given with its first row.
export const lineOf = (sim: Pick<SavedSimulation, "id" | "recipe">): string => sim.recipe?.line ?? `saved:${sim.id}`;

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
/** What makes a rotation the gym's everywhere: as its newest version says, or the last one that does. */
export const sharedOf = (versions: readonly SavedSimulation[]): SharedRotation | null => versions.find((v) => v.recipe?.shared)?.recipe?.shared ?? null;

/** Where a rotation is in the list; `line` = the run to show. */
export interface RotationPlace { line: string; slot: number }

const RUN_LABELS = { first: "First run", next: "Next runs", only: "" } as const;
const runOrder = ({ shared }: RotationRunSource) => (shared?.run === "next" ? 1 : 0);

export function rotationsForLeader(challenge: GymChallenge, slot: number, templates: TeamTemplate[], saved: readonly SavedSimulation[]): RotationEntry[] {
  const leader = challenge.leaders.find((l) => l.slotNumber === slot);
  if (!leader) return [];
  const teams = teamsForLeader(templates, challenge, slot);
  const teamOf = (pairIds: readonly string[]) => teams.find((t) => teamHasPairs(t, pairIds)) ?? null;
  const chains = new Map<string, RotationEntry>(), own: RotationEntry[] = [];
  for (const [line, versions] of rotationVersions(saved)) {
    const newest = versions[0]!, shared = sharedOf(versions), team = teamOf(newest.pairIds);
    const run = { key: line, pairIds: newest.pairIds, tickets: newest.tickets, shared, saved: newest, versions };
    if (!shared) {
      if (newest.leaderSlot === slot) own.push({ id: line, name: newest.name || "Untitled", slot, anyLeader: false, attackType: null,
        runs: [{ ...run, label: "", team: templates.find((t) => t.id === newest.teamId) ?? team }] });
      continue;
    }
    if (shared.leaderType !== "any" && shared.leaderType !== leader.weaknessType && !team) continue;
    const entry = chains.get(shared.chain) ?? { id: `shared:${shared.chain}`, name: shared.chain, slot, runs: [], anyLeader: shared.leaderType === "any", attackType: shared.attackType };
    entry.runs = [...entry.runs, { ...run, label: RUN_LABELS[shared.run], team }].sort((a, b) => runOrder(a) - runOrder(b));
    chains.set(shared.chain, entry);
  }
  return [...[...chains.values()].sort((a, b) => a.name.localeCompare(b.name)), ...own];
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
