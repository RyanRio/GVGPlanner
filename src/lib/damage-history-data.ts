// Earlier challenges' damage logs, the fallback for teams with no qualifying run in the current challenge
// (gym types are known ~2 weeks before the new challenge's enemy stats). Read-only: the same row policies as
// the current challenge (gym members read their gym's challenges, round stats, plans, reports and evidence).
import { supabase } from "./supabase";
import { guestSnapshot } from "./guest";
import { fetchBattleWorkspace, fetchRunScores } from "./battle-plan-data";
import { summarizeChallenge } from "./damage-log";
import type { EarlierDamage } from "./team-planning";
import type { GymChallenge } from "../types";

type ChallengeRow = {
  id: string;
  name: string;
  created_at: string;
  gym_challenge_round_stats: { round_number: number; points: number; middle_hp: number; side_hp: number }[];
};

/**
 * Damage logs of up to `limit` challenges created before `current`, most recent first, each computed with its own
 * challenge's HP and points. Challenges without reports are skipped. Guests (current challenge only) get none.
 */
export async function fetchEarlierDamage(current: Pick<GymChallenge, "id" | "createdAt">, limit = 3): Promise<EarlierDamage[]> {
  if (!supabase || guestSnapshot()) return [];
  const { data, error } = await supabase
    .from("gym_challenges")
    .select("id,name,created_at,gym_challenge_round_stats(round_number,points,middle_hp,side_hp)")
    .neq("id", current.id)
    .lt("created_at", current.createdAt)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  const out: EarlierDamage[] = [];
  for (const row of (data ?? []) as ChallengeRow[]) {
    const roundStats = row.gym_challenge_round_stats.map((r) => ({
      roundNumber: r.round_number, points: Number(r.points), middleHp: Number(r.middle_hp), sideHp: Number(r.side_hp),
    }));
    if (!roundStats.length) continue;
    const [{ plan, reports }, scores] = await Promise.all([fetchBattleWorkspace({ id: row.id, datamine: null }), fetchRunScores(row.id)]);
    if (!reports.length) continue;
    out.push({ challengeId: row.id, name: row.name, cells: summarizeChallenge({ roundStats }, plan, reports, scores) });
  }
  return out;
}
