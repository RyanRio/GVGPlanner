import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import { mapBattleWorkspace } from "./battle-plan-mapping";
import { datamineBattleStart, type BattlePlan, type BattleReport } from "./battle-plan";
import type { GymChallenge } from "../types";

export async function fetchBattleWorkspace(
  challenge: Pick<GymChallenge, "id" | "datamine">,
): Promise<{ plan: BattlePlan; reports: BattleReport[] }> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const datamineStart = datamineBattleStart(challenge);
  const guest = guestSnapshot();
  if (guest) return mapBattleWorkspace(guest.workspace as Parameters<typeof mapBattleWorkspace>[0], datamineStart);
  const { data, error } = await supabase.rpc("read_battle_workspace", {
    p_challenge_id: challenge.id,
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Challenge is unavailable.");
  return mapBattleWorkspace(data, datamineStart);
}
export async function saveBattlePlan(challengeId: string, plan: BattlePlan) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { datamineStart: _datamineStart, ...stored } = plan;
  const { error } = await supabase.rpc("save_battle_plan", {
    p_challenge_id: challengeId,
    p_expected_version: plan.version,
    p_plan: stored,
  });
  if (error) throw new Error(error.message);
}
export async function recordBattleReport(
  challengeId: string,
  report: BattleReport,
) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { id, revision, updatedAt: _updatedAt, ...payload } = report;
  const { error } = await supabase.rpc("record_battle_report", {
    p_challenge_id: challengeId,
    p_report_id: id,
    p_expected_revision: revision,
    p_report: payload,
  });
  if (error) throw new Error(error.code === "23505" ? "Somebody else already recorded this attempt." : error.message);
}

/** Points read from bot screenshot submissions, by report (latest submission wins). */
export async function fetchRunScores(challengeId: string): Promise<Map<string, { score: number; baseScore: number | null }>> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const guest = guestSnapshot();
  const { data, error } = guest ? { data: guest.runScores, error: null } : await supabase
    .from("gym_battle_run_evidence")
    .select("report_id, score, base_score, created_at")
    .eq("challenge_id", challengeId)
    .not("score", "is", null)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const scores = new Map<string, { score: number; baseScore: number | null }>();
  for (const row of (data ?? []) as { report_id: string; score: number; base_score: number | null }[])
    scores.set(row.report_id, { score: Number(row.score), baseScore: row.base_score === null ? null : Number(row.base_score) });
  return scores;
}
