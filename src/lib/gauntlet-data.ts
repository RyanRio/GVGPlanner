// Legendary Gauntlet data access: the cached sheet data (a static file) and a member's used/reserved pair marks.
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import type { GauntletData } from "./gauntlet";

let cached: Promise<GauntletData> | null = null;

/** The community solo data, refreshed with `npm run gauntlet:sync` and served as a static asset. */
export function fetchGauntletData(): Promise<GauntletData> {
  cached ??= fetch(`${import.meta.env.BASE_URL}gauntlet/lg.json`)
    .then(async (res) => {
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (!data || !Array.isArray(data.solos)) throw new Error("The gauntlet solo data isn't deployed. Run `npm run gauntlet:sync` and rebuild.");
      return data as GauntletData;
    })
    .catch((error) => { cached = null; throw error; });
  return cached;
}

export type MarkKind = "used" | "reserved";
export interface GauntletMark { memberSlug: string; lgKey: string; pairId: string; mark: MarkKind; boss: string | null }

export interface MarkAccess {
  marks: GauntletMark[];
  /** Roster member slug -> row id, for writes. */
  memberIds: Map<string, string>;
  /** The roster member the signed-in account is linked to; null for shared logins and admins without a link. */
  mySlug: string | null;
}

type Row = { pair_id: string; lg_key: string; mark: MarkKind; boss: string | null; gym_roster_members: { member_slug: string } | null };

export async function fetchMarkAccess(lgKey: string): Promise<MarkAccess> {
  if (!supabase) throw new Error("Supabase is not configured.");
  // Guests can't read gym tables; they plan from the anonymised roster without saved marks.
  if (guestSnapshot()) return { marks: [], memberIds: new Map(), mySlug: null };
  const [marks, members, me] = await Promise.all([
    supabase.from("gym_gauntlet_marks").select("pair_id, lg_key, mark, boss, gym_roster_members(member_slug)").eq("lg_key", lgKey),
    supabase.from("gym_roster_members").select("id, member_slug"),
    supabase.rpc("current_roster_member_id"),
  ]);
  if (marks.error) throw marks.error;
  if (members.error) throw members.error;
  if (me.error) throw me.error;
  const memberIds = new Map((members.data as { id: string; member_slug: string }[]).map((m) => [m.member_slug, m.id]));
  const mySlug = [...memberIds].find(([, id]) => id === me.data)?.[0] ?? null;
  return {
    marks: (marks.data as unknown as Row[]).filter((r) => r.gym_roster_members).map((r) => ({ memberSlug: r.gym_roster_members!.member_slug, lgKey: r.lg_key, pairId: r.pair_id, mark: r.mark, boss: r.boss })),
    memberIds,
    mySlug,
  };
}

export async function setMark(memberId: string, lgKey: string, pairId: string, mark: MarkKind, boss: string | null) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_gauntlet_marks").upsert(
    { member_id: memberId, lg_key: lgKey, pair_id: pairId, mark, boss: mark === "used" ? boss : null },
    { onConflict: "member_id,lg_key,pair_id" },
  );
  if (error) throw error;
}

export async function clearMark(memberId: string, lgKey: string, pairId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_gauntlet_marks").delete().eq("member_id", memberId).eq("lg_key", lgKey).eq("pair_id", pairId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------------------------------------------------
// Clears: the team a member used to beat a boss, readable by the whole gym.
// ---------------------------------------------------------------------------------------------------------------------

export interface ClearSlot { pairId: string; grid: string; lucky: string; note: string }
export interface GauntletClear { id: string; memberSlug: string; lgKey: string; boss: string; team: ClearSlot[]; note: string; video: string; updatedAt: string }
export type ClearDraft = Pick<GauntletClear, "boss" | "team" | "note" | "video">;

type ClearRow = { id: string; lg_key: string; boss: string; team: unknown; note: string; video: string | null; updated_at: string; gym_roster_members: { member_slug: string } | null };

const asText = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function fetchClears(lgKey: string): Promise<GauntletClear[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (guestSnapshot()) return [];
  const { data, error } = await supabase.from("gym_gauntlet_clears").select("id, lg_key, boss, team, note, video, updated_at, gym_roster_members(member_slug)").eq("lg_key", lgKey).order("updated_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as ClearRow[]).filter((r) => r.gym_roster_members && Array.isArray(r.team)).map((r) => ({
    id: r.id, memberSlug: r.gym_roster_members!.member_slug, lgKey: r.lg_key, boss: r.boss, note: r.note, video: r.video ?? "", updatedAt: r.updated_at,
    team: (r.team as Array<Record<string, unknown>>).map((s) => ({ pairId: asText(s.pairId, 40), grid: asText(s.grid, 600), lucky: asText(s.lucky, 80), note: asText(s.note, 200) })).filter((s) => s.pairId),
  }));
}

export async function saveClear(memberId: string, lgKey: string, draft: ClearDraft, id?: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const row = { boss: draft.boss, team: draft.team, note: draft.note.slice(0, 500), video: draft.video.trim().slice(0, 300) || null };
  const { error } = id
    ? await supabase.from("gym_gauntlet_clears").update(row).eq("id", id)
    : await supabase.from("gym_gauntlet_clears").insert({ ...row, member_id: memberId, lg_key: lgKey });
  if (error) throw error;
}

export async function deleteClear(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("gym_gauntlet_clears").delete().eq("id", id);
  if (error) throw error;
}

/** Updates one pair in a member's shared roster (also what the GVG planner reads). */
export async function updateRosterPair(memberId: string, pairId: string, update: { rawValue: string; syncLevel: number; isEx: boolean }) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("update_member_roster_pair", { p_member_id: memberId, p_pair_id: pairId, p_raw_value: update.rawValue, p_sync_level: update.syncLevel, p_is_ex: update.isEx });
  if (error) throw error;
}
