// The builds rotations are played with, as builds a member or the gym can save. They come from known-rotations.ts and from saved
// rotations; nothing is stored here, so the build window can list them before anybody saves one.
import { newBuild, type MemberBuild } from "./battle-builds";
import { KNOWN_ROTATIONS, knownRunName } from "./known-rotations";
import { lineOfKnown, rotationVersions } from "./rotation-list";
import type { SavedSimulation } from "./simulations-data";

export interface RotationBuild { /** The rotations that use it. */ rotations: string[]; build: MemberBuild }
type Setup = Pick<MemberBuild, "gridCellIds" | "luckySkillId">;
const NAME_LENGTH = 60;

/** Same grid and lucky skill, whatever the order of the cells. */
export const sameSetup = (a: Setup, b: Setup) => a.luckySkillId === b.luckySkillId && a.gridCellIds.length === b.gridCellIds.length && a.gridCellIds.every((id) => b.gridCellIds.includes(id));

/** A rotation's build for a pair as a new one for its owner (null = the gym). Levels follow whoever runs the pair. */
export const buildFromRotation = (pairId: string, rotation: string, setup: Setup, owner: string | null = null): MemberBuild => ({
  ...newBuild(pairId, owner, rotation.slice(0, NAME_LENGTH)), gridCellIds: [...setup.gridCellIds], luckySkillId: setup.luckySkillId, notes: `From the rotation "${rotation}".`,
});

/** Every build rotations use for a pair, each once; a known rotation counts as the gym's newest version of it. Rotations that use the player's own grid are left out. */
export function rotationBuildsFor(pairId: string, saved: readonly SavedSimulation[]): RotationBuild[] {
  const lines = rotationVersions(saved);
  const used: { rotation: string; setup: Setup }[] = [];
  const add = (rotation: string, setup: { gridCellIds?: readonly number[]; luckySkillId: number | null } | undefined) => {
    if (setup?.gridCellIds?.length) used.push({ rotation, setup: { gridCellIds: [...setup.gridCellIds], luckySkillId: setup.luckySkillId } });
  };
  for (const known of KNOWN_ROTATIONS) {
    const newest = lines.get(lineOfKnown(known))?.[0];
    lines.delete(lineOfKnown(known));
    add(knownRunName(known), newest?.recipe ? newest.recipe.builds.find((b) => b.pairId === pairId) : known.builds[pairId]);
  }
  for (const [newest] of lines.values()) add(newest!.name || "Untitled", newest!.recipe?.builds.find((b) => b.pairId === pairId));
  const out: RotationBuild[] = [];
  for (const { rotation, setup } of used) {
    const same = out.find((b) => sameSetup(b.build, setup));
    if (same) same.rotations.push(rotation); else out.push({ rotations: [rotation], build: buildFromRotation(pairId, rotation, setup) });
  }
  return out;
}
