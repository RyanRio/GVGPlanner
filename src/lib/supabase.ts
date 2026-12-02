import { createClient } from "@supabase/supabase-js";

// Vite replaces import.meta.env; under Node (scripts/gvg-agent.ts) it is undefined, so fall back
// to process.env, which the script fills from .env.local.
const env: Record<string, string | boolean | undefined> =
  import.meta.env ??
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ??
  {};
const configuredUrl = env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY as string;
// Dev server proxies /supabase (HTTP + realtime websockets); see vite.config.ts.
const useDevProxy =
  Boolean(env.DEV) &&
  env.VITE_SUPABASE_DIRECT !== "true" &&
  typeof window !== "undefined";
const supabaseUrl = useDevProxy
  ? `${window.location.origin}/supabase`
  : configuredUrl;

export const hasSupabaseEnv = Boolean(configuredUrl && supabaseAnonKey);

export const supabase = hasSupabaseEnv
  ? createClient(supabaseUrl, supabaseAnonKey, { auth: { flowType: "pkce" } })
  : null;
