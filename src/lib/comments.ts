import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import type { BattleComment } from "./collab";

export { commentCounts, relativeTime, type BattleComment } from "./collab";

type Row = {
  id: string;
  leader_slot: number;
  circuit: number;
  author_profile: string;
  author_name: string;
  body: string;
  created_at: string;
};

export function mapComment(row: Row): BattleComment {
  return {
    id: row.id,
    leaderSlot: row.leader_slot,
    circuit: row.circuit,
    authorProfile: row.author_profile,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at,
  };
}

export async function fetchBattleComments(challengeId: string): Promise<BattleComment[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (guestSnapshot()) return [];
  const { data, error } = await supabase
    .from("gym_battle_comments")
    .select("id,leader_slot,circuit,author_profile,author_name,body,created_at")
    .eq("challenge_id", challengeId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(error.message);
  return (data as Row[]).map(mapComment);
}

export async function addBattleComment(
  challengeId: string,
  leaderSlot: number,
  circuit: number,
  authorName: string,
  body: string,
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("add_battle_comment", {
    p_challenge_id: challengeId,
    p_leader_slot: leaderSlot,
    p_circuit: circuit,
    p_author_name: authorName,
    p_body: body,
  });
  if (error) throw new Error(error.message);
}

export async function deleteBattleComment(commentId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("delete_battle_comment", { p_comment_id: commentId });
  if (error) throw new Error(error.message);
}

