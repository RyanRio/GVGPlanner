import { supabase } from "./supabase";
import { mapBattleWorkspace } from "./battle-plan-mapping";
import type { BattlePlan, BattleReport } from "./battle-plan";

export async function fetchBattleWorkspace(
  challengeId: string,
): Promise<{ plan: BattlePlan; reports: BattleReport[] }> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("read_battle_workspace", {
    p_challenge_id: challengeId,
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Challenge is unavailable.");
  return mapBattleWorkspace(data);
}
export async function saveBattlePlan(challengeId: string, plan: BattlePlan) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("save_battle_plan", {
    p_challenge_id: challengeId,
    p_expected_version: plan.version,
    p_plan: plan,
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
  if (error) throw new Error(error.message);
}
