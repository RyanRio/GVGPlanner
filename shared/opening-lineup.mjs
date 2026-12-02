// Opening lineup: the early circuits a fixed crew handles as a group effort (e.g. C1–C3 on
// day 1, or one player's off-type runs on chosen C4–C6 battles). Shared by the planner's
// cascade and the Rampardos bot. Plain JS so both can import it.
//
// A step covers every (leader, circuit) pair in leaderSlots × circuits (no leaderSlots = all
// leaders). Steps are ordered: on a cell covered by several steps, the earlier step's crew goes
// first and the next step's crew takes over once they can't continue.

/** Does this step cover the battle? */
export function stepCovers(step, leaderSlot, circuit) {
  return (step.circuits ?? []).includes(circuit) && (!(step.leaderSlots ?? []).length || step.leaderSlots.includes(leaderSlot));
}

/** Steps covering a battle, in lineup order. */
export function stepsForCell(steps, leaderSlot, circuit) {
  return (steps ?? []).filter((s) => stepCovers(s, leaderSlot, circuit));
}

/** Is the member in this step's crew? */
export const inCrew = (step, memberId) => (step.crew ?? []).some((c) => c.memberId === memberId);

/** Short label: "C1 · all leaders" / "C4 · Lt. Surge". */
export function stepLabel(step, leaderName = (slot) => `Leader ${slot}`) {
  const circuits = [...(step.circuits ?? [])].sort((a, b) => a - b);
  const range = circuits.length > 1 && circuits.every((c, i) => i === 0 || c === circuits[i - 1] + 1)
    ? `C${circuits[0]}–C${circuits[circuits.length - 1]}`
    : circuits.map((c) => `C${c}`).join(", ");
  const where = (step.leaderSlots ?? []).length ? step.leaderSlots.map(leaderName).join(" + ") : "all leaders";
  return `${step.name ? `${step.name}: ` : ""}${range} · ${where}`;
}

/**
 * Group work: a crew member's run on any battle of their step counts toward their planned
 * lineup attempts, whichever leader the plan put them on. Returns the planned attempt ids that
 * such runs used up (they are no longer pending).
 *
 * cells: [{ leaderSlot, circuit, attempts: [{ id, memberId }] }]
 * reports: [{ attemptId, memberId, leaderSlot, circuit, status }]
 */
export function consumedLineupAttempts(steps, cells, reports) {
  const consumed = new Set();
  const live = (reports ?? []).filter((r) => r.status === "completed" || r.status === "in_progress");
  const reportedIds = new Set((reports ?? []).filter((r) => r.status !== "void").map((r) => r.attemptId));
  const planned = [];
  for (const cell of cells ?? [])
    for (const attempt of cell.attempts ?? []) planned.push({ cell, attempt });
  const plannedIds = new Set(planned.map((p) => p.attempt.id));
  for (const step of steps ?? []) {
    for (const { memberId } of step.crew ?? []) {
      // Their runs in this step that aren't one of the plan's own attempts.
      const extra = live.filter((r) => r.memberId === memberId && !plannedIds.has(r.attemptId) && stepCovers(step, r.leaderSlot, r.circuit));
      if (!extra.length) continue;
      const open = planned
        .filter(({ cell, attempt }) => attempt.memberId === memberId && stepCovers(step, cell.leaderSlot, cell.circuit)
          && !reportedIds.has(attempt.id) && !consumed.has(attempt.id))
        .sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leaderSlot - b.cell.leaderSlot);
      for (const run of extra) {
        const sameCell = open.findIndex(({ cell }) => cell.leaderSlot === run.leaderSlot && cell.circuit === run.circuit);
        const pick = sameCell >= 0 ? sameCell : 0;
        if (!open.length) break;
        consumed.add(open[pick].attempt.id);
        open.splice(pick, 1);
      }
    }
  }
  return consumed;
}
