// The "Builds & Damage" page's address: ?tool=damage|grid|rotations|dc|builds|gear, next to ?plan=. Other parameters are left alone.
export const TOOLS = ["damage", "grid", "rotations", "dc", "builds", "gear"] as const;
export type Tool = (typeof TOOLS)[number];

export function toolFromUrl(search = window.location.search): Tool | null {
  const given = new URLSearchParams(search).get("tool");
  // Links from when the simulator and the chains were views of their own: both are where rotations are opened now.
  return given === "simulator" || given === "chains" ? "rotations" : TOOLS.find((t) => t === given) ?? null;
}

/** null removes it (any other page). */
export function showToolInUrl(tool: Tool | null) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("tool") === tool) return;
  if (tool) url.searchParams.set("tool", tool); else url.searchParams.delete("tool");
  window.history.replaceState(window.history.state, "", url);
}

/** Another tool on the page, as a step of its own in the browser's history. */
export function pushToolInUrl(tool: Tool) {
  const url = new URL(window.location.href);
  url.searchParams.set("tool", tool);
  window.history.pushState(null, "", url);
}

/* ---------- a saved rotation: &rotation=<id>, open on the Rotations view ---------- */
export const linkedRotation = () => new URLSearchParams(window.location.search).get("rotation");
export function rotationLink(id: string | null, extra: Record<string, string> = {}): string {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("rotation", id); else url.searchParams.delete("rotation");
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  return url.toString();
}
export const showRotationInUrl = (id: string | null) => window.history.replaceState(null, "", rotationLink(id));

/* ---------- one with several attacks: &chain=<id> ---------- */
export const linkedChain = () => new URLSearchParams(window.location.search).get("chain");
export function chainLink(id: string | null, extra: Record<string, string> = {}): string {
  const url = new URL(rotationLink(null, extra));
  if (id) url.searchParams.set("chain", id); else url.searchParams.delete("chain");
  return url.toString();
}
export const showChainInUrl = (id: string | null) => window.history.replaceState(null, "", chainLink(id));
