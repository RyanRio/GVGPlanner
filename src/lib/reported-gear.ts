// The real gear of members who reported an attack with a rotation that was saved with its own gear. It counts for every attack of that type
// until they record a gear set themselves; without either, everyone counts with the gym's default (gearChoiceFor in shared/gear-sets.mjs). Pure.
import { gearTypeId, type GearSet } from "../../shared/gear-sets.mjs";
import { samePairs } from "../../shared/report-rotations.mjs";
import type { GymChallenge } from "../types";
import type { BattleReport } from "./battle-plan";
import type { BuildAccess } from "./member-builds-data";
import type { SavedSimulation } from "./simulations-data";

type Report = Pick<BattleReport, "memberId" | "leaderSlot" | "status" | "uncertain" | "rotationSimulationId" | "team" | "day">;
export function reportedGear(reports: readonly Report[], rotations: readonly Pick<SavedSimulation, "id" | "recipe">[], challenge: Pick<GymChallenge, "leaders">): GearSet[] {
  const byId = new Map(rotations.map((r) => [r.id, r])), runs = reports.filter((r) => r.rotationSimulationId && r.status === "completed" && !r.uncertain), sets = new Map<string, GearSet>();
  // Later ones replace earlier ones.
  for (const run of [...runs].sort((a, b) => a.day - b.day)) {
    const id = run.rotationSimulationId!, recipe = byId.get(id)?.recipe;
    if (!recipe) continue;
    const attacks = [recipe, ...(recipe.next ?? [])], played = attacks.find((a) => samePairs(a.builds.map((b) => b.pairId), run.team)) ?? recipe;
    // Several members with the same rotation: nobody knows whose gear it has.
    if (!played.gear || runs.some((r) => r.rotationSimulationId === id && r.memberId !== run.memberId)) continue;
    const typeId = gearTypeId(recipe.shared?.attackType || challenge.leaders.find((l) => l.slotNumber === run.leaderSlot)?.weaknessType);
    if (typeId) sets.set(`${run.memberId}:${typeId}`, { id: `reported:${run.memberId}:${typeId}`, memberSlug: run.memberId, name: played.gear.name, isDefault: false, notes: "", slots: played.gear.slots, reportedTypeId: typeId });
  }
  return [...sets.values()];
}
/** The same object when no report says anything about gear. */
export function withReportedGear<A extends Pick<BuildAccess, "gearSets">>(access: A, ...from: Parameters<typeof reportedGear>): A {
  const sets = reportedGear(...from);
  return sets.length ? { ...access, gearSets: [...(access.gearSets ?? []), ...sets] } : access;
}
