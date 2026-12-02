import { createHash } from "node:crypto";
import { consumedLineupAttempts } from "../../shared/opening-lineup.mjs";
import { scheduleAttempts } from "../../shared/attempt-schedule.mjs";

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
export function dayFor(workspace, explicit, now = Date.now()) {
  if (explicit !== undefined && explicit !== null) {
    if (!Number.isInteger(explicit) || explicit < 1 || explicit > 7)
      throw new Error("Event day must be 1–7.");
    return explicit;
  }
  const start = workspace.plan.start_at;
  if (!start)
    throw new Error(
      "Choose an event day; the planner has no event reset configured.",
    );
  const day = Math.floor((now - Date.parse(start)) / 86400000) + 1;
  if (day < 1)
    throw new Error(
      "The event has not started. Supply a day only when recording historical/planned work.",
    );
  return Math.min(7, day);
}
export const releasedTickets = (day) => 12 + 3 * (day - 1);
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
 * day the player's tickets allow in circuit order. Open attempts never land before today.
 */
export function workspaceSchedule(workspace, now = Date.now()) {
  let today = 1;
  try {
    today = Math.max(1, dayFor(workspace, undefined, now));
  } catch {
    // No event start yet: schedule from day 1.
  }
  return scheduleAttempts({
    cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, attempts: c.attempts ?? [] })),
    reports: workspace.reports.map((r) => ({
      attemptId: r.attemptId, leaderSlot: r.leader_slot, circuit: r.circuit, memberId: r.memberId,
      tickets: r.tickets, day: r.day, status: r.status, cleared: r.cleared,
    })),
    circuitCount: workspace.plan?.circuit_count ?? undefined,
    fromDay: today,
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
  return {
    received: releasedTickets(day),
    spent,
    available: releasedTickets(day) - spent,
    scheduled,
    unscheduled,
    total:
      actual.reduce((s, r) => s + r.tickets, 0) +
      pending.reduce((s, { attempt: a }) => s + a.tickets, 0),
  };
}
export function mappedMember(context, userId) {
  return context.links.find((link) => link.userId === userId)?.memberId;
}
export function resolveMember(context, actorUserId, targetUserId) {
  const id = mappedMember(context, targetUserId || actorUserId);
  if (!id)
    throw new Error(
      "This Discord user is not linked. Ask an officer to use /gvg link.",
    );
  return id;
}
export function selectedAttempt(
  workspace,
  memberId,
  { attemptId, leader, circuit } = {},
) {
  const candidates = workspace.cells.flatMap((cell) =>
    cell.attempts.map((attempt) => ({ cell, attempt })),
  );
  if (attemptId) {
    const selected = candidates.find(({ attempt }) => attempt.id === attemptId);
    if (!selected) throw new Error("Attempt not found in the current plan.");
    return selected;
  }
  const matching = pendingAttempts(workspace, memberId).filter(
    ({ cell }) =>
      (!leader || cell.leader_slot === leader) &&
      (!circuit || cell.circuit === circuit),
  );
  if (matching.length !== 1)
    throw new Error(
      matching.length
        ? "Several attempts match. Use /gvg next and provide the exact attempt ID."
        : "No matching pending attempt. Use unplanned=true with leader and circuit for unexpected work.",
    );
  return matching[0];
}
export function buildReport({
  context,
  workspace,
  actorUserId,
  interactionId,
  command,
  options,
  now,
}) {
  const memberId = resolveMember(context, actorUserId, options.player);
  if (!context.actor.officer && memberId !== context.actor.memberId)
    throw new Error("Only officers may report for another player.");
  const day = dayFor(workspace, options.day, now);
  let selected;
  if (!options.unplanned)
    selected = selectedAttempt(workspace, memberId, options);
  else if (!options.leader || !options.circuit)
    throw new Error("Unplanned work needs both leader and circuit.");
  if (selected && selected.attempt.memberId !== memberId)
    throw new Error(
      "The attempt belongs to another player. Choose the assigned player explicitly.",
    );
  const prior =
    selected &&
    workspace.reports.find((r) => r.attemptId === selected.attempt.id);
  if (prior && prior.status !== "void" && prior.status !== "in_progress")
    throw new Error(
      "This attempt already has a result. Use /gvg correct with its report ID and revision.",
    );
  const status =
    command === "start" ? "in_progress" : options.status || "completed";
  const cleared = Boolean(options.cleared);
  if (cleared && status !== "completed")
    throw new Error("Only a completed report may clear the leader.");
  const tickets = ["skipped", "void"].includes(status)
    ? 0
    : (options.tickets ?? selected?.attempt.tickets);
  if (
    !Number.isInteger(tickets) ||
    tickets < 0 ||
    tickets > 3 ||
    (!["skipped", "void"].includes(status) && tickets === 0)
  )
    throw new Error(
      "Actual ticket cost must be 1–3, or zero for skipped/void.",
    );
  const report = {
    attemptId:
      selected?.attempt.id ??
      stableUuid(`${context.challenge.id}:${interactionId}:attempt`),
    leaderSlot: selected?.cell.leader_slot ?? options.leader,
    circuit: selected?.cell.circuit ?? options.circuit,
    memberId,
    purpose: selected?.attempt.purpose ?? options.purpose ?? "attack",
    tickets,
    day,
    team: selected?.attempt.team ?? [],
    status,
    cleared,
    hp: cleared
      ? { center: 0, left: 0, right: 0 }
      : {
          center: options.center ?? null,
          left: options.left ?? null,
          right: options.right ?? null,
        },
    notes: options.notes ?? "",
  };
  return {
    id:
      prior?.id ??
      stableUuid(`${context.challenge.id}:${interactionId}:report`),
    revision: prior?.revision ?? 0,
    report,
  };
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
    team: existing.team,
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
  };
  return { id: existing.id, revision: options.revision, report };
}
export function truncate(text, limit = 1900) {
  return text.length > limit
    ? `${text.slice(0, limit - 40)}\n… Open the planner for the full list.`
    : text;
}
