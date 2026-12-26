// Guest accounts can't query gym tables. The database serves them one anonymised snapshot
// (read_guest_snapshot); the fetch functions read from it while it is loaded. An admin viewing as a guest gets the same copy.
import { supabase } from "./supabase";

type Snapshot = {
  members: unknown[];
  challenge: unknown;
  typePairs: unknown[];
  templates: unknown[];
  /** The gym's own builds; members' builds aren't included. Missing before migration 20261226160000. */
  builds?: unknown[];
  workspace: unknown;
  runScores: unknown[];
};

let snapshot: Snapshot | null = null;

export const guestSnapshot = () => snapshot;

export function clearGuestSnapshot() {
  snapshot = null;
}

export async function loadGuestSnapshot() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("read_guest_snapshot");
  if (error) throw new Error(error.message);
  snapshot = data as Snapshot;
}

/** `/guest` is a shortcut that opens the guest sign-in form. */
export const isGuestPath = (pathname: string) => /^\/guest\/?$/i.test(pathname);
