// gym_clear_records: other gyms' clears. Guests don't read them.
import type { ClearRecord, RecordInput } from "./clear-records";
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
type Row = {
  id: string; challenge_id: string; leader_slot: number; circuit: number; gym_name: string; cleared: boolean | null; runs: ClearRecord["runs"];
  gear_move: number | null; gear_sync: number | null; gear_seen: boolean; video: string; note: string; created_by: string | null;
};
const PAGE = 1000;
const percent = (n: number | null) => (n === null ? null : Number(n));

/** null: this database has no records table yet. Without a challenge, every Gym Battle's. */
export async function fetchClearRecords(challengeId?: string): Promise<ClearRecord[] | null> {
  if (guestSnapshot()) return [];
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = need().from("gym_clear_records").select("id, challenge_id, leader_slot, circuit, gym_name, cleared, runs, gear_move, gear_sync, gear_seen, video, note, created_by");
    if (challengeId) query = query.eq("challenge_id", challengeId);
    const { data, error } = await query.order("id").range(from, from + PAGE - 1);
    if (error?.code === "PGRST205") return null;
    if (error) throw new Error(error.message);
    rows.push(...(data as Row[]));
    if (data.length < PAGE) break;
  }
  return rows.map((r) => ({
    id: r.id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit, gym: r.gym_name, cleared: r.cleared, runs: r.runs,
    gear: { move: percent(r.gear_move), sync: percent(r.gear_sync), seen: r.gear_seen }, video: r.video, note: r.note, createdBy: r.created_by,
  }));
}

const toRow = (r: RecordInput) => ({
  challenge_id: r.challengeId, leader_slot: r.leaderSlot, circuit: r.circuit, gym_name: r.gym.trim(), cleared: r.cleared, runs: r.runs,
  gear_move: r.gear.move, gear_sync: r.gear.sync, gear_seen: r.gear.seen, video: r.video, note: r.note,
});

/** Adds a record, or changes the one with this id. */
export async function saveClearRecord(record: RecordInput, id: string | null) {
  const table = need().from("gym_clear_records");
  const { error } = await (id ? table.update(toRow(record)).eq("id", id) : table.insert(toRow(record))).select("id").single();
  if (error) throw new Error(error.code === "23505" ? `${record.gym.trim()} already has a record for this battle. Edit that one instead.` : error.message);
}

/** Adds records, replacing the same gym's record of the same battle. */
export async function importClearRecords(records: readonly RecordInput[]) {
  const { error } = await need().from("gym_clear_records").upsert(records.map(toRow), { onConflict: "challenge_id,leader_slot,circuit,gym_name" });
  if (error) throw new Error(error.message);
}

export async function deleteClearRecord(id: string) {
  const { data, error } = await need().from("gym_clear_records").delete().eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error("Only an admin or whoever added the record can delete it.");
}
