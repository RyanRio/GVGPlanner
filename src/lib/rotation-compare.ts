// The same rotation with different players' investment, builds and gear (Rotation window › Compare players). Each player's team is
// prepared as the damage check does it, started in the rotation's battle and played through the recorded steps
// (rotation-replay.ts). Used by src/RotationCompare.tsx; no Supabase.
import type { BattleSession } from "@battleplanner/engine";
import { gearTypeId, teamGearChoice } from "../../shared/gear-sets.mjs";
import type { ImportedMember, ImportedPair, PairCatalog } from "../types";
import { defaultBuildFor, hasGear, NO_GEAR, resolveBuild, withRotationGrid, type MemberBuild } from "./battle-builds";
import {
  damageDealt, prepareTeam, startPreparedSimulation, type BattleKit, type DamageCheckSlot, type GearedBuild, type PreparedTeam, type SimulationBattle, type TeamGearInput,
} from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import { inferEnemySetup, replayRotation, rewindSession, rotationSteps, summarizeRun, type RotationRun, type RotationStep } from "./rotation-replay";
import type { BuildAccess } from "./member-builds-data";
import { buildLabel, type TeamTemplate } from "./team-planning";

/** "own" = each player's levels and gear; "same" = the rotation's gear, with each player's levels. The grids and lucky skills are the rotation's in both. */
export type BuildMode = "own" | "same";
/** One pair of a player's team. `level` (1-10) replaces the roster's; `buildId`: null = the rotation's, "" = none. */
export interface SlotChoice { level: number | null; buildId: string | null }
export const NO_CHOICES: readonly SlotChoice[] = [0, 1, 2].map(() => ({ level: null, buildId: null }));

export interface Rotation {
  session: BattleSession;
  steps: RotationStep[];
  /** SyncPairsTracker ids in the session's order. */
  pairIds: string[];
  labels: string[];
}
export function rotationOf(session: BattleSession, label: (pairId: string) => string): Rotation {
  const pairIds = session.builds.map((b) => b.pair.trackerPairId);
  return { session, steps: rotationSteps(session), pairIds, labels: pairIds.map(label) };
}

/** Pairs the rotation needs that a member doesn't have. A rotation is for its exact pairs, so alternates don't count. */
export const missingPairs = (rotation: Pick<Rotation, "pairIds">, member: ImportedMember) => rotation.pairIds.filter((id) => !member.pairs.some((p) => p.pairId === id));

/** A roster entry at another level (6-10 = superawakening). A pair the member doesn't have is taken with EX and EX role. */
export function atLevel(pair: ImportedPair | null, pairId: string, level: number): Pick<ImportedPair, "pairId" | "rawValue" | "syncLevel" | "isEx"> {
  const raw = (pair?.rawValue || "|||||").split("|");
  while (raw.length < 6) raw.push("");
  raw[0] = String(level - 1);
  if (!pair) raw[4] = "1";
  return { ...(pair ?? { pairId }), pairId, rawValue: raw.join("|"), syncLevel: level, isEx: pair?.isEx ?? true };
}

/** The rotation's own build as a saved one whose levels follow the player's roster. */
function sharedBuild(rotation: Rotation, index: number): MemberBuild {
  const b = rotation.session.builds[index]!;
  return {
    id: "rotation", memberSlug: null, pairId: rotation.pairIds[index]!, name: "This rotation's build", isDefault: false,
    moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null, potential: b.potential ?? 0, level: b.level ?? 200, luckySkillId: b.luckySkillId ?? null,
    gridCellIds: [...b.selectedGridCellIds], gridLink: "", gear: { ...NO_GEAR, ...b.gear }, notes: "", copiedFromId: null,
  };
}

/** What a member plays the rotation with: its grid and lucky skill, also over a build of their own, which only says their levels and gear. */
function playedBuild(rotation: Rotation, index: number, member: Pick<ImportedMember, "id">, builds: readonly MemberBuild[]): MemberBuild {
  const saved = defaultBuildFor(builds, member.id, rotation.pairIds[index]!), made = sharedBuild(rotation, index);
  // Gear saved with the rotation isn't what the member has on.
  if (!saved) return { ...made, gear: { ...NO_GEAR } };
  const build = withRotationGrid(saved, made);
  return made.gridCellIds.length ? { ...build, id: made.id, name: made.name } : build;
}

export interface PlayerTeam { slots: DamageCheckSlot[]; investment: string[]; /** 1 to 10, 6 and more = superawakening. */ levels: number[]; buildNames: string[] }

export function playerTeam(rotation: Rotation, member: ImportedMember, mode: BuildMode, builds: readonly MemberBuild[], choices: readonly SlotChoice[] = NO_CHOICES): PlayerTeam {
  const byId = new Map(builds.map((b) => [b.id, b]));
  const parts = rotation.pairIds.map((pairId, i) => {
    const choice = choices[i] ?? NO_CHOICES[0]!;
    const owned = member.pairs.find((p) => p.pairId === pairId) ?? null;
    const roster = choice.level === null ? owned : (atLevel(owned, pairId, choice.level) as ImportedPair);
    let build = choice.buildId === "" ? null : choice.buildId ? byId.get(choice.buildId) ?? null
      : mode === "same" ? sharedBuild(rotation, i) : playedBuild(rotation, i, member, builds);
    // A level tried out here beats the one written in the build.
    if (build && choice.level !== null) build = { ...build, moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null };
    const progress = roster ? resolveBuild(rotation.labels[i]!, roster, build).settings : null;
    return {
      slot: { pairId, label: rotation.labels[i]!, roster, build, owner: member.displayName },
      investment: progress ? `${progress.moveLevel + progress.superawakening}${progress.isEx ? "EX" : ""}${progress.exRoleUnlocked ? "R" : ""}` : roster ? buildLabel(roster) : "–",
      level: progress ? progress.moveLevel + progress.superawakening : 0,
      buildName: build ? (build.id === "rotation" ? build.name : build.memberSlug === member.id ? build.name : build.memberSlug === null ? `Gym: ${build.name}` : `${build.memberSlug}: ${build.name}`) : "No build",
    };
  });
  return { slots: parts.map((p) => p.slot), investment: parts.map((p) => p.investment), levels: parts.map((p) => p.level), buildNames: parts.map((p) => p.buildName) };
}

/** The gear a member has on for a team: their own choice for it, else their default set, else the gym's. `leaderType` = what the rotation attacks. */
export function playerGear(member: Pick<ImportedMember, "id">, team: TeamTemplate | null, { slots }: PlayerTeam, leaderType: string | null, access: BuildAccess, catalog: PairCatalog): TeamGearInput {
  const attackTypeId = gearTypeId(leaderType);
  return { attackTypeId, choice: teamGearChoice({
    team: team ?? { id: "", slots: slots.map(({ pairId }) => ({ pairId })) }, sets: access.gearSets ?? [], choices: access.teamGear ?? [], memberSlug: member.id,
    manualNumbers: slots.some((s) => s.build && hasGear(s.build.gear)), leaderTypeId: attackTypeId, pairTypeId: (id) => gearTypeId(catalog.byId.get(id)?.type) }) };
}

export interface PlayerRun extends RotationRun { notes: string[] }

/** The rotation's battle with the enemy state after setup it started from. */
export function rotationBattle(kit: BattleKit, rotation: Rotation, battle: Omit<SimulationBattle, "setup">, stored: EnemySetupState | null): { battle: SimulationBattle; inferred: boolean } {
  if (stored) return { battle: { ...battle, setup: stored }, inferred: false };
  const team: PreparedTeam = { kit, builds: rotation.session.builds as unknown as GearedBuild[], labels: rotation.labels, assumptions: [], gridProblems: [] };
  const plain = startPreparedSimulation(team, { ...battle, setup: {} }).session;
  return { battle: { ...battle, setup: inferEnemySetup(rotation.session, plain) }, inferred: true };
}

/** The recorded rotation played again with its own builds: the row the others are compared with. */
export function recordedRun(kit: BattleKit, rotation: Rotation) {
  const replay = replayRotation(kit.engine, rewindSession(rotation.session), rotation.steps);
  return { replay, run: { ...summarizeRun(replay, rotation.steps, damageDealt(replay.session)), notes: [] } satisfies PlayerRun };
}

export async function runPlayer(input: {
  kit: BattleKit; rotation: Rotation; battle: SimulationBattle; team: PlayerTeam;
  /** "same" takes the rotation's gear instead. */
  gear: TeamGearInput | "same";
  baseline: ReturnType<typeof replayRotation>;
}): Promise<PlayerRun> {
  const { kit, rotation, gear } = input;
  const notes: string[] = [];
  const { slots } = input.team;
  for (const slot of slots) if (!slot.build) notes.push(`${slot.label}: no build, so no grid or lucky skill.`);
  const team = await prepareTeam(slots, gear === "same" ? undefined : gear, kit);
  if (gear === "same") team.builds.forEach((b, i) => {
    const own = rotation.session.builds[i]!;
    delete b.resolvedGear;
    if (own.resolvedGear) b.resolvedGear = own.resolvedGear;
    b.gear = { ...NO_GEAR, ...own.gear };
  });
  notes.push(...team.gridProblems);
  const { session } = startPreparedSimulation(team, input.battle);
  const replay = replayRotation(kit.engine, session, rotation.steps, { delaySync: true });
  return { ...summarizeRun(replay, rotation.steps, damageDealt(replay.session), input.baseline), notes };
}
