import { createHash } from "node:crypto";
import { consumedLineupAttempts } from "../../shared/opening-lineup.mjs";
import { scheduleAttempts } from "../../shared/attempt-schedule.mjs";
import { ticketRules, ticketsReleased } from "../../shared/ticket-rules.mjs";
import { eventAvailability } from "../../shared/availability.mjs";
import { battleStartFromSchedule } from "../../shared/event-start.mjs";

/**
 * Event days count from the plan's saved start; without one, from the datamine's Battle start
 * (same fallback as the planner). Fills workspace.plan.start_at in the bot's context.
 */
export function withEventStart(context) {
  const plan = context?.workspace?.plan;
  if (plan && !plan.start_at) {
    const start = battleStartFromSchedule(context.challenge?.schedule);
    if (start) context.workspace.plan = { ...plan, start_at: start, start_from: "datamine" };
  }
  return context;
}

/** Opening lineup steps saved with the plan (early circuits played as group efforts). */
export const openingSteps = (workspace) => workspace.plan?.strategy?.opening ?? [];

/** Planned lineup attempts already used up by the crew's runs on other battles of the same step. */
export function lineupConsumed(workspace) {
  return consumedLineupAttempts(
    openingSteps(workspace),
    workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, attempts: c.attempts ?? [] })),
    workspace.reports.map((r) => ({ attemptId: r.attemptId, memberId: r.memberId, leaderSlot: r.leader_slot, circuit: r.circuit, status: r.status })),
  );
}

export function stableUuid(value) {
  const bytes = createHash("sha256")
    .update(`rampardos:gvg:v1:${value}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function mapWorkspace(raw) {
  return {
    plan: raw?.plan ?? { start_at: null, circuit_count: 15 },
    cells: raw?.cells ?? [],
    reports: (raw?.reports ?? []).map((r) => ({
      ...r,
      attemptId: r.attempt_id,
      memberId: r.member_slug,
      day: r.event_day,
    })),
  };
}
/** Day for read-only views (next, tickets, plan): before the event starts, show day 1. */
export function viewDay(workspace, explicit, now = Date.now()) {
  if ((explicit === undefined || explicit === null) && workspace.plan.start_at && Date.parse(workspace.plan.start_at) > now) return 1;
  return dayFor(workspace, explicit, now);
}
export function dayFor(workspace, explicit, now = Date.now()) {
  if (explicit !== undefined && explicit !== null) {
    if (!Number.isInteger(explicit) || explicit < 1 || explicit > 7)
      throw new Error("Event day must be 1–7.");
    return explicit;
  }
  const start = workspace.plan.start_at;
  if (!start)
    throw new Error(
      "Choose an event day: the plan has no event start and the challenge's datamine has no Battle start.",
    );
  const day = Math.floor((now - Date.parse(start)) / 86400000) + 1;
  if (day < 1)
    throw new Error(
      "The event has not started. Supply a day only when recording historical/planned work.",
    );
  return Math.min(7, day);
}
export function currentReport(workspace, id) {
  return workspace.reports.find(
    (r) => r.attemptId === id && r.status !== "void",
  );
}
export function pendingAttempts(workspace, memberId) {
  const closed = new Set(
    workspace.reports
      .filter((r) => r.status === "completed" && r.cleared)
      .map((r) => `${r.leader_slot}:${r.circuit}`),
  );
  const consumed = lineupConsumed(workspace);
  return workspace.cells
    .filter((c) => !closed.has(`${c.leader_slot}:${c.circuit}`))
    .flatMap((cell) =>
      cell.attempts.map((attempt, index) => ({ cell, attempt, index })),
    )
    .filter(
      ({ attempt }) =>
        (!memberId || attempt.memberId === memberId) &&
        !currentReport(workspace, attempt.id) &&
        !consumed.has(attempt.id),
    );
}
/**
 * Event days for the plan's attempts: reported day, the day set by hand (a floor), or the earliest
 * day the player's tickets and daily attack limit allow in circuit order. Open attempts never land before today, and with
 * availability ({ profiles, entries }) only on days the player can play.
 */
export function workspaceSchedule(workspace, now = Date.now(), availability = null) {
  let today = 1;
  try {
    today = Math.max(1, dayFor(workspace, undefined, now));
  } catch {
    // No event start yet: schedule from day 1.
  }
  return scheduleAttempts({
    rules: ticketRules(workspace.plan?.strategy, workspace.plan?.start_at),
    cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, attempts: c.attempts ?? [] })),
    reports: workspace.reports.map((r) => ({
      attemptId: r.attemptId, leaderSlot: r.leader_slot, circuit: r.circuit, memberId: r.memberId,
      tickets: r.tickets, day: r.day, status: r.status, cleared: r.cleared,
    })),
    circuitCount: workspace.plan?.circuit_count ?? undefined,
    // Circuits after the plan's goal are tentative: scheduled with the tickets left after the goal.
    goalCircuit: workspace.plan?.strategy?.goalCircuit ?? undefined,
    fromDay: today,
    availableDays: availability ? eventAvailability(availability, workspace.plan?.start_at, now) : undefined,
  });
}
/** Day an attempt is played: its scheduled day, else the day set by hand. */
export const scheduledDay = (schedule, attempt) => (schedule?.days.has(attempt.id) ? schedule.days.get(attempt.id).day : attempt.day ?? null);

export function ticketBudget(workspace, memberId, day, schedule = workspaceSchedule(workspace)) {
  const actual = workspace.reports.filter(
    (r) =>
      r.memberId === memberId &&
      ["completed", "in_progress"].includes(r.status),
  );
  const pending = pendingAttempts(workspace, memberId);
  const spent = actual
    .filter((r) => r.day <= day)
    .reduce((s, r) => s + r.tickets, 0);
  const dayOf = (a) => scheduledDay(schedule, a);
  const scheduled = pending
    .filter(({ attempt: a }) => dayOf(a) !== null && dayOf(a) <= day)
    .reduce((s, { attempt: a }) => s + a.tickets, 0);
  const unscheduled = pending
    .filter(({ attempt: a }) => dayOf(a) === null)
    .reduce((s, { attempt: a }) => s + a.tickets, 0);
  const received = ticketsReleased(day, ticketRules(workspace.plan?.strategy, workspace.plan?.start_at).release);
  return {
    received,
    spent,
    available: received - spent,
    scheduled,
    unscheduled,
    total:
      actual.reduce((s, r) => s + r.tickets, 0) +
      pending.reduce((s, { attempt: a }) => s + a.tickets, 0),
  };
}
/** A player's name, or a linked guest's. */
export const memberName = (context, id) => {
  const guest = context.guests?.find((g) => g.id === id);
  return guest ? `${guest.name} (guest)` : context.members?.find((m) => m.id === id)?.name ?? id;
};
export function mappedMember(context, userId) {
  return context.links.find((link) => link.userId === userId)?.memberId;
}
export function resolveMember(context, actorUserId, targetUserId) {
  const id = mappedMember(context, targetUserId || actorUserId);
  if (!id && context.guests?.some((g) => g.userId === (targetUserId || actorUserId)))
    throw new Error("Guests aren't gym members, so they have no tickets, runs or schedule.");
  if (!id)
    throw new Error(
      "This Discord user is not linked. Ask an officer to use /gvg link.",
    );
  return id;
}
export function correctReport(context, workspace, actorUserId, options) {
  const existing = workspace.reports.find((r) => r.id === options.report);
  if (!existing) throw new Error("Report not found in the current challenge.");
  if (
    !context.actor.officer &&
    existing.memberId !== mappedMember(context, actorUserId)
  )
    throw new Error("Only officers may correct another player’s report.");
  if (existing.revision !== options.revision)
    throw new Error(
      `Report revision is now ${existing.revision}; review it before correcting.`,
    );
  const status = options.status ?? existing.status;
  const cleared =
    options.cleared ?? (status === "completed" && existing.cleared);
  if (cleared && status !== "completed")
    throw new Error("Only a completed report may clear the leader.");
  const report = {
    attemptId: existing.attemptId,
    leaderSlot: existing.leader_slot,
    circuit: existing.circuit,
    memberId: existing.memberId,
    purpose: existing.purpose,
    tickets: ["skipped", "void"].includes(status)
      ? 0
      : (options.tickets ?? existing.tickets),
    day: options.day ?? existing.day,
    team: options.team ?? existing.team,
    status,
    cleared,
    hp: cleared
      ? { center: 0, left: 0, right: 0 }
      : {
          center: options.center ?? existing.hp.center,
          left: options.left ?? existing.hp.left,
          right: options.right ?? existing.hp.right,
        },
    notes: options.notes ?? existing.notes,
    ...(options.rotationText === undefined ? {} : { rotationText: options.rotationText }),
  };
  return { id: existing.id, revision: options.revision, report };
}
export function truncate(text, limit = 1900) {
  return text.length > limit
    ? `${text.slice(0, limit - 40)}\n… Open the planner for the full list.`
    : text;
}
