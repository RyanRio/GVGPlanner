// Builds the day's battle rotation as Discord-ready text. Shared by the planner UI
// ("Copy Discord post") and the Rampardos bot ("/gvg plan"). Pure: no I/O.

import { isStalled } from "./attempt-schedule.mjs";

const LIMIT = 1900; // Discord's hard limit is 2000 characters per message.

/**
 * @param {import('./discord-plan-post.d.mts').PlanPostInput} input
 * @returns {import('./discord-plan-post.d.mts').PlanPost}
 */
export function buildPlanPost(input) {
  const { challengeName, leaders, cells, reports, memberLabel } = input;
  // day: one event day, or null for every day. circuits: optional { from, to } range (inclusive).
  const day = input.day ?? null;
  const from = input.circuits?.from ?? 1;
  const to = input.circuits?.to ?? Infinity;
  const ranged = Boolean(input.circuits);
  const ruleFor = input.ruleFor ?? (() => "");
  // Teams are listed by their pairs. Notes that only repeat a team's name are dropped.
  const pairLabel = input.pairLabel ?? ((id) => id);
  const teamNames = new Set((input.teamNames ?? []).map((n) => n.trim().toLowerCase()));
  // teamNotes: the saved team's own notes (order, sync timing…), shown under the attempt.
  const teamNotes = input.teamNotes ?? (() => "");
  // playOf: what to play or to leave on the enemies, shown under the attempt.
  const playOf = input.playOf ?? (() => "");
  // Day an attempt is played: the scheduled (automatic) day when given, else the day set by hand.
  const dayOf = input.dayOf ?? ((attempt) => attempt.day ?? null);
  // memberIds: only these players' attempts (e.g. "mine"). leaderSlots: only these leaders (e.g. a leader channel).
  const only = input.memberIds ? new Set(input.memberIds) : null;
  const leaderOnly = input.leaderSlots ? new Set(input.leaderSlots) : null;
  const reported = new Set(
    reports.filter((r) => r.status !== "void").map((r) => r.attemptId),
  );
  const cleared = new Set(
    reports
      .filter((r) => r.status === "completed" && r.cleared)
      .map((r) => `${r.leaderSlot}:${r.circuit}`),
  );
  const leaderBySlot = new Map(leaders.map((l) => [l.slot, l]));
  const groups = [];
  for (const cell of [...cells].sort((a, b) => a.circuit - b.circuit || a.leaderSlot - b.leaderSlot)) {
    if (cleared.has(`${cell.leaderSlot}:${cell.circuit}`)) continue;
    if (cell.circuit < from || cell.circuit > to) continue;
    if (leaderOnly && !leaderOnly.has(cell.leaderSlot)) continue;
    const todays = cell.attempts
      .map((attempt, index) => ({ attempt, index }))
      .filter(({ attempt }) => (day === null || dayOf(attempt) === day) && !reported.has(attempt.id) && (!only || only.has(attempt.memberId)));
    // Stalled battles (runs reported, not cleared, nothing left planned) show on any day's post,
    // so the missing attack gets planned. Not in one player's own view.
    const runs = reports.filter((r) => r.leaderSlot === cell.leaderSlot && r.circuit === cell.circuit && r.status !== "void");
    const stalled = !only && isStalled(cell.attempts, runs) ? runs.length : 0;
    if (todays.length || stalled) groups.push({ cell, todays, stalled });
  }

  const memberIds = new Set();
  let tickets = 0;
  const range = !ranged ? "" : to === Infinity ? `C${from}+` : from === to ? `C${from}` : `C${from}–C${to}`;
  const scope = [day !== null ? `Day ${day}` : "", range].filter(Boolean).join(" · ");
  const forWhom = only && input.memberIds.length === 1 ? ` for ${memberLabel(input.memberIds[0])}` : "";
  const forLeader = leaderOnly && leaderOnly.size === 1 ? ` · ${leaderBySlot.get([...leaderOnly][0])?.name ?? "leader"}` : "";
  const lines = [`**${challengeName} — ${scope || "Full"} plan${forLeader}${forWhom}**`];
  let circuit = null;
  for (const { cell, todays, stalled } of groups) {
    if (cell.circuit !== circuit) {
      circuit = cell.circuit;
      lines.push("", `__Circuit ${circuit}__`);
    }
    const leader = leaderBySlot.get(cell.leaderSlot);
    const rule = ruleFor(cell.leaderSlot, cell.circuit);
    lines.push(
      `**${leader?.name ?? `Leader ${cell.leaderSlot}`}**${leader?.weakness ? ` (${leader.weakness} weak)` : ""}${rule ? ` · ${rule}` : ""}`,
    );
    if (cell.notes?.trim()) lines.push(`> ${oneLine(cell.notes)}`);
    if (stalled) lines.push(`⚠️ _Not cleared — ${stalled} run${stalled === 1 ? "" : "s"} reported, no attempts left planned. Needs another attack._`);
    for (const { attempt, index } of todays) {
      if (attempt.memberId) memberIds.add(attempt.memberId);
      tickets += attempt.tickets;
      const who = attempt.memberId ? memberLabel(attempt.memberId) : "_unassigned_";
      const team = (attempt.team ?? []).map(pairLabel).join(" / ");
      const notes = attempt.notes?.trim() ?? "";
      const note = notes && !(team && teamNames.has(notes.toLowerCase())) ? ` — ${oneLine(notes)}` : "";
      lines.push(
        `${index + 1}. ${attempt.purpose === "setup" ? "Setup" : "Attack"} · ${who} · ${attempt.tickets}t${day === null ? ` · ${dayOf(attempt) ? `day ${dayOf(attempt)}` : "unscheduled"}` : ""}${team ? ` · ${team}` : ""}${note}`,
      );
      const play = playOf(attempt, cell);
      if (play) lines.push(`   ▸ ${oneLine(play, 300)}`);
      const extra = String(teamNotes(attempt) ?? "").trim();
      if (extra && !notes.toLowerCase().includes(extra.toLowerCase())) lines.push(`   ↳ _${oneLine(extra, 300)}_`);
    }
  }
  const attemptCount = groups.reduce((s, g) => s + g.todays.length, 0);
  const stalledCount = groups.filter((g) => g.stalled).length;
  const stalledNote = stalledCount ? ` ${stalledCount} battle${stalledCount === 1 ? " needs" : "s need"} another attack.` : "";
  if (!attemptCount) lines.push("", `_No open attempts are scheduled${day !== null ? " for this day" : ""}${range ? ` in ${range}` : ""}.${stalledNote}_`);
  else
    lines.push(
      "",
      `_${attemptCount} attempt${attemptCount === 1 ? "" : "s"} · ${tickets} ticket${tickets === 1 ? "" : "s"}.${stalledNote} Report results with /gvg run._`,
    );
  const attemptIds = groups.flatMap((g) => g.todays.map(({ attempt }) => attempt.id));
  return { chunks: chunk(lines), memberIds: [...memberIds], attemptIds, attemptCount, stalledCount, tickets };
}

function oneLine(text, max = 160) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}…` : flat;
}

/** Split on line boundaries so no message exceeds the Discord limit. */
export function chunk(lines, limit = LIMIT) {
  const chunks = [];
  let current = "";
  for (const raw of lines) {
    const line = raw.length > limit ? `${raw.slice(0, limit - 1)}…` : raw;
    const next = current ? `${current}\n${line}` : line;
    if (next.length > limit) {
      chunks.push(current);
      current = line;
    } else current = next;
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}
