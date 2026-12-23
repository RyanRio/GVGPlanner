// The "Builds & Damage" page's address: ?tool=damage|grid|simulator|builds|gear, next to ?plan=. Other parameters are left alone.
export const TOOLS = ["damage", "grid", "simulator", "builds", "gear"] as const;
export type Tool = (typeof TOOLS)[number];

export function toolFromUrl(search = window.location.search): Tool | null {
  const given = new URLSearchParams(search).get("tool");
  return TOOLS.find((t) => t === given) ?? null;
}

/** null removes it (any other page). */
export function showToolInUrl(tool: Tool | null) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("tool") === tool) return;
  if (tool) url.searchParams.set("tool", tool); else url.searchParams.delete("tool");
  window.history.replaceState(window.history.state, "", url);
}
