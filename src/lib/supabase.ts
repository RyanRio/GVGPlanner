import { createClient } from "@supabase/supabase-js";

const configuredUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
// Dev server proxies /supabase (HTTP + realtime websockets); see vite.config.ts.
const useDevProxy =
  import.meta.env.DEV &&
  import.meta.env.VITE_SUPABASE_DIRECT !== "true" &&
  typeof window !== "undefined";
const supabaseUrl = useDevProxy
  ? `${window.location.origin}/supabase`
  : configuredUrl;

export const hasSupabaseEnv = Boolean(configuredUrl && supabaseAnonKey);

export const supabase = hasSupabaseEnv
  ? createClient(supabaseUrl, supabaseAnonKey, { auth: { flowType: "pkce" } })
  : null;
