import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseTarget = env.VITE_SUPABASE_URL || "http://127.0.0.1:54321";
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      // In dev the app reaches Supabase through this origin (/supabase/...), so
      // embedded browsers and LAN devices that block cross-port calls still work.
      // Set VITE_SUPABASE_DIRECT=true to call VITE_SUPABASE_URL directly instead.
      proxy: {
        "/supabase": {
          target: supabaseTarget,
          changeOrigin: true,
          ws: true,
          rewrite: (path) => path.replace(/^\/supabase/, ""),
        },
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
    },
  };
});
