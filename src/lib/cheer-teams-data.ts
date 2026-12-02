import { supabase } from "./supabase";
import type { CheerTeam } from "./cheer-teams";

type Row = {
  id: string;
  member_slug: string;
  name: string;
  slots: { pairId: string; alternates?: string[] }[];
  notes: string;
  updated_at: string;
};

const missingTable = (message: string) =>
  message.includes("gym_member_cheer_teams") ? "Apply the member cheer teams migration (20261202013553_member_cheer_teams)." : message;

function toRow(team: CheerTeam) {
  return {
    id: team.id,
    member_slug: team.memberId,
    name: team.name.trim().slice(0, 80),
    slots: team.slots.filter((s) => s.pairId).map((s) => ({ pairId: s.pairId, alternates: s.alternates })),
    notes: team.notes,
  };
}

export async function fetchCheerTeams(): Promise<CheerTeam[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("gym_member_cheer_teams").select("id, member_slug, name, slots, notes, updated_at").order("name");
  if (error) throw new Error(missingTable(error.message));
  return (data as Row[]).map((r) => ({
    id: r.id,
    memberId: r.member_slug,
    name: r.name,
    slots: (r.slots ?? []).map((s) => ({ pairId: s.pairId, alternates: s.alternates ?? [] })),
    notes: r.notes,
    updatedAt: r.updated_at,
  }));
}

/** Insert or update one or more cheer teams (copies are saved in a single request). */
export async function saveCheerTeams(teams: CheerTeam[]) {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!teams.length) return;
  const { error } = await supabase.from("gym_member_cheer_teams").upsert(teams.map(toRow));
  if (error) throw new Error(missingTable(error.message));
}

export async function deleteCheerTeam(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_member_cheer_teams").delete().eq("id", id);
  if (error) throw new Error(missingTable(error.message));
}
