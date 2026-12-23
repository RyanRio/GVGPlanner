// Event days for planned attempts, derived from ticket income and circuit order. Shared by the
// planner UI, the Rampardos bot and the agent CLI. Pure: no I/O.
//
// Model (matches src/lib/team-planning.ts):
// - Members get 12 tickets on day 1 and 3 more on each of days 2–7 (30 total).
// - A leader's circuits are played in order; a battle's attempts run in their listed order, and the
//   next circuit opens once the previous one's planned attempts are done (the plan assumes a clear).
// - Reported attempts happened on their report day. An attempt with a day set by hand is played no
//   earlier than that day. Every other attempt gets the earliest day its member can afford it.
// Leaders compete for a member's tickets; within a day the leader on the lowest circuit goes first.
// - With a goal circuit, later circuits are tentative: they are scheduled only after every goal
//   circuit (all leaders), from the day a leader's goal circuits are done, with the tickets left.
// - With availableDays, an attempt only gets a day its member can play. A day set by hand is kept even
//   then (flagged `away`). Members missing from the map can play any day.

const MAX_DAY = 7;
export const ticketsReleased = (day) => (day < 1 ? 0 : 12 + 3 * (Math.min(MAX_DAY, day) - 1));
/** First day by which `total` tickets have been released, or null if never. */
export function dayAffording(total) {
  for (let d = 1; d <= MAX_DAY; d++) if (total <= ticketsReleased(d)) return d;
  return null;
}

/**
 * @param {import('./attempt-schedule.d.mts').ScheduleInput} input
 * @returns {import('./attempt-schedule.d.mts').Schedule}
 */
export function scheduleAttempts(input) {
  const { cells, reports } = input;
  const fromDay = Math.max(1, Math.min(MAX_DAY, input.fromDay ?? 1));
  const active = reports.filter((r) => r.status !== "void");
  const reportOf = new Map(active.map((r) => [r.attemptId, r]));
  const cleared = new Set(active.filter((r) => r.status === "completed" && r.cleared).map((r) => `${r.leaderSlot}:${r.circuit}`));

  // Tickets already spent, by member and day.
  const spentOn = new Map();
  for (const r of active)
    if (r.status === "completed" || r.status === "in_progress") {
      const row = spentOn.get(r.memberId) ?? Array(MAX_DAY + 1).fill(0);
      row[Math.min(MAX_DAY, Math.max(1, r.day))] += r.tickets;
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
          break;
        }
        continue;
      }
      for (const attempt of open) queue.push({ circuit, attempt });
    }
    return queue;
  };

  const unfit = (reason, tentative) => ({ day: null, source: "auto", ...(reason ? { reason } : {}), ...(tentative ? { tentative: true } : {}) });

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
          if (attempt.day && attempt.day > day) continue;
          if (attempt.memberId && used(attempt.memberId, day) + attempt.tickets > ticketsReleased(day)) continue;
          const away = !canPlay(attempt.memberId, day);
          if (away && attempt.day !== day) continue;
          if (attempt.memberId) commit(attempt.memberId, day, attempt.tickets);
          days.set(attempt.id, {
            day,
            source: attempt.day ? "planned" : "auto",
            ...(attempt.day && attempt.day < day ? { late: true } : {}),
            ...(away ? { away: true } : {}),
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
          return { slot: l.slot, through, gate: next ? gateFor(next, day) : null };
        }),
      });
    }
    // Attempts that never fit in the event. If the tickets were there, availability stopped the first one.
    for (const l of group) {
      const next = l.queue[l.position]?.attempt;
      l.noDay = Boolean(next?.memberId) && total(next.memberId) + next.tickets <= ticketsReleased(MAX_DAY);
      for (const q of l.queue.slice(l.position)) if (q.attempt) days.set(q.attempt.id, unfit(l.noDay && (q.attempt === next ? "availability" : "waiting"), tentative));
    }
    return timeline;
  }

  const leaders = slots.map((slot) => ({ slot, queue: queueFor(slot, 1, goal), position: 0, startDay: fromDay, lastDay: fromDay }));
  const timeline = run(leaders, false);

  // Tentative circuits: a leader starts them the day its goal circuits are done, with what's left.
  /** @type {import('./attempt-schedule.d.mts').DayStatus[] | undefined} */
  let tentativeTimeline;
  if (goal < lastCircuit) {
    const stretch = leaders.map((l) => {
      const finished = l.position === l.queue.length;
      const queue = queueFor(l.slot, goal + 1, lastCircuit);
      return { slot: l.slot, queue: finished ? queue : [], position: 0, startDay: l.lastDay, lastDay: l.lastDay, blocked: !finished, goalNoDay: l.noDay, waiting: finished ? [] : queue };
    });
    tentativeTimeline = run(stretch, true);
    for (const l of stretch) for (const q of l.waiting) if (q.attempt) days.set(q.attempt.id, unfit(l.goalNoDay && "waiting", true));
  }

  function gateFor(next, day) {
    const a = next.attempt;
    if (!a) return { circuit: next.circuit, reason: "no-attempts" };
    if (a.day && a.day > day) return { circuit: next.circuit, reason: "planned-day", memberId: a.memberId, tickets: a.tickets, day: a.day };
    if (!a.memberId) return { circuit: next.circuit, reason: "unassigned", tickets: a.tickets };
    const left = ticketsReleased(day) - used(a.memberId, day);
    if (a.tickets <= left && !canPlay(a.memberId, day)) {
      const readyDay = input.availableDays?.get(a.memberId)?.find((d) => d > day) ?? null;
      return { circuit: next.circuit, reason: "availability", memberId: a.memberId, tickets: a.tickets, readyDay };
    }
    const needTotal = total(a.memberId) + a.tickets;
    return { circuit: next.circuit, reason: "tickets", memberId: a.memberId, tickets: a.tickets, available: left, readyDay: needTotal > 30 ? null : dayAffording(used(a.memberId, day) + a.tickets) };
  }

  return tentativeTimeline ? { days, timeline, goalCircuit: goal, tentativeTimeline } : { days, timeline };
}

/** One-line reason a leader can't go further, for UI, bot and CLI. */
export function describeGate(gate, memberLabel = (id) => id) {
  if (!gate) return "plan done";
  const at = `C${gate.circuit}`;
  if (gate.reason === "no-attempts") return `${at}: no attempts planned`;
  if (gate.reason === "goal-first") return `${at}: waits for the goal circuits`;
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
