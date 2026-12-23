// gym_member_gear_sets / gym_member_team_gear access (migration 20261214050000). Guests read nothing.
import { normalizeGearSlots, type GearSet, type TeamGearChoice } from "../../shared/gear-sets.mjs";
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

type SetRow = { id: string; name: string; is_default: boolean; slots: unknown; notes: string; updated_at: string; gym_roster_members: { member_slug: string } | null };
type ChoiceRow = { team_id: string; gear_set_id: string | null; gym_roster_members: { member_slug: string } | null };

export interface GearAccess { gearSets: GearSet[]; teamGear: TeamGearChoice[]; gearError: string }
export const NO_GEAR_ACCESS: GearAccess = { gearSets: [], teamGear: [], gearError: "" };

/** Every gear set and team choice in the gym; a missing migration is reported, not thrown (builds still work). */
export async function fetchGearAccess(): Promise<GearAccess> {
  if (!supabase || guestSnapshot()) return NO_GEAR_ACCESS;
  const [sets, choices] = await Promise.all([
    supabase.from("gym_member_gear_sets").select("id, name, is_default, slots, notes, updated_at, gym_roster_members(member_slug)").order("name"),
    supabase.from("gym_member_team_gear").select("team_id, gear_set_id, gym_roster_members(member_slug)"),
  ]);
  const error = sets.error ?? choices.error;
  if (error) return { ...NO_GEAR_ACCESS, gearError: /gym_member_(gear_sets|team_gear)/.test(error.message) ? "Gear sets need the gear migration (npx supabase migration up --local)." : error.message };
  return {
    gearSets: (sets.data as unknown as SetRow[]).filter((r) => r.gym_roster_members).map((r) => ({
      id: r.id, memberSlug: r.gym_roster_members!.member_slug, name: r.name, isDefault: r.is_default, slots: normalizeGearSlots(r.slots), notes: r.notes, updatedAt: r.updated_at,
    })),
    teamGear: (choices.data as unknown as ChoiceRow[]).filter((r) => r.gym_roster_members).map((r) => ({
      memberSlug: r.gym_roster_members!.member_slug, teamId: r.team_id, gearSetId: r.gear_set_id,
    })),
    gearError: "",
  };
}

const memberId = (memberIds: Map<string, string>, slug: string) => {
  const id = memberIds.get(slug);
  if (!id) throw new Error(`Unknown roster member ${slug}.`);
  return id;
};

export async function saveGearSet(set: GearSet, memberIds: Map<string, string>) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_member_gear_sets").upsert({
    id: set.id, member_id: memberId(memberIds, set.memberSlug), name: set.name.trim(), slots: set.slots, notes: set.notes,
  });
  if (error) throw error;
  if (set.isDefault) await setDefaultGearSet(set.id, true);
}

export async function setDefaultGearSet(id: string, isDefault: boolean) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("set_default_member_gear_set", { p_set_id: id, p_default: isDefault });
  if (error) throw error;
}

export async function deleteGearSet(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_member_gear_sets").delete().eq("id", id);
  if (error) throw error;
}

/** A member's gear for a team: a set id, "manual" (builds' numbers) or "default" (remove the choice). */
export async function setTeamGear(memberSlug: string, teamId: string, choice: string | "manual" | "default", memberIds: Map<string, string>) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const member_id = memberId(memberIds, memberSlug);
  const { error } = choice === "default"
    ? await supabase.from("gym_member_team_gear").delete().eq("member_id", member_id).eq("team_id", teamId)
    : await supabase.from("gym_member_team_gear").upsert({ member_id, team_id: teamId, gear_set_id: choice === "manual" ? null : choice });
  if (error) throw error;
}

/** The planner's GearStore (src/GearManager.tsx). */
export const supabaseGearStore = (memberIds: Map<string, string>) => ({
  save: (set: GearSet) => saveGearSet(set, memberIds),
  setDefault: setDefaultGearSet,
  remove: deleteGearSet,
  setTeam: (memberSlug: string, teamId: string, choice: string) => setTeamGear(memberSlug, teamId, choice, memberIds),
});
