// gym_member_builds access. Guests only get the gym's own builds, without names or notes, so that rotations come out as they do for the gym.
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import type { MemberBuild } from "./battle-builds";
import { fetchGearAccess, NO_GEAR_ACCESS, type GearAccess } from "./gear-sets-data";
import type { MoveLevel, Superawakening } from "./battle-engine-bridge";

type Row = {
  id: string;
  member_id: string | null;
  pair_id: string;
  name: string;
  is_default: boolean;
  move_level: number | null;
  is_ex: boolean | null;
  ex_role_unlocked: boolean | null;
  superawakening: number | null;
  potential: number;
  level: number;
  lucky_skill_id: number | null;
  grid_cell_ids: number[] | null;
  grid_link: string;
  gear: Partial<MemberBuild["gear"]> | null;
  notes: string;
  copied_from: string | null;
  updated_at: string;
  gym_roster_members: { member_slug: string } | null;
};

export interface BuildAccess extends GearAccess {
  builds: MemberBuild[];
  /** Roster member slug -> row id, for writes. */
  memberIds: Map<string, string>;
  /** The roster member the signed-in Discord account is linked to; null for shared logins and admins without a link. */
  mySlug: string | null;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function mapRow(row: Row): MemberBuild {
  return {
    id: row.id,
    memberSlug: row.gym_roster_members?.member_slug ?? null,
    pairId: row.pair_id,
    name: row.name,
    isDefault: row.is_default,
    moveLevel: row.move_level as MoveLevel | null,
    isEx: row.is_ex,
    exRoleUnlocked: row.ex_role_unlocked,
    superawakening: row.superawakening as Superawakening | null,
    potential: row.potential,
    level: row.level,
    luckySkillId: row.lucky_skill_id === null ? null : Number(row.lucky_skill_id),
    gridCellIds: (row.grid_cell_ids ?? []).map(Number),
    gridLink: row.grid_link,
    gear: { attack: num(row.gear?.attack), specialAttack: num(row.gear?.specialAttack), moveDamagePercent: num(row.gear?.moveDamagePercent), syncDamagePercent: num(row.gear?.syncDamagePercent) },
    notes: row.notes,
    copiedFromId: row.copied_from,
    updatedAt: row.updated_at,
  };
}

export async function fetchBuildAccess(): Promise<BuildAccess> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const guest = guestSnapshot();
  if (guest) return { builds: ((guest.builds ?? []) as Row[]).map(mapRow), memberIds: new Map(), mySlug: null, ...NO_GEAR_ACCESS };
  const [builds, members, me, gear] = await Promise.all([
    supabase.from("gym_member_builds").select("*, gym_roster_members(member_slug)").order("updated_at", { ascending: false }),
    supabase.from("gym_roster_members").select("id, member_slug"),
    supabase.rpc("current_roster_member_id"),
    fetchGearAccess(),
  ]);
  if (builds.error) throw builds.error;
  if (members.error) throw members.error;
  if (me.error) throw me.error;
  const memberIds = new Map((members.data as { id: string; member_slug: string }[]).map((m) => [m.member_slug, m.id]));
  const mySlug = [...memberIds].find(([, id]) => id === me.data)?.[0] ?? null;
  return { builds: (builds.data as Row[]).map(mapRow), memberIds, mySlug, ...gear };
}

export async function saveMemberBuild(build: MemberBuild, memberIds: Map<string, string>) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const memberId = build.memberSlug ? memberIds.get(build.memberSlug) : null;
  if (build.memberSlug && !memberId) throw new Error(`Unknown roster member ${build.memberSlug}.`);
  const { error } = await supabase.from("gym_member_builds").upsert({
    id: build.id,
    member_id: memberId,
    pair_id: build.pairId,
    name: build.name.trim(),
    move_level: build.moveLevel,
    is_ex: build.isEx,
    ex_role_unlocked: build.exRoleUnlocked,
    superawakening: build.superawakening,
    potential: build.potential,
    level: build.level,
    lucky_skill_id: build.luckySkillId,
    grid_cell_ids: build.gridCellIds,
    grid_link: build.gridLink,
    gear: build.gear,
    notes: build.notes,
    copied_from: build.copiedFromId,
  });
  if (error) throw error;
  if (build.isDefault) await setDefaultMemberBuild(build.id);
}

export async function setDefaultMemberBuild(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("set_default_member_build", { p_build_id: id });
  if (error) throw error;
}

export async function deleteMemberBuild(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_member_builds").delete().eq("id", id);
  if (error) throw error;
}
