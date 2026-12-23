import { normalizeEntry, type GymAvailability } from "../../shared/availability.mjs";
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

/** Members' timezones and schedule entries. Guests never see them, so they get none. */
export async function fetchGymAvailability(): Promise<GymAvailability> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (guestSnapshot()) return { profiles: [], entries: [] };
  const [profiles, entries] = await Promise.all([
    supabase.from("gym_member_availability").select("member_slug,timezone,note"),
    supabase.from("gym_member_schedule_entries").select("*").order("created_at"),
  ]);
  const error = profiles.error ?? entries.error;
  if (error) throw new Error(error.message);
  return {
    profiles: (profiles.data ?? []).map((r) => ({ memberId: r.member_slug, timezone: r.timezone, note: r.note })),
    entries: (entries.data ?? []).map(normalizeEntry),
  };
}
