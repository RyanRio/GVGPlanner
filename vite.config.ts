import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { join, resolve } from "node:path";
import { findBattlePlannerRoot } from "./scripts/lib/battleplanner-root.mjs";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseTarget = env.VITE_SUPABASE_URL || "http://127.0.0.1:54321";
  // BattlePlanner engine for the Teams tab damage check: the vendor/battleplanner submodule, else a sibling checkout.
  const battlePlanner = findBattlePlannerRoot(process.cwd(), { BATTLEPLANNER_ROOT: env.BATTLEPLANNER_ROOT });
  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@battleplanner/engine": resolve(battlePlanner ? "battle-engine/entry.ts" : "battle-engine/unavailable.ts"),
        ...(battlePlanner ? { "@battleplanner-src": join(battlePlanner, "src") } : {}),
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      // The bot updater keeps its own copies of this repo there (bot/README.md).
      watch: { ignored: ["**/bot/state/**"] },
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
      // Allow serving the BattlePlanner checkout's sources outside this repo.
      fs: { allow: [process.cwd(), ...(battlePlanner ? [battlePlanner] : [])] },
    },
    // The role proposal's workers load the engine lazily, which needs module workers (src/lib/forecasts.ts).
    worker: { format: "es" },
    // Two pages: the planner (index.html) and the Discord Activity (activity.html, docs/DISCORD-ACTIVITY.md).
    build: { rollupOptions: { input: { index: resolve("index.html"), activity: resolve("activity.html") } } },
    preview: {
      host: "127.0.0.1",
      port: 4173,
    },
  };
});
