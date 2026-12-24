// The rotations the database starts with, read from their migration, as the site gets them.
import { readFileSync } from "node:fs";
import { readRecipe } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";

const sql = readFileSync(new URL("../../supabase/migrations/20261224070000_shared_rotations.sql", import.meta.url), "utf8");
interface Starter { name: string; pairIds: string[]; tickets: 1 | 2 | 3; recipe: unknown }

export const starterRotations = (): SavedSimulation[] => (JSON.parse(sql.split("$rotations$")[1]!) as Starter[]).map(({ name, pairIds, tickets, recipe }) => ({
  id: name, challengeId: null, leaderSlot: null, circuit: 4, teamId: null, memberId: null, pairIds, tickets, name, perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: "steps only",
  createdBy: "", createdAt: "2026-12-23T00:00:00Z", recipe: readRecipe(recipe),
}));
