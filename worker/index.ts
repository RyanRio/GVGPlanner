// Cloudflare Worker for gvgplanner: static assets (dist/, the main site, unchanged) plus the Discord Activity API.
// wrangler.jsonc routes only "/api/activity/*" and "/" to this script (assets.run_worker_first); every other path
// is served by the assets layer directly, exactly as before the Worker existed.
//   "/api/activity/*"  -> worker/activity-api.ts
//   "/" with Discord's launch parameters (instance_id + frame_id) -> the activity page (dist/activity.html)
//   anything else      -> the static assets (main site, SPA fallback)
import { handleActivityApi, type ActivityEnv } from "./activity-api";

export interface Env extends ActivityEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** Discord loads the activity at the URL mapping's root with these query parameters. */
export const isActivityLaunch = (url: URL) => url.pathname === "/" && url.searchParams.has("instance_id") && url.searchParams.has("frame_id");

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/activity/")) return handleActivityApi(request, env, { fetch: (i, init) => fetch(i, init), now: Date.now });
    if (isActivityLaunch(url) && (request.method === "GET" || request.method === "HEAD")) {
      // Assets serve dist/activity.html at /activity (html_handling auto-trailing-slash).
      const page = new URL("/activity", url);
      return env.ASSETS.fetch(new Request(page.toString(), request));
    }
    return env.ASSETS.fetch(request);
  },
};
