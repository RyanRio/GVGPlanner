// gym_battle_simulations and gym_team_calculated_estimates. The shared guest login reads the newest version of each
// rotation without its battle, and no estimates.
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import { readRecipe, type RotationRecipe } from "./rotation-replay";
import { isDamageChallengeRotation } from "../../shared/rotation-versions.mjs";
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
  /** The linked guest who made it (their roster entry's id) and their name; null = a gym member's. */
  guestId: string | null;
  guestName: string | null;
  createdBy: string;
  createdAt: string;
  /** What is needed to play it with other builds; null for older ones, which need their whole battle (fetchSimulation). */
  recipe: RotationRecipe | null;
}
export interface CalculatedEstimate extends EstimateKey { center: number; side: number; simulationId: string | null; updatedAt: string }

type SimRow = { id: string; challenge_id: string | null; leader_slot: number | null; circuit: number; team_template_id: string | null; member_id: string | null;
  pair_ids: string[]; tickets: 1 | 2 | 3; name: string; per_enemy: EnemyDealt[]; total_max: number; battleplanner_commit: string | null;
  data_version: string; created_by: string; created_at: string; guest_id?: string | null; guest_name?: string | null; gvgplanner: unknown };
type EstRow = { team_template_id: string; challenge_id: string; leader_slot: number; circuit: number; tickets: 1 | 2 | 3; center: number; side: number;
  simulation_id: string | null; updated_at: string };

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };

const SIM_COLUMNS = "id, challenge_id, leader_slot, circuit, team_template_id, member_id, pair_ids, tickets, name, per_enemy, total_max, battleplanner_commit, data_version, created_by, created_at, guest_id, guest_name, gvgplanner:reference->gvgplanner";
const mapSim = (r: SimRow): SavedSimulation => ({ id: r.id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit, teamId: r.team_template_id,
  memberId: r.member_id, pairIds: r.pair_ids, tickets: r.tickets, name: r.name, perEnemy: r.per_enemy, totalMax: Number(r.total_max),
  battlePlannerCommit: r.battleplanner_commit, dataVersion: r.data_version, guestId: r.guest_id ?? null, guestName: r.guest_name ?? null, createdBy: r.created_by, createdAt: r.created_at, recipe: readRecipe(r.gvgplanner) });

async function guestRotations(challengeId: string | null): Promise<SimRow[]> {
  const { data, error } = await need().rpc("read_guest_rotations", { p_challenge_id: challengeId });
  if (error) throw error;
  return data as SimRow[];
}

/** The Gym Battle's saved rotations and those for every Gym Battle, newest first; all leaders unless one is given. Without those for the Damage Challenge. */
export const fetchSimulations = async (challengeId: string, leaderSlot?: number): Promise<SavedSimulation[]> => (await simulationsFor(challengeId, leaderSlot)).filter((s) => !isDamageChallengeRotation(s));
async function simulationsFor(challengeId: string, leaderSlot?: number): Promise<SavedSimulation[]> {
  if (guestSnapshot()) return (await guestRotations(challengeId)).filter((r) => leaderSlot === undefined || r.leader_slot === null || r.leader_slot === leaderSlot).map(mapSim);
  const own = leaderSlot === undefined ? `challenge_id.eq.${challengeId}` : `and(challenge_id.eq.${challengeId},leader_slot.eq.${leaderSlot})`;
  return everyPage(() => need().from("gym_battle_simulations").select(SIM_COLUMNS).or(`${own},challenge_id.is.null`));
}

/** The saved rotations of all Gym Battles and of the Damage Challenge, newest first. The shared guest login only gets those of the one given. */
export async function fetchAllSimulations(challengeId: string): Promise<SavedSimulation[]> {
  return guestSnapshot() ? simulationsFor(challengeId) : everyPage(() => need().from("gym_battle_simulations").select(SIM_COLUMNS));
}

/** The API returns at most 1000 rows at a time, and every saved change is a row. */
const PAGE = 1000;
async function everyPage(query: () => { order: (column: string, how: { ascending: boolean }) => any }): Promise<SavedSimulation[]> {
  const rows = new Map<string, SimRow>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data as SimRow[]) rows.set(r.id, r);
    if (data.length < PAGE) return [...rows.values()].map(mapSim);
  }
}

/** One saved rotation with its battle, for opening it from the list or a shared link; null when it was deleted. The shared guest login gets its steps without the battle. */
export async function fetchSimulation(id: string, challengeId: string | null): Promise<(SavedSimulation & { reference: unknown }) | null> {
  if (guestSnapshot()) {
    const row = (await guestRotations(challengeId)).find((r) => r.id === id);
    return row ? { ...mapSim(row), reference: { gvgplanner: row.gvgplanner } } : null;
  }
  const { data, error } = await need().from("gym_battle_simulations").select(`${SIM_COLUMNS}, reference`).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? { ...mapSim(data as SimRow), reference: (data as { reference: unknown }).reference } : null;
}

export async function saveSimulation(input: Omit<SavedSimulation, "id" | "guestId" | "guestName" | "createdBy" | "createdAt" | "recipe"> & { reference: unknown }): Promise<string> {
  const { data, error } = await need().from("gym_battle_simulations").insert({
    challenge_id: input.challengeId, leader_slot: input.leaderSlot, circuit: input.circuit, team_template_id: input.teamId, member_id: input.memberId,
    pair_ids: input.pairIds, tickets: input.tickets, name: input.name, reference: input.reference, per_enemy: input.perEnemy,
    total_max: Math.round(input.totalMax), battleplanner_commit: input.battlePlannerCommit, data_version: input.dataVersion,
  }).select("id").single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function deleteSimulation(id: string) {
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
