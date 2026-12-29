// Event days for planned attempts, derived from tickets, availability, a daily attack limit and
// circuit order. Shared by the planner UI, the Rampardos bot and the agent CLI. Pure: no I/O.
//
// Model (matches src/lib/team-planning.ts):
// - `rules` (shared/ticket-rules.mjs) says when tickets arrive: 12 on day 1 and 3 more on each of days
//   2–7, or all 30 on day 1.
// - A leader's circuits are played in order; a battle's attempts run in their listed order, and the
//   next circuit opens once the previous one's planned attempts are done (the plan assumes a clear).
// - Circuits open gym-wide, as in the game: no leader's circuit starts until every leader's earlier
//   planned circuits are done. Battles with nothing planned don't hold up other leaders, so a half-made
//   plan still gets days.
// - Reported attempts happened on their report day. An attempt with a day set by hand is played no
//   earlier than that day. Every other attempt gets the earliest day its member can afford it.
// Leaders compete for a member's tickets; within a day the leader on the lowest circuit goes first.
// - With a goal circuit, later circuits are tentative: they are scheduled only after every goal
//   circuit (all leaders), from the day the last goal circuit is done, with the tickets left.
// - With a daily limit (rules.attacksPerDay, or the member's own), a member gets at most that many attempts on one day, runs already reported
//   that day included. A day set by hand is kept even then (flagged `overLimit`).
// - With availableDays, an attempt only gets a day its member can play. A day set by hand is kept even
//   then (flagged `away`). Members missing from the map can play any day.
import { attackLimit, dayAffording, EVENT_DAYS as MAX_DAY, EVENT_TICKETS, ticketsReleased } from "./ticket-rules.mjs";

/**
 * @param {import('./attempt-schedule.d.mts').ScheduleInput} input
 * @returns {import('./attempt-schedule.d.mts').Schedule}
 */
export function scheduleAttempts(input) {
  const { cells, reports } = input;
  const { release } = input.rules;
  const fromDay = Math.max(1, Math.min(MAX_DAY, input.fromDay ?? 1));
  const active = reports.filter((r) => r.status !== "void");
  const reportOf = new Map(active.map((r) => [r.attemptId, r]));
  const cleared = new Set(active.filter((r) => r.status === "completed" && r.cleared).map((r) => `${r.leaderSlot}:${r.circuit}`));

  // Tickets already spent, by member and day; and attacks made or placed, by member and day.
  const spentOn = new Map();
  const attacks = new Map();
  const attacksOn = (m, d) => attacks.get(m)?.[d] ?? 0;
  const addAttack = (m, d) => {
    const row = attacks.get(m) ?? Array(MAX_DAY + 1).fill(0);
    row[d] += 1;
    attacks.set(m, row);
  };
  for (const r of active)
    if (r.status === "completed" || r.status === "in_progress") {
      const row = spentOn.get(r.memberId) ?? Array(MAX_DAY + 1).fill(0);
      const day = Math.min(MAX_DAY, Math.max(1, r.day));
      row[day] += r.tickets;
      addAttack(r.memberId, day);
      spentOn.set(r.memberId, row);
    }
  // used(m, d): tickets the member has committed through day d (reports + attempts scheduled so far).
  const committed = new Map();
  const used = (m, d) => {
    const spent = spentOn.get(m) ?? [];
    const sched = committed.get(m) ?? [];
    let sum = 0;
    for (let i = 1; i <= d; i++) sum += (spent[i] ?? 0) + (sched[i] ?? 0);
    return sum;
  };
  const total = (m) => used(m, MAX_DAY);
  const commit = (m, d, t) => {
    const row = committed.get(m) ?? Array(MAX_DAY + 1).fill(0);
    row[d] += t;
    committed.set(m, row);
    addAttack(m, d);
  };
  const atLimit = (m, d) => {
    const limit = m ? attackLimit(input.rules, m) : null;
    return limit !== null && attacksOn(m, d) >= limit;
  };

  const canPlay = (m, d) => !m || (input.availableDays?.get(m)?.includes(d) ?? true);

  // Per leader: its planned battles in circuit order, as a queue of open attempts.
  const slots = [...new Set(input.leaderSlots ?? cells.map((c) => c.leaderSlot))].sort((a, b) => a - b);
  const lastCircuit = input.circuitCount ?? Math.max(0, ...cells.map((c) => c.circuit));
  // Circuits after the goal are tentative: they only get tickets left once a leader's goal is planned through.
  const goal = Math.min(lastCircuit, input.goalCircuit ?? lastCircuit);
  const cellOf = new Map(cells.map((c) => [`${c.leaderSlot}:${c.circuit}`, c]));
  /** @type {Map<string, import('./attempt-schedule.d.mts').ScheduledDay>} */
  const days = new Map();
  for (const cell of cells)
    for (const a of cell.attempts) {
      const r = reportOf.get(a.id);
      if (r) days.set(a.id, { day: r.day, source: "reported", ...(cell.circuit > goal ? { tentative: true } : {}) });
    }
  const unfit = (reason, tentative) => ({ day: null, source: "auto", ...(reason ? { reason } : {}), ...(tentative ? { tentative: true } : {}) });
  const queueFor = (slot, from, to) => {
    const queue = [];
    for (let circuit = from; circuit <= to; circuit++) {
      if (cleared.has(`${slot}:${circuit}`)) continue;
      const cell = cellOf.get(`${slot}:${circuit}`);
      const open = (cell?.attempts ?? []).filter((a) => !reportOf.has(a.id));
      // A battle with no open attempts and no clear: stop here unless it has reports (in progress).
      if (!open.length) {
        const reported = (cell?.attempts ?? []).some((a) => reportOf.has(a.id));
        if (!reported) {
          queue.push({ circuit, attempt: null });
          // What is planned after the gap has to wait for a plan there. A day set by hand keeps standing.
          for (const later of cells) if (later.leaderSlot === slot && later.circuit > circuit && later.circuit <= to)
            for (const a of later.attempts) if (!reportOf.has(a.id) && !a.day) days.set(a.id, unfit("unplanned", circuit > goal));
          break;
        }
        continue;
      }
      for (const attempt of open) queue.push({ circuit, attempt });
    }
    return queue;
  };

  /** Another leader still has planned work on an earlier circuit. */
  const heldUp = (group, l) =>
    group.some((o) => o !== l && o.queue[o.position]?.attempt && o.queue[o.position].circuit < l.queue[l.position].circuit);

  /** Places queued attempts day by day; returns each day's progress. */
  function run(group, tentative) {
    /** @type {import('./attempt-schedule.d.mts').DayStatus[]} */
    const timeline = [];
    for (let day = fromDay; day <= MAX_DAY; day++) {
      let progressed = true;
      while (progressed) {
        progressed = false;
        const order = group
          .filter((l) => day >= l.startDay && l.position < l.queue.length && l.queue[l.position].attempt)
          .sort((a, b) => a.queue[a.position].circuit - b.queue[b.position].circuit || a.slot - b.slot);
        for (const l of order) {
          const { attempt } = l.queue[l.position];
          if (heldUp(group, l)) continue;
          if (attempt.day && attempt.day > day) continue;
          if (attempt.memberId && used(attempt.memberId, day) + attempt.tickets > ticketsReleased(day, release)) continue;
          const away = !canPlay(attempt.memberId, day);
          if (away && attempt.day !== day) continue;
          const overLimit = atLimit(attempt.memberId, day);
          if (overLimit && attempt.day !== day) {
            l.limited = attempt.id;
            continue;
          }
          if (attempt.memberId) commit(attempt.memberId, day, attempt.tickets);
          days.set(attempt.id, {
            day,
            source: attempt.day ? "planned" : "auto",
            ...(attempt.day && attempt.day < day ? { late: true } : {}),
            ...(away ? { away: true } : {}),
            ...(overLimit ? { overLimit: true } : {}),
            ...(tentative ? { tentative: true } : {}),
          });
          l.position += 1;
          l.lastDay = day;
          progressed = true;
        }
      }
      timeline.push({
        day,
        leaders: group.map((l) => {
          if (l.blocked) return { slot: l.slot, through: null, gate: { circuit: goal + 1, reason: "goal-first" } };
          const done = l.queue.slice(0, l.position);
          const next = l.queue[l.position];
          // Last circuit whose planned attempts are all done by the end of this day.
          let through = next ? next.circuit - 1 : done.length ? done[done.length - 1].circuit : null;
          if (tentative && through !== null && through <= goal) through = null; // no tentative circuit done yet
          return { slot: l.slot, through, gate: !next ? null : next.attempt && heldUp(group, l) ? { circuit: next.circuit, reason: "other-leaders" } : gateFor(next, day) };
        }),
      });
    }
    // Attempts that never fit in the event. If the tickets were there, another leader, the daily limit
    // or availability stopped the first one.
    for (const l of group) {
      const next = l.queue[l.position]?.attempt;
      const held = Boolean(next) && heldUp(group, l);
      l.noDay = held || (Boolean(next?.memberId) && total(next.memberId) + next.tickets <= ticketsReleased(MAX_DAY, release));
      const why = held ? "waiting" : next && l.limited === next.id ? "limit" : "availability";
      for (const q of l.queue.slice(l.position)) if (q.attempt) days.set(q.attempt.id, unfit(l.noDay && (q.attempt === next ? why : "waiting"), tentative));
    }
    return timeline;
  }

  const leaders = slots.map((slot) => ({ slot, queue: queueFor(slot, 1, goal), position: 0, startDay: fromDay, lastDay: fromDay }));
  const timeline = run(leaders, false);

  // Tentative circuits start the day every leader's planned goal work is done, with what's left.
  /** @type {import('./attempt-schedule.d.mts').DayStatus[] | undefined} */
  let tentativeTimeline;
  if (goal < lastCircuit) {
    const stuck = leaders.filter((l) => l.queue[l.position]?.attempt);
    const goalDay = Math.max(...leaders.map((l) => l.lastDay));
    const stretch = leaders.map((l) => {
      const finished = l.position === l.queue.length && !stuck.length;
      const queue = queueFor(l.slot, goal + 1, lastCircuit);
      return { slot: l.slot, queue: finished ? queue : [], position: 0, startDay: goalDay, lastDay: l.lastDay, blocked: !finished, gap: l.queue.some((q) => !q.attempt), goalNoDay: l.noDay || stuck.some((s) => s.noDay), waiting: finished ? [] : queue };
    });
    tentativeTimeline = run(stretch, true);
    for (const l of stretch) for (const q of l.waiting) if (q.attempt) days.set(q.attempt.id, unfit(l.goalNoDay ? "waiting" : l.gap && "unplanned", true));
  }

  function gateFor(next, day) {
    const a = next.attempt;
    if (!a) return { circuit: next.circuit, reason: "no-attempts" };
    if (a.day && a.day > day) return { circuit: next.circuit, reason: "planned-day", memberId: a.memberId, tickets: a.tickets, day: a.day };
    if (!a.memberId) return { circuit: next.circuit, reason: "unassigned", tickets: a.tickets };
    const left = ticketsReleased(day, release) - used(a.memberId, day);
    if (a.tickets <= left && !canPlay(a.memberId, day)) {
      const readyDay = input.availableDays?.get(a.memberId)?.find((d) => d > day) ?? null;
      return { circuit: next.circuit, reason: "availability", memberId: a.memberId, tickets: a.tickets, readyDay };
    }
    if (a.tickets <= left && atLimit(a.memberId, day)) return { circuit: next.circuit, reason: "limit", memberId: a.memberId, tickets: a.tickets, limit: attackLimit(input.rules, a.memberId) };
    const needTotal = total(a.memberId) + a.tickets;
    return { circuit: next.circuit, reason: "tickets", memberId: a.memberId, tickets: a.tickets, available: left, readyDay: needTotal > EVENT_TICKETS ? null : dayAffording(used(a.memberId, day) + a.tickets, release) };
  }

  return tentativeTimeline ? { days, timeline, goalCircuit: goal, tentativeTimeline } : { days, timeline };
}

/** One-line reason a leader can't go further, for UI, bot and CLI. */
export function describeGate(gate, memberLabel = (id) => id) {
  if (!gate) return "plan done";
  const at = `C${gate.circuit}`;
  if (gate.reason === "no-attempts") return `${at}: no attempts planned`;
  if (gate.reason === "goal-first") return `${at}: waits for the goal circuits`;
  if (gate.reason === "other-leaders") return `${at}: opens once every leader's earlier circuits are done`;
  if (gate.reason === "limit") return `${at}: ${memberLabel(gate.memberId)} has their ${gate.limit} attack${gate.limit === 1 ? "" : "s"} for the day`;
  if (gate.reason === "unassigned") return `${at}: ${gate.tickets}t attempt has no player`;
  if (gate.reason === "planned-day") return `${at}: ${memberLabel(gate.memberId)} is set for day ${gate.day}`;
  if (gate.reason === "availability")
    return `${at}: ${memberLabel(gate.memberId)} isn't available` + (gate.readyDay ? ` (next on day ${gate.readyDay})` : " on any day left");
  return `${at}: ${memberLabel(gate.memberId)} needs ${gate.tickets}t, has ${Math.max(0, gate.available)}` +
    (gate.readyDay ? ` (enough on day ${gate.readyDay})` : " (over 30 for the event)");
}

/** Why an attempt has no day, for UI, bot and CLI. */
export function describeUnfit(scheduled) {
  if (scheduled?.reason === "availability") return "no day the player is available";
  if (scheduled?.reason === "limit") return "no day left within the daily attack limit";
  if (scheduled?.reason === "unplanned") return "an earlier circuit of this leader has nothing planned";
  if (scheduled?.reason === "waiting") return "waits for an attempt with no available day";
  return "doesn't fit in tickets";
}

/**
 * A battle that has had runs but isn't cleared, with every planned attempt used up: it needs
 * another attack that isn't planned yet. `reports` are this battle's reports (any status).
 * @param {{ id: string }[]} attempts
 * @param {{ attemptId: string, status: string, cleared: boolean }[]} reports
 */
export function isStalled(attempts, reports) {
  const active = reports.filter((r) => r.status !== "void");
  if (!active.length) return false;
  if (active.some((r) => r.status === "completed" && r.cleared)) return false;
  if (active.some((r) => r.status === "in_progress")) return false;
  const used = new Set(active.map((r) => r.attemptId));
  return attempts.every((a) => used.has(a.id));
}
