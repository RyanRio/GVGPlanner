// How a challenge hands out tickets, and how many attacks a player is asked to make per day. Shared by
// the planner UI, the Rampardos bot and the agent CLI. Pure: no I/O.
//
// - "daily" (up to Pasio Gym Battle No. 5): 12 tickets on day 1 and 3 more on each of days 2–7.
// - "all" (from the battle after No. 5): all 30 on day 1. Tickets no longer pace the event, so days
//   come from availability, circuit order and a limit on attacks per player per day.
// Both are saved in the plan's strategy (ticketRelease, attacksPerDay, and playerAttacksPerDay for players
// who want to do more or less than the rest). When unset, the release follows
// the event's start date, so earlier challenges keep their rules without being edited.

export const EVENT_TICKETS = 30;
export const EVENT_DAYS = 7;
/** Battles starting from here give every ticket on day 1 (No. 5 ran 3–10 December 2026). */
const ALL_TICKETS_FROM = Date.parse("2026-12-20T00:00:00Z");
/**
 * Attacks (setup runs included) per player per day when the plan doesn't say. In No. 5 players stayed
 * at or under 4 on 85% of the days they played, and 4 a day over the event fits all 30 tickets.
 */
export const DEFAULT_ATTACKS_PER_DAY = 4;
export const MAX_ATTACKS_PER_DAY = 30;

/**
 * @param {{ ticketRelease?: string | null, attacksPerDay?: number | null, playerAttacksPerDay?: Record<string, number> } | null | undefined} strategy
 * @param {string | null | undefined} startAt Event start: the saved one, else the datamine's.
 * @returns {import('./ticket-rules.d.mts').TicketRules}
 */
export function ticketRules(strategy, startAt) {
  const start = Date.parse(startAt ?? "");
  const saved = strategy?.ticketRelease;
  // An unknown start is a challenge still being set up, so it gets the current rule.
  const release = saved === "daily" || saved === "all" ? saved : start < ALL_TICKETS_FROM ? "daily" : "all";
  return { release, attacksPerDay: strategy?.attacksPerDay ?? (release === "all" ? DEFAULT_ATTACKS_PER_DAY : null), playerAttacksPerDay: strategy?.playerAttacksPerDay ?? {} };
}

/** A player's daily attack limit: their own, else the gym's; null = no limit. */
export const attackLimit = (rules, memberId) => rules.playerAttacksPerDay[memberId] ?? rules.attacksPerDay;

/** Tickets a player has received by the end of `day`. */
export function ticketsReleased(day, release) {
  if (day < 1) return 0;
  return release === "all" ? EVENT_TICKETS : 12 + 3 * (Math.min(EVENT_DAYS, day) - 1);
}

/** First day by which `total` tickets have been received, or null if never. */
export function dayAffording(total, release) {
  for (let day = 1; day <= EVENT_DAYS; day++) if (total <= ticketsReleased(day, release)) return day;
  return null;
}

/** The release in words, for help text. */
export const describeRelease = (release) =>
  release === "all" ? "all 30 tickets on day 1" : "12 tickets on day 1, then 3 a day through day 7";
