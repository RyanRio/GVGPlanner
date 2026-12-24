// The "Builds & Damage" page's address: ?tool=damage|grid|rotations|simulator|builds|gear, next to ?plan=. Other parameters are left alone.
export const TOOLS = ["damage", "grid", "rotations", "simulator", "builds", "gear"] as const;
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

/* ---------- a saved rotation: &rotation=<id>, on the Rotations or Simulator view ---------- */
export const linkedRotation = () => new URLSearchParams(window.location.search).get("rotation");
export function rotationLink(id: string | null, extra: Record<string, string> = {}): string {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("rotation", id); else url.searchParams.delete("rotation");
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  return url.toString();
}
export const showRotationInUrl = (id: string | null) => window.history.replaceState(null, "", rotationLink(id));
