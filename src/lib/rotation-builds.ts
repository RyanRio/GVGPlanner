// The builds rotations are played with, as builds a member or the gym can save. They come from saved
// rotations; nothing is stored here, so the build window can list them before anybody saves one.
import { newBuild, type MemberBuild } from "./battle-builds";
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import { latestVersions } from "./rotation-list";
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

/** Every build rotations use for a pair, each once, in their newest versions. Rotations that use the player's own grid are left out. */
export function rotationBuildsFor(pairId: string, saved: readonly SavedSimulation[]): RotationBuild[] {
  const out: RotationBuild[] = [];
  for (const { name, guestName, recipe } of latestVersions(saved).sort((a, b) => a.name.localeCompare(b.name))) {
    const rotation = nameWithGuest({ name: name || "Untitled", guestName });
    // The attacks of a chain can have the pair with different builds.
    for (const setup of [recipe, ...(recipe?.next ?? [])].flatMap((r) => r?.builds.filter((b) => b.pairId === pairId) ?? [])) {
      if (!setup.gridCellIds.length) continue;
      const same = out.find((b) => sameSetup(b.build, setup));
      if (!same) out.push({ rotations: [rotation], build: buildFromRotation(pairId, rotation, setup) });
      else if (!same.rotations.includes(rotation)) same.rotations.push(rotation);
    }
  }
  return out;
}
