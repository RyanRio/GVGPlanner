import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { isGuestPath } from "./guest";
import { supabase } from "./supabase";
import type { AuthProfile } from "../types";

export async function getSession() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
  if (!supabase) return () => undefined;

  const {
    data: { subscription }
  } = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });

  return () => {
    subscription.unsubscribe();
  };
}

export async function signIn(email: string, password: string) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signInWithDiscord() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { origin, pathname, search } = window.location;
  // Only the root is an allowed redirect, so the /guest shortcut isn't carried through.
  const redirectTo = new URL(isGuestPath(pathname) ? "/" : pathname, origin);
  // What a shared link points at survives signing in.
  const given = new URLSearchParams(search);
  for (const key of ["plan", "tool", "rotation"]) if (given.get(key)) redirectTo.searchParams.set(key, given.get(key)!);
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "discord",
    options: { redirectTo: redirectTo.href }
  });
  if (error) throw error;
}

export async function signOut() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/** The roster entry of a guest linked with the Discord bot; null for gym members. */
async function fetchGuestId(): Promise<string | null> {
  const { data, error } = await supabase!.rpc("current_guest_id");
  if (error) throw error;
  return data as string | null;
}

export async function fetchCurrentProfile() {
  if (!supabase) return null;

  const { data, error } = await supabase.rpc("open_planner_session").maybeSingle<{
    id: string;
    display_name: string;
    app_role: AuthProfile["appRole"];
  }>();
  if (error) throw error;
  if (!data) return null;

  const profile: AuthProfile = {
    id: data.id,
    displayName: data.display_name,
    appRole: data.app_role,
    guestId: data.app_role === "guest" ? null : await fetchGuestId()
  };

  return profile;
}
