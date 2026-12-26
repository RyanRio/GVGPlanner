import { guestSnapshot, loadGuestSnapshot } from "./guest";
import { requireGuestName } from "./guest-name";
import { supabase } from "./supabase";
import { legacyType, OFF_TYPE, type TeamTemplate, type TicketCount, type UnitDamage } from "./team-planning";

type Row = {
  id: string;
  name: string;
  type: string;
  types: string[] | null;
  challenge_id: string | null;
  leader_slot: number | null;
  purpose: TeamTemplate["purpose"];
  slots: { pairId: string; alternates?: string[] }[];
  estimates: Record<string, unknown>;
  notes: string;
  /** Missing before migration 20261223120000. */
  default_gear?: "moves" | "sync";
  /** Missing before migration 20261226160000. */
  guest_name?: string | null;
  updated_at: string;
};

/** Estimates are { "3": { center, side } }; older single totals are split by the HP ratio (center = 2 × side). */
function mapEstimates(raw: Record<string, unknown>): TeamTemplate["estimates"] {
  const out: TeamTemplate["estimates"] = {};
  for (const t of [1, 2, 3] as TicketCount[]) {
    const v = raw?.[t];
    if (v && typeof v === "object") {
      const center = Number((v as UnitDamage).center), side = Number((v as UnitDamage).side);
      if (Number.isFinite(center) && Number.isFinite(side) && (center > 0 || side > 0)) out[t] = { center, side };
    } else if (Number.isFinite(Number(v)) && Number(v) > 0) out[t] = { center: Number(v) / 2, side: Number(v) / 4 };
  }
  return out;
}

export function mapTemplate(row: Row): TeamTemplate {
  return {
    id: row.id,
    name: row.name,
    // Rows from before the types column: one type, or Off-type = all.
    types: row.types ?? (row.type === OFF_TYPE ? [] : [row.type]),
    challengeId: row.challenge_id,
    leaderSlot: row.leader_slot,
    purpose: row.purpose,
    slots: (row.slots ?? []).map((s) => ({ pairId: s.pairId, alternates: s.alternates ?? [] })),
    estimates: mapEstimates(row.estimates),
    notes: row.notes,
    ...(row.default_gear ? { defaultGear: row.default_gear } : {}),
    ...(row.guest_name ? { guestName: row.guest_name } : {}),
    updatedAt: row.updated_at,
  };
}

export async function fetchTeamTemplates(): Promise<TeamTemplate[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const guest = guestSnapshot();
  if (guest) return (guest.templates as Row[]).map(mapTemplate);
  const { data, error } = await supabase
    .from("gym_team_templates")
    .select("*")
    .order("type")
    .order("name");
  if (error) throw new Error(error.message.includes("gym_team_templates") ? "Apply the team library migration (npx supabase migration up --local)." : error.message);
  return (data as Row[]).map(mapTemplate);
}

export async function saveTeamTemplate(team: TeamTemplate) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const slots = team.slots.filter((s) => s.pairId);
  if (guestSnapshot()) {
    await guestWrite("save_guest_team", { p_team: { id: team.id, name: team.name.trim(), types: team.types, challenge_id: team.challengeId, leader_slot: team.leaderSlot,
      purpose: team.purpose, slots: slots.map((s) => ({ pairId: s.pairId, alternates: s.alternates })), notes: team.notes, default_gear: team.defaultGear ?? "moves" } });
    return;
  }
  const row = {
    id: team.id,
    name: team.name.trim(),
    types: team.types,
    type: legacyType(team.types),
    challenge_id: team.challengeId,
    leader_slot: team.leaderSlot,
    purpose: team.purpose,
    // Derived from the pairs now; columns kept for compatibility.
    damage_kind: "mixed",
    rule_tags: [],
    needs_setup: false,
    needs_cheer: false,
    slots: slots.map((s) => ({ pairId: s.pairId, alternates: s.alternates, minMoveLevel: 1, requireEx: false, requireExRole: false })),
    estimates: team.estimates,
    notes: team.notes,
    // Left out when unset, so teams still save before the migration (the column defaults to moves).
    ...(team.defaultGear ? { default_gear: team.defaultGear } : {}),
  };
  const { error } = await supabase.from("gym_team_templates").upsert(row);
  if (error) throw new Error(defaultGearError(error.message));
}

/** Guests write through functions that tag what they make, and see it after a new copy of the gym. */
async function guestWrite(fn: "save_guest_team" | "delete_guest_team", args: Record<string, unknown>) {
  const { error } = await supabase!.rpc(fn, { p_guest_name: await requireGuestName(), ...args });
  if (error) throw new Error(error.message);
  await loadGuestSnapshot();
}

const defaultGearError = (message: string) => (message.includes("default_gear")
  ? "Choosing a team's default gear needs the team gear migration (npx supabase migration up --local)." : message);

/** The gym's default gear for a team: 30% moves or 30% sync moves (admins). */
export async function setTeamDefaultGear(id: string, kind: "moves" | "sync") {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("gym_team_templates").update({ default_gear: kind }).eq("id", id).select("id");
  if (error) throw new Error(defaultGearError(error.message));
  if (!data.length) throw new Error("Only gym admins can change a team's default gear.");
}

export async function deleteTeamTemplate(id: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (guestSnapshot()) return guestWrite("delete_guest_team", { p_id: id });
  const { error } = await supabase.from("gym_team_templates").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
