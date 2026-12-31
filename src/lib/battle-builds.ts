// Saved sync pair builds (gym_member_builds) and how a damage check resolves each build input.
// Pure functions (no Supabase) so they can be unit tested.
//
// A build belongs to a roster member, or to nobody (a gym "standard build" preset, admin-managed). Move level,
// EX, EX role and superawakening may be left empty: they then follow the member's imported roster, so a build
// copied from a gym-mate keeps its grid/lucky skill/gear but uses your own progress. Every value the
// damage check takes from somewhere other than a saved build is listed as an assumption.
import type { BuildSettings, Gear, MoveLevel, Superawakening } from "./battle-engine-bridge";
import { applyPomaSnapshot, buildProblems, buildSummary, copyBuild as sharedCopyBuild, effectivePotential, gearText, hasGear, newBuild as sharedNewBuild, NO_GEAR as SHARED_NO_GEAR, rosterProgress } from "../../shared/member-builds.mjs";
import type { ImportedPair } from "../types";

export interface MemberBuild {
  id: string;
  /** Roster member slug; null = gym standard build. */
  memberSlug: string | null;
  pairId: string;
  name: string;
  isDefault: boolean;
  moveLevel: MoveLevel | null;
  isEx: boolean | null;
  exRoleUnlocked: boolean | null;
  superawakening: Superawakening | null;
  potential: number;
  level: number;
  luckySkillId: number | null;
  gridCellIds: number[];
  gridLink: string;
  gear: Gear;
  notes: string;
  copiedFromId: string | null;
  updatedAt?: string;
}

export const NO_GEAR: Gear = { ...SHARED_NO_GEAR };

// newBuild / copyBuild / rosterProgress / buildSummary / buildProblems live in shared/member-builds.mjs (also used by
// the Discord bot's /gvg build).
export const newBuild = sharedNewBuild as (pairId: string, memberSlug: string | null, name?: string) => MemberBuild;
/**
 * Copy a build (a gym-mate's or a standard build) for `memberSlug`. The grid, lucky skill, gear, potential and
 * level carry over; move level / EX / EX role / superawakening follow the new owner's roster unless `keepProgress`.
 */
export const copyBuild = sharedCopyBuild as (source: MemberBuild, memberSlug: string | null, sourceOwner: string, keepProgress?: boolean) => MemberBuild;
export { applyPomaSnapshot, buildProblems, buildSummary, effectivePotential, gearText, hasGear, rosterProgress };

type Field = "moveLevel" | "isEx" | "exRoleUnlocked" | "superawakening";
export type SettingSource = "build" | "roster";
export interface ResolvedBuild {
  settings: BuildSettings;
  sources: Record<Field, SettingSource>;
  assumptions: string[];
}

/**
 * The inputs for one pair: a saved build's explicit values, else the member's roster, else an error (a pair the
 * member doesn't own needs a build that states its move level). Without a build, grid/lucky skill/gear are empty
 * and level/potential are 200/0 (20 when EX), each stated as an assumption.
 */
export function resolveBuild(label: string, roster: Pick<ImportedPair, "rawValue" | "syncLevel" | "isEx"> | null, build: MemberBuild | null,
  { gearSet = false }: { gearSet?: boolean } = {}): ResolvedBuild {
  const progress = roster ? rosterProgress(roster) : null;
  const assumptions: string[] = [];
  const pick = <K extends Field>(field: K, fromRoster: BuildSettings[K] | undefined, what: string): [BuildSettings[K], SettingSource] => {
    const saved = build?.[field] as BuildSettings[K] | null | undefined;
    if (saved !== null && saved !== undefined) return [saved, "build"];
    if (fromRoster === undefined) throw new Error(`${label}: not on the roster, so the build must set its ${what}.`);
    return [fromRoster, "roster"];
  };
  const [ml, mlSource] = pick("moveLevel", progress?.moveLevel, "move level");
  const [isEx, exSource] = pick("isEx", progress?.isEx, "EX");
  const [exRole, exRoleSource] = pick("exRoleUnlocked", progress ? progress.exRoleUnlocked : isEx ? undefined : false, "EX role");
  const [sa, saSource] = pick("superawakening", progress?.superawakening, "superawakening");
  const sources = { moveLevel: mlSource, isEx: exSource, exRoleUnlocked: exRoleSource, superawakening: saSource };
  const fromRoster = (Object.keys(sources) as Field[]).filter((f) => sources[f] === "roster");
  if (fromRoster.length && progress)
    assumptions.push(`${label}: ${fromRoster.map((f) => ({ moveLevel: "move level", isEx: "EX", exRoleUnlocked: "EX role", superawakening: "superawakening" })[f]).join(", ")} from the imported roster (tracker level ${progress.trackerLevel}${progress.trackerLevel > 5 ? ` = move level 5 + superawakening ${progress.superawakening}` : ""}).`);
  if (!build) {
    assumptions.push(`${label}: no saved build — level 200, potential ${effectivePotential(0, isEx)}, no grid, no lucky skill${gearSet ? "" : ", no gear"}.`);
  } else {
    // A gear set replaces the build's manual gear numbers (the caller states the set).
    if (!gearSet) assumptions.push(hasGear(build.gear)
      ? `${label}: gear from build "${build.name}" manual numbers (${gearText(build.gear)}), no gear set.`
      : `${label}: no gear (build "${build.name}" has no manual gear numbers and no gear set applies).`);
    if (!build.gridCellIds.length) assumptions.push(`${label}: build "${build.name}" has no grid cells selected.`);
    if (!build.luckySkillId) assumptions.push(`${label}: build "${build.name}" has no lucky skill.`);
  }
  return {
    settings: {
      moveLevel: ml, isEx, exRoleUnlocked: isEx && exRole, superawakening: sa,
      potential: effectivePotential(build?.potential ?? 0, isEx), level: build?.level ?? 200, luckySkillId: build?.luckySkillId ?? null,
      gridCellIds: build?.gridCellIds ?? [], gear: build?.gear ?? { ...NO_GEAR },
    },
    sources,
    assumptions,
  };
}

/** The build a damage check uses by default: the member's default, else their newest, else the gym's default standard build. */
export function defaultBuildFor(builds: readonly MemberBuild[], memberSlug: string | null, pairId: string): MemberBuild | null {
  const forPair = builds.filter((b) => b.pairId === pairId);
  const own = forPair.filter((b) => memberSlug && b.memberSlug === memberSlug);
  const preset = forPair.filter((b) => b.memberSlug === null);
  return own.find((b) => b.isDefault) ?? newest(own) ?? preset.find((b) => b.isDefault) ?? null;
}
/** A build as a rotation is played: always with the rotation's grid and lucky skill, whatever the build has. Where the rotation has none, the build's stay. */
export const withRotationGrid = <B extends MemberBuild | null>(build: B, rotation: { gridCellIds: readonly number[]; luckySkillId?: number | null | undefined } | undefined): B => (build && rotation
  ? { ...build, luckySkillId: rotation.luckySkillId ?? build.luckySkillId, ...(rotation.gridCellIds.length ? { gridCellIds: [...rotation.gridCellIds], gridLink: "" } : {}) } : build);
const newest = (list: MemberBuild[]) => [...list].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0];

/** A new build; the first one its owner (null = the gym) has for the pair starts as their default. */
export function startBuild(builds: readonly MemberBuild[], pairId: string, memberSlug: string | null): MemberBuild {
  return {
    ...newBuild(pairId, memberSlug, memberSlug ? "My build" : "Gym build"),
    isDefault: !builds.some((b) => b.pairId === pairId && b.memberSlug === memberSlug),
  };
}

/**
 * Per slot after the builds were reloaded: the build picked before if it still exists, else the default. "Roster only"
 * ("") stays when it was picked over a default build, and gives way when the pair had none.
 */
export const keepBuildChoices = (choices: readonly string[], pairIds: readonly string[], before: readonly MemberBuild[], builds: readonly MemberBuild[], memberSlug: string | null): string[] =>
  pairIds.map((pairId, i) => {
    const choice = choices[i] ?? "";
    const keep = choice ? builds.some((b) => b.id === choice && b.pairId === pairId) : defaultBuildFor(before, memberSlug, pairId) !== null;
    return keep ? choice : defaultBuildFor(builds, memberSlug, pairId)?.id ?? "";
  });

/** Opens the build window for a pair: its saved builds, a new gym or own build, or one build to edit. */
export interface BuildRequest {
  pairId: string;
  start: "list" | "gym" | "mine" | MemberBuild;
  /** After a save, once the saved builds are reloaded. */
  onSaved?: (build: MemberBuild) => void;
}
export type OpenBuild = (request: BuildRequest) => void;

/** Members (by slug) with at least one saved build for the pair, for "who has a build" hints. */
export function buildOwners(builds: readonly MemberBuild[], pairId: string): string[] {
  return [...new Set(builds.filter((b) => b.pairId === pairId && b.memberSlug).map((b) => b.memberSlug!))];
}
