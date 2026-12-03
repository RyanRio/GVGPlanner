// Battle-phase start from a challenge's datamine schedule. Shared by the planner and the bot so
// both count event days from the same moment. Pure: no I/O.

/**
 * "3/12/2026 06:00:00" (day/month/year) → ISO string. Pokémon Masters resets at 06:00 UTC, so
 * datamine times are read as UTC. Returns null when missing or unparseable.
 * @param {string | null | undefined} start
 */
export function parseDatamineStart(start) {
  const m = String(start ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, d, mo, y, h, mi, sec] = m.map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, sec || 0));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The "battle" phase start from a datamine schedule array, as an ISO string. */
export function battleStartFromSchedule(schedule) {
  const start = Array.isArray(schedule) ? schedule.find((s) => /^battle$/i.test(String(s?.phase ?? "")))?.start : null;
  return parseDatamineStart(start);
}
