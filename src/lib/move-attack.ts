// Moves a planned attack a day earlier or later (arrows under Players & Tickets, Upcoming work). Pure.
import { attemptDay, planSchedule, replaceCell, type BattleAttempt, type BattleCell, type BattlePlan, type BattleReport, type Schedule } from "./battle-plan";
import { EVENT_DAYS } from "../../shared/ticket-rules.mjs";

type Options = NonNullable<Parameters<typeof planSchedule>[2]>;
export type AttackMove = { plan: BattlePlan; day: number } | { /** What has to be done first, the earliest one; null = their tickets aren't there yet. */ waitsFor: { cell: BattleCell; attempt: BattleAttempt } | null };

const withDay = (plan: BattlePlan, id: string, day: number | null) => {
  const cell = plan.cells.find((c) => c.attempts.some((a) => a.id === id))!;
  return replaceCell(plan, { ...cell, attempts: cell.attempts.map((a) => (a.id === id ? { ...a, day } : a)) });
};
/** The days it can go to, before trying: none for one without a day. */
export const canMove = (day: number | null, by: 1 | -1, fromDay: number) => day !== null && day + by >= Math.max(1, fromDay) && day + by <= EVENT_DAYS;

/** By hand it may go over the daily limit or on a day its player is away, but not before the attacks it waits for. */
export function moveAttack(plan: BattlePlan, reports: BattleReport[], id: string, by: 1 | -1, options: Options): AttackMove | null {
  const before = planSchedule(plan, reports, options), from = before.days.get(id)?.day ?? null;
  if (!canMove(from, by, options.fromDay ?? 1)) return null;
  const to = from! + by, at = (p: BattlePlan) => planSchedule(p, reports, options);
  const dayIn = (s: Schedule, of: string) => s.days.get(of)?.day ?? null;
  // Back where it goes by itself: then its day is automatic again.
  let next = withDay(plan, id, null), after = at(next);
  if (dayIn(after, id) !== to) after = at((next = withDay(plan, id, to)));
  if (dayIn(after, id) !== to) return { waitsFor: blocker(plan, before, id, to) };
  if (by > 0) return { plan: next, day: to };
  // It took a place in its player's day. Whoever would make way for it stays where they were.
  const open = plan.cells.flatMap((c) => c.attempts).filter((a) => a.id !== id && before.days.get(a.id)?.source !== "reported");
  for (let n = 0; n < open.length; n++) {
    const pushed = open.find((a) => { const was = dayIn(before, a.id), now = dayIn(after, a.id); return was !== null && now !== null && now > was; });
    if (!pushed) break;
    const pinned = withDay(next, pushed.id, dayIn(before, pushed.id)), then = at(pinned);
    if (dayIn(then, pushed.id) === dayIn(after, pushed.id)) break;
    [next, after] = [pinned, then];
  }
  return { plan: next, day: to };
}

/** The first open attack after day `to` that has to come before this one. */
function blocker(plan: BattlePlan, schedule: Schedule, id: string, to: number) {
  const own = plan.cells.find((c) => c.attempts.some((a) => a.id === id))!, place = own.attempts.findIndex((a) => a.id === id);
  const waiting = plan.cells.flatMap((cell) => cell.attempts.map((attempt, n) => ({ cell, attempt, n })))
    .filter(({ cell, attempt, n }) => (cell.circuit < own.circuit || (cell === own && n < place)) && schedule.days.get(attempt.id)?.source !== "reported" && (attemptDay(attempt, schedule) ?? 0) > to);
  return waiting.sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leaderSlot - b.cell.leaderSlot || a.n - b.n)[0] ?? null;
}
