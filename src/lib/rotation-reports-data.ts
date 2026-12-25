// gym_rotation_time_reports: what players said in the bot (/rotation › Takes too long). Guests don't see them.
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

export interface RotationTimeReport {
  id: string;
  /** The version it is about; null when that was deleted. */
  simulationId: string | null;
  rotationName: string;
  /** null: about the whole rotation. */
  moveName: string | null;
  /** How long the move takes, or how much too long the whole rotation is. */
  seconds: number | null;
  note: string;
  reportedBy: string;
  createdAt: string;
}
type Row = { id: string; simulation_id: string | null; rotation_name: string; move_name: string | null; seconds: number | null; note: string; reported_by: string; created_at: string };

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };

/** Newest first; none where the database doesn't have them yet. */
export async function fetchRotationReports(): Promise<RotationTimeReport[]> {
  if (guestSnapshot()) return [];
  const { data, error } = await need().from("gym_rotation_time_reports").select("id, simulation_id, rotation_name, move_name, seconds, note, reported_by, created_at").order("created_at", { ascending: false });
  if (error?.code === "PGRST205") return [];
  if (error) throw error;
  return (data as Row[]).map((r) => ({ id: r.id, simulationId: r.simulation_id, rotationName: r.rotation_name, moveName: r.move_name, seconds: r.seconds, note: r.note, reportedBy: r.reported_by, createdAt: r.created_at }));
}

export async function deleteRotationReport(id: string) {
  const { error } = await need().from("gym_rotation_time_reports").delete().eq("id", id);
  if (error) throw error;
}

/** "Meteor Quick Attack: 15 s", "Whole rotation: 10 s too long". */
export function reportText({ moveName, seconds }: Pick<RotationTimeReport, "moveName" | "seconds">): string {
  return moveName ? `${moveName}: ${seconds ? `${seconds} s` : "takes too long"}` : `Whole rotation: ${seconds ? `${seconds} s ` : ""}too long`;
}
