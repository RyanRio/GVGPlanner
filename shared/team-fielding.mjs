// Who can field a saved team, from imported SyncPairsTracker rosters. Pure; shared by the planner
// (src/lib/team-planning.ts re-exports these), the agent CLI and the Discord bot.

/** SyncPairsTracker value: level|image|star|fav|roleEX|grid. Level index 0–9 → move level 1–10. */
export function moveLevel(pair) {
  const index = Number.parseInt(String(pair.rawValue ?? "").split("|")[0] ?? "", 10);
  return Number.isInteger(index) && index >= 0 && index <= 9 ? index + 1 : pair.syncLevel;
}
export function hasExRole(pair) {
  return String(pair.rawValue ?? "").split("|")[4] === "1";
}
/** Compact build label like the gym sheets: "5EXR", "10R", "3EX", "1". */
export function buildLabel(pair) {
  return `${moveLevel(pair)}${pair.isEx ? "EX" : ""}${hasExRole(pair) ? "R" : ""}`;
}

/** A member fields a team when they own every pair (or an alternate). Builds are shown, not required. */
export function fieldTeam(team, member) {
  const used = new Set();
  const slots = team.slots.map((slot, index) => {
    const id = [slot.pairId, ...(slot.alternates ?? [])].find((p) => !used.has(p) && member.pairs.some((x) => x.pairId === p));
    if (id) used.add(id);
    const owned = id ? member.pairs.find((x) => x.pairId === id) : undefined;
    return { slot: index, pairId: id ?? null, build: owned ? buildLabel(owned) : "", ok: Boolean(id) };
  });
  const missing = slots.filter((s) => !s.ok).length;
  return {
    status: missing === 0 ? "full" : missing === 1 && slots.length > 1 ? "partial" : "none",
    pairIds: slots.map((s) => s.pairId).filter(Boolean),
    slots,
    missing,
  };
}
