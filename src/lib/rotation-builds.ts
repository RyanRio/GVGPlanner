// The builds rotations are played with. A rotation keeps its own copy of each pair's grid and lucky skill, and of the team's gear when
// it has other gear than the team's default, so changing a gym or player build never changes a saved rotation's damage. The Builds
// tab lists those copies next to the saved builds, each once; Rotations › Builds changes them (RotationDraft).
import { newBuild, type MemberBuild } from "./battle-builds";
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import { isFreeCell } from "../../shared/sync-grid.mjs";
import { latestVersions } from "./rotation-list";
import type { RotationGear, RotationRecipe } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";

export interface RotationBuild { /** The rotations that use it. */ rotations: string[]; build: MemberBuild }
export type Setup = Pick<MemberBuild, "gridCellIds" | "luckySkillId">;
const NAME_LENGTH = 60;

/** Same grid and lucky skill, whatever the order of the cells. */
export const sameSetup = (a: Setup, b: Setup) => a.luckySkillId === b.luckySkillId && a.gridCellIds.length === b.gridCellIds.length && a.gridCellIds.every((id) => b.gridCellIds.includes(id));

/** A rotation's build for a pair as a new one for its owner (null = the gym). Levels follow whoever runs the pair. */
export const buildFromRotation = (pairId: string, rotation: string, setup: Setup, owner: string | null = null): MemberBuild => ({
  ...newBuild(pairId, owner, rotation.slice(0, NAME_LENGTH)), gridCellIds: [...setup.gridCellIds], luckySkillId: setup.luckySkillId, notes: `From the rotation "${rotation}".`,
});

/** The setup without the cells that are on by themselves: they may be listed or not, and count either way. */
export const withoutFree = <S extends Setup>(setup: S, grid: readonly { cellId: number; energyCost: number; learnsMoveId?: number }[]): S => ({ ...setup, gridCellIds: setup.gridCellIds.filter((id) => !grid.some((c) => c.cellId === id && isFreeCell(c))) });

/** Cells that are in one grid and not in the other. */
export const cellsApart = (a: Setup, b: Setup) => a.gridCellIds.filter((id) => !b.gridCellIds.includes(id)).length + b.gridCellIds.filter((id) => !a.gridCellIds.includes(id)).length;

/** Every pair with a grid of a rotation's own. */
export const pairsInRotations = (saved: readonly SavedSimulation[]) => new Set(latestVersions(saved).flatMap(({ recipe }) => (recipe ? [recipe, ...(recipe.next ?? [])] : []).flatMap((r) => r.builds.filter((b) => b.gridCellIds.length).map((b) => b.pairId))));

/**
 * Every build rotations use for a pair, each once, in their newest versions. Rotations that use the player's own grid are left out.
 * With the pair's `grid`, builds that only differ in listing free cells count as one.
 */
export function rotationBuildsFor(pairId: string, saved: readonly SavedSimulation[], grid: Parameters<typeof withoutFree>[1] = []): RotationBuild[] {
  const out: RotationBuild[] = [];
  for (const { name, guestName, recipe } of latestVersions(saved).sort((a, b) => a.name.localeCompare(b.name))) {
    const rotation = nameWithGuest({ name: name || "Untitled", guestName });
    // The attacks of a chain can have the pair with different builds.
    for (const setup of [recipe, ...(recipe?.next ?? [])].flatMap((r) => r?.builds.filter((b) => b.pairId === pairId) ?? [])) {
      if (!setup.gridCellIds.length) continue;
      const same = out.find((b) => sameSetup(withoutFree(b.build, grid), withoutFree(setup, grid)));
      if (!same) out.push({ rotations: [rotation], build: buildFromRotation(pairId, rotation, setup) });
      else if (!same.rotations.includes(rotation)) same.rotations.push(rotation);
    }
  }
  return out;
}

/** Changes to one attack's builds and gear that aren't saved yet. */
export interface RotationDraft {
  /** By pair id. */
  builds: Record<string, Setup>;
  /** null = back to the team's default; left out: as it is. */
  gear?: RotationGear | null;
}
export const NO_DRAFT: RotationDraft = { builds: {} };
export const isChanged = (d: RotationDraft) => d.gear !== undefined || Object.keys(d.builds).length > 0;

/** The rotation with the draft in one of its attacks. The other attacks and every step stay as they are. */
export function withDraft(recipe: RotationRecipe, attack: number, draft: RotationDraft): RotationRecipe {
  const apply = <R extends Pick<RotationRecipe, "builds" | "gear">>(own: R): R => {
    // The Rotations tab plays every pair at 5/5, and only keeps grids made for that.
    const changed = Object.entries(draft.builds).map(([pairId, { gridCellIds, luckySkillId }]) => ({ pairId, moveLevel: 5, gridCellIds: [...gridCellIds], luckySkillId }));
    const next = { ...own, builds: [...own.builds.map((b) => changed.find((c) => c.pairId === b.pairId) ?? b), ...changed.filter((c) => !own.builds.some((b) => b.pairId === c.pairId))] };
    if (draft.gear) next.gear = draft.gear;
    else if (draft.gear === null) delete next.gear;
    return next;
  };
  return attack === 0 ? apply(recipe) : { ...recipe, next: recipe.next?.map((a, i) => (i === attack - 1 ? apply(a) : a)) };
}
