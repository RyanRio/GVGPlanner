// Pure helpers for live presence and battle discussion (no Supabase import, so Node tests can load them).

/** What each open browser tab shares with the rest of the gym. */
export type PresenceState = {
  name: string;
  view: string;
  leaderSlot: number | null;
  circuit: number | null;
  editing: boolean;
};
export type Viewer = PresenceState & { key: string; self: boolean };

export type BattleComment = {
  id: string;
  leaderSlot: number;
  circuit: number;
  authorProfile: string;
  authorName: string;
  body: string;
  createdAt: string;
};

/** Collapse Supabase presence (one entry per tab) into a list of viewers. */
export function flattenPresence(state: Record<string, PresenceState[]>, selfKey: string): Viewer[] {
  return Object.entries(state).flatMap(([key, metas]) =>
    metas.slice(-1).map((meta) => ({ ...meta, key, self: key === selfKey })),
  );
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.trim().slice(0, 2)).toUpperCase();
}

/** Comment counts keyed by "slot:circuit" for board badges. */
export function commentCounts(comments: BattleComment[]) {
  const counts = new Map<string, number>();
  for (const c of comments) {
    const key = `${c.leaderSlot}:${c.circuit}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Relative time label for a thread ("just now", "5m", "3h", "Dec 4"). */
export function relativeTime(iso: string, now = Date.now()) {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
