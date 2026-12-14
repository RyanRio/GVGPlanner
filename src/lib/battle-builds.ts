// Saved sync pair builds (gym_member_builds) and how a damage check resolves each build input.
// Pure functions (no Supabase) so they can be unit tested.
//
// A build belongs to a roster member, or to nobody (a gym "standard build" preset, admin-managed). Move level,
// EX, EX role and superawakening may be left empty: they then follow the member's imported roster, so a build
// copied from a gym-mate keeps its grid/lucky skill/gear but uses your own progress. Every value the
// damage check takes from somewhere other than a saved build is listed as an assumption.
import type { BuildSettings, Gear, MoveLevel, Superawakening } from "./battle-engine-bridge";
import { hasExRole, moveLevel } from "./team-planning";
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

export const NO_GEAR: Gear = { attack: 0, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 };

export function newBuild(pairId: string, memberSlug: string | null, name = "My build"): MemberBuild {
  return {
    id: crypto.randomUUID(), memberSlug, pairId, name, isDefault: false,
    moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null,
    potential: 0, level: 200, luckySkillId: null, gridCellIds: [], gridLink: "", gear: { ...NO_GEAR }, notes: "", copiedFromId: null,
  };
}

/**
 * Copy a build (a gym-mate's or a standard build) for `memberSlug`. The grid, lucky skill, gear, potential and
 * level carry over; move level / EX / EX role / superawakening follow the new owner's roster unless `keepProgress`.
 */
export function copyBuild(source: MemberBuild, memberSlug: string | null, sourceOwner: string, keepProgress = false): MemberBuild {
  return {
    ...source, id: crypto.randomUUID(), memberSlug, isDefault: false, copiedFromId: source.id,
    name: `${source.name} (from ${sourceOwner})`.slice(0, 60),
    gridCellIds: [...source.gridCellIds], gear: { ...source.gear },
    ...(keepProgress ? {} : { moveLevel: null, isEx: null, exRoleUnlocked: null, superawakening: null }),
  };
}

/** SyncPairsTracker levels 1–10: 1–5 are move levels, 6–10 are move level 5 with superawakening 1–5 (as in PoMaTools). */
export function rosterProgress(pair: Pick<ImportedPair, "rawValue" | "syncLevel" | "isEx">) {
  const level = moveLevel(pair);
  return {
    trackerLevel: level,
    moveLevel: Math.max(1, Math.min(5, level)) as MoveLevel,
    superawakening: Math.max(0, Math.min(5, level - 5)) as Superawakening,
    isEx: pair.isEx,
    exRoleUnlocked: pair.isEx && hasExRole(pair as ImportedPair),
  };
}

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
 * and level/potential are 200/0, each stated as an assumption.
 */
export function resolveBuild(label: string, roster: Pick<ImportedPair, "rawValue" | "syncLevel" | "isEx"> | null, build: MemberBuild | null): ResolvedBuild {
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
    assumptions.push(`${label}: ${fromRoster.map((f) => ({ moveLevel: "move level", isEx: "EX", exRoleUnlocked: "EX role", superawakening: "superawakening" })[f]).join(", ")} from the imported roster (tracker level ${progress.trackerLevel}${progress.trackerLevel > 5 ? ` = move level 5 + superawakening ${progress.superawakening}` : ""}${sources.superawakening === "roster" ? "; tracker levels 6–10 are read as move level 5 + superawakening 1–5, unconfirmed" : ""}).`);
  if (!build) {
    assumptions.push(`${label}: no saved build — level 200, potential 0, no grid, no lucky skill, no gear.`);
  } else {
    if (!build.gridCellIds.length) assumptions.push(`${label}: build "${build.name}" has no grid cells selected.`);
    if (!build.luckySkillId) assumptions.push(`${label}: build "${build.name}" has no lucky skill.`);
  }
  return {
    settings: {
      moveLevel: ml, isEx, exRoleUnlocked: isEx && exRole, superawakening: sa,
      potential: build?.potential ?? 0, level: build?.level ?? 200, luckySkillId: build?.luckySkillId ?? null,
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
const newest = (list: MemberBuild[]) => [...list].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))[0];

/** Members (by slug) with at least one saved build for the pair, for "who has a build" hints. */
export function buildOwners(builds: readonly MemberBuild[], pairId: string): string[] {
  return [...new Set(builds.filter((b) => b.pairId === pairId && b.memberSlug).map((b) => b.memberSlug!))];
}

/** Compact summary, e.g. "5/5 EX R · SA 2 · 14 grid cells · lucky". Empty progress fields read "roster". */
export function buildSummary(b: MemberBuild): string {
  const progress = b.moveLevel === null && b.isEx === null && b.superawakening === null ? "roster progress"
    : [b.moveLevel ? `${b.moveLevel}/5` : "roster level", b.isEx ? `EX${b.exRoleUnlocked ? " R" : ""}` : b.isEx === false ? "no EX" : "", b.superawakening ? `SA ${b.superawakening}` : ""].filter(Boolean).join(" ");
  return [progress, b.gridCellIds.length ? `${b.gridCellIds.length} grid cells` : "no grid", b.luckySkillId ? "lucky skill" : "",
    b.potential ? `potential ${b.potential}` : "", b.gear.attack || b.gear.specialAttack || b.gear.moveDamagePercent || b.gear.syncDamagePercent ? "gear" : ""]
    .filter(Boolean).join(" · ");
}

/** Validation the database also enforces, so the form can explain it before saving. */
export function buildProblems(b: MemberBuild): string[] {
  const out: string[] = [];
  if (!b.name.trim() || b.name.length > 60) out.push("Name is required (up to 60 characters).");
  if (b.exRoleUnlocked && b.isEx === false) out.push("An EX role needs EX.");
  if (!Number.isInteger(b.potential) || b.potential < 0 || b.potential > 20) out.push("Potential is 0–20.");
  if (!Number.isInteger(b.level) || b.level < 1 || b.level > 200) out.push("Level is 1–200.");
  for (const [k, v] of Object.entries(b.gear)) if (!Number.isFinite(v) || v < 0 || v > (k.endsWith("Percent") ? 100 : 999)) out.push(`Gear ${k} is out of range.`);
  return out;
}
