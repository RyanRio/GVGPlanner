// gym_report_reviews: reports an admin looked at and found their rotation to be fine, with the revision that was seen.
import type { BattleReport } from "./battle-plan";
import { guestSnapshot } from "./guest";
import type { ReviewedReports } from "./reported-rotations";
import { supabase } from "./supabase";

/** null for the shared guest login, and where the database doesn't have them yet. */
export async function fetchReportReviews(challengeId: string): Promise<ReviewedReports> {
  if (guestSnapshot()) return null;
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("gym_report_reviews").select("report_id, revision").eq("challenge_id", challengeId);
  if (error?.code === "PGRST205") return null;
  if (error) throw error;
  return new Map((data as { report_id: string; revision: number }[]).map((r) => [r.report_id, r.revision]));
}

export async function reviewReport(challengeId: string, { id, revision }: Pick<BattleReport, "id" | "revision">) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_report_reviews").upsert({ report_id: id, challenge_id: challengeId, revision });
  if (error) throw error;
}
