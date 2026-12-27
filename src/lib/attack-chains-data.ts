// gym_attack_chains: chains that members and linked guests put together outside the battle plan. The shared guest login builds them
// too, but can't save.
import { readPlay } from "./attempt-play";
import type { BattleAttempt } from "./battle-plan";
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

export interface AttackChain {
  id: string; challengeId: string; name: string; slot: number; circuit: number; attempts: BattleAttempt[];
  guestName: string | null; createdBy: string | null; updatedAt: string;
}
/** A chain to open in the builder; with an id it is the saved one, else a new one. */
export type ChainPick = Pick<AttackChain, "name" | "slot" | "circuit" | "attempts"> & { id?: string | null };
/** Its name in a rotation folder (gym_rotation_folder_entries.rotation), next to the rotations' ids. */
export const chainKey = (id: string) => `chain:${id}`;

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
const COLUMNS = "id, challenge_id, name, leader_slot, circuit, attempts, guest_name, created_by, updated_at";
type Row = { id: string; challenge_id: string; name: string; leader_slot: number; circuit: number; attempts: unknown; guest_name: string | null; created_by: string | null; updated_at: string };

/** Attempts as somebody stored them, in the database or in this browser. */
export const readAttempts = (raw: unknown): BattleAttempt[] => (Array.isArray(raw) ? raw : []).flatMap((a) => {
  if (!a || typeof a !== "object" || typeof a.id !== "string") return [];
  const play = readPlay(a.play), text = (v: unknown) => (typeof v === "string" ? v : "");
  return [{ id: a.id, memberId: text(a.memberId), purpose: a.purpose === "setup" ? "setup" : "attack", tickets: [1, 2, 3].includes(a.tickets) ? a.tickets : 1, day: Number.isInteger(a.day) ? a.day : null,
    team: (Array.isArray(a.team) ? a.team : []).filter((id: unknown) => typeof id === "string").slice(0, 3), notes: text(a.notes), ...(play ? { play } : {}) } satisfies BattleAttempt];
});
const mapRow = (r: Row): AttackChain => ({ id: r.id, challengeId: r.challenge_id, name: r.name, slot: r.leader_slot, circuit: r.circuit, attempts: readAttempts(r.attempts), guestName: r.guest_name, createdBy: r.created_by, updatedAt: r.updated_at });

/** Newest first, of one Gym Battle or of all; null: this database can't keep them yet. */
export async function fetchAttackChains(challengeId: string | null): Promise<AttackChain[] | null> {
  if (guestSnapshot()) return [];
  const all = need().from("gym_attack_chains").select(COLUMNS);
  const { data, error } = await (challengeId ? all.eq("challenge_id", challengeId) : all).order("updated_at", { ascending: false });
  if (error?.code === "PGRST205") return null;
  if (error) throw error;
  return (data as Row[]).map(mapRow);
}

/** Saves a new one, or changes the one with this id. */
export async function saveAttackChain(challengeId: string, { name, slot, circuit, attempts }: ChainPick, id: string | null): Promise<AttackChain> {
  const row = { name: name.trim().slice(0, 80).trim() || "Chain", leader_slot: slot, circuit, attempts }, table = need().from("gym_attack_chains");
  const { data, error } = await (id ? table.update(row).eq("id", id) : table.insert({ ...row, challenge_id: challengeId })).select(COLUMNS);
  if (error) throw error;
  if (!data.length) throw new Error("Only an admin or whoever saved the chain can change it. Save it as a copy instead.");
  return mapRow(data[0] as Row);
}

export async function deleteAttackChain(id: string) {
  const { data, error } = await need().from("gym_attack_chains").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data.length) throw new Error("Only an admin or whoever saved the chain can delete it.");
}

/* ---------- the chain being worked on, kept in this browser ---------- */
export interface OpenChain extends ChainPick { /** The saved one it is; null for a new one. */ id: string | null; changed: boolean }
const keyOf = (challengeId: string) => `gvgplanner.chain.${challengeId}`;
export function readOpenChain(challengeId: string): OpenChain | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(keyOf(challengeId)) ?? "null");
    if (!raw || typeof raw.name !== "string" || ![raw.slot, raw.circuit].every(Number.isInteger)) return null;
    return { id: typeof raw.id === "string" ? raw.id : null, name: raw.name, slot: raw.slot, circuit: raw.circuit, changed: raw.changed === true, attempts: readAttempts(raw.attempts) };
  } catch { return null; }
}
export function keepOpenChain(challengeId: string, chain: OpenChain | null) {
  try { if (chain) window.localStorage.setItem(keyOf(challengeId), JSON.stringify(chain)); else window.localStorage.removeItem(keyOf(challengeId)); } catch { /* the browser keeps nothing */ }
}
