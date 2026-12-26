// gym_battle_simulations and gym_team_calculated_estimates. Guests read the newest version of each rotation, and no estimates.
import { guestSnapshot } from "./guest";
import { requireGuestName } from "./guest-name";
import { supabase } from "./supabase";
import { readRecipe, type RotationRecipe } from "./rotation-replay";
import type { EnemyDealt, EstimateKey } from "./simulation-estimates";

export interface SavedSimulation {
  id: string;
  /** null, like the leader: the gym's for every Gym Battle (`recipe.shared` says which leaders it is for). */
  challengeId: string | null;
  leaderSlot: number | null;
  circuit: number;
  teamId: string | null;
  memberId: string | null;
  pairIds: string[];
  tickets: 1 | 2 | 3;
  name: string;
  perEnemy: EnemyDealt[];
  totalMax: number;
  battlePlannerCommit: string | null;
  dataVersion: string;
  /** The name a guest typed who made the rotation; null = a gym member's. */
  guestName: string | null;
  createdBy: string;
  createdAt: string;
  /** What is needed to play it with other builds; null for older ones, which need their whole battle (fetchSimulation). */
  recipe: RotationRecipe | null;
}
export interface CalculatedEstimate extends EstimateKey { center: number; side: number; simulationId: string | null; updatedAt: string }

type SimRow = { id: string; challenge_id: string | null; leader_slot: number | null; circuit: number; team_template_id: string | null; member_id: string | null;
  pair_ids: string[]; tickets: 1 | 2 | 3; name: string; per_enemy: EnemyDealt[]; total_max: number; battleplanner_commit: string | null;
  data_version: string; created_by: string; created_at: string; guest_name?: string | null; gvgplanner: unknown };
type EstRow = { team_template_id: string; challenge_id: string; leader_slot: number; circuit: number; tickets: 1 | 2 | 3; center: number; side: number;
  simulation_id: string | null; updated_at: string };

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };

const SIM_COLUMNS = "id, challenge_id, leader_slot, circuit, team_template_id, member_id, pair_ids, tickets, name, per_enemy, total_max, battleplanner_commit, data_version, created_by, created_at, gvgplanner:reference->gvgplanner";
/** Before migration 20261226160000 there is no guest_name, and nothing by guests. */
const withGuestName = async <T extends { error: { code?: string } | null }>(query: (columns: string) => PromiseLike<T>): Promise<T> => {
  const result = await query(`${SIM_COLUMNS}, guest_name`);
  return result.error?.code === "42703" ? query(SIM_COLUMNS) : result;
};
const mapSim = (r: SimRow): SavedSimulation => ({ id: r.id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit, teamId: r.team_template_id,
  memberId: r.member_id, pairIds: r.pair_ids, tickets: r.tickets, name: r.name, perEnemy: r.per_enemy, totalMax: Number(r.total_max),
  battlePlannerCommit: r.battleplanner_commit, dataVersion: r.data_version, guestName: r.guest_name ?? null, createdBy: r.created_by, createdAt: r.created_at, recipe: readRecipe(r.gvgplanner) });

async function guestRotations(challengeId: string | null): Promise<SimRow[]> {
  const { data, error } = await need().rpc("read_guest_rotations", { p_challenge_id: challengeId });
  // The database doesn't have the function yet.
  if (error?.code === "PGRST202") return [];
  if (error) throw error;
  return data as SimRow[];
}

/** The Gym Battle's saved rotations and those for every Gym Battle, newest first; all leaders unless one is given. */
export async function fetchSimulations(challengeId: string, leaderSlot?: number): Promise<SavedSimulation[]> {
  if (guestSnapshot()) return (await guestRotations(challengeId)).filter((r) => leaderSlot === undefined || r.leader_slot === null || r.leader_slot === leaderSlot).map(mapSim);
  const own = leaderSlot === undefined ? `challenge_id.eq.${challengeId}` : `and(challenge_id.eq.${challengeId},leader_slot.eq.${leaderSlot})`;
  const { data, error } = await withGuestName((columns) => need().from("gym_battle_simulations").select(columns).or(`${own},challenge_id.is.null`).order("created_at", { ascending: false }));
  if (error) throw error;
  return (data as unknown as SimRow[]).map(mapSim);
}

/** One saved rotation with its battle, for opening it from the list or a shared link; null when it was deleted. Guests get its steps without the battle. */
export async function fetchSimulation(id: string, challengeId: string | null): Promise<(SavedSimulation & { reference: unknown }) | null> {
  if (guestSnapshot()) {
    const row = (await guestRotations(challengeId)).find((r) => r.id === id);
    return row ? { ...mapSim(row), reference: { gvgplanner: row.gvgplanner } } : null;
  }
  const { data, error } = await withGuestName((columns) => need().from("gym_battle_simulations").select(`${columns}, reference`).eq("id", id).maybeSingle());
  if (error) throw error;
  return data ? { ...mapSim(data as unknown as SimRow), reference: (data as unknown as { reference: unknown }).reference } : null;
}

export async function saveSimulation(input: Omit<SavedSimulation, "id" | "guestName" | "createdBy" | "createdAt" | "recipe"> & { reference: unknown }): Promise<string> {
  if (guestSnapshot()) {
    const { data, error } = await need().rpc("save_guest_rotation", { p_guest_name: await requireGuestName(), p_rotation: {
      challenge_id: input.challengeId, leader_slot: input.leaderSlot, circuit: input.circuit, team_template_id: input.teamId, pair_ids: input.pairIds, tickets: input.tickets,
      name: input.name, per_enemy: input.perEnemy, total_max: Math.round(input.totalMax), battleplanner_commit: input.battlePlannerCommit,
      recipe: (input.reference as { gvgplanner?: unknown }).gvgplanner ?? null } });
    if (error) throw error;
    return data as string;
  }
  const { data, error } = await need().from("gym_battle_simulations").insert({
    challenge_id: input.challengeId, leader_slot: input.leaderSlot, circuit: input.circuit, team_template_id: input.teamId, member_id: input.memberId,
    pair_ids: input.pairIds, tickets: input.tickets, name: input.name, reference: input.reference, per_enemy: input.perEnemy,
    total_max: Math.round(input.totalMax), battleplanner_commit: input.battlePlannerCommit, data_version: input.dataVersion,
  }).select("id").single();
  if (error) throw error;
  return (data as { id: string }).id;
}

/** For guests, the rotation with all its versions. */
export async function deleteSimulation(id: string) {
  if (guestSnapshot()) {
    const { error } = await need().rpc("delete_guest_rotation", { p_guest_name: await requireGuestName(), p_id: id });
    if (error) throw error;
    return;
  }
  const { error } = await need().from("gym_battle_simulations").delete().eq("id", id);
  if (error) throw error;
}

export async function fetchCalculatedEstimates(challengeId: string): Promise<CalculatedEstimate[]> {
  if (guestSnapshot()) return [];
  const { data, error } = await need().from("gym_team_calculated_estimates").select("*").eq("challenge_id", challengeId);
  if (error) throw error;
  return (data as EstRow[]).map((r) => ({ teamId: r.team_template_id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit,
    tickets: r.tickets, center: Number(r.center), side: Number(r.side), simulationId: r.simulation_id, updatedAt: r.updated_at }));
}

/** Admin only (RLS). Call after showing estimateChange() and getting confirmation. */
export async function saveCalculatedEstimate(key: EstimateKey, value: { center: number; side: number }, simulationId: string | null) {
  const { error } = await need().from("gym_team_calculated_estimates").upsert({
    team_template_id: key.teamId, challenge_id: key.challengeId, leader_slot: key.leaderSlot, circuit: key.circuit, tickets: key.tickets,
    center: value.center, side: value.side, simulation_id: simulationId,
  });
  if (error) throw error;
}
