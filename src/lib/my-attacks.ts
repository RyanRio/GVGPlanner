// One player's own attacks still to do, in the order the gym gets to them.
import { goalCircuit, pendingBattleAttempts, type BattleAttempt, type BattlePlan, type BattleReport } from "./battle-plan";

export interface MyAttack {
  leaderSlot: number; circuit: number; attempt: BattleAttempt;
  /** ready: can be played now. waits: an attack planned before it isn't reported yet. closed: its circuit isn't open yet. */
  state: "ready" | "waits" | "closed";
  /** After the goal circuit: only with leftover tickets. */
  tentative: boolean;
}

/** `openCircuit`: the circuit the gym is on; the next one opens once every leader of it is cleared. */
export function myAttacks(plan: BattlePlan, reports: BattleReport[], memberId: string, openCircuit: number): MyAttack[] {
  const reported = new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));
  return pendingBattleAttempts(plan, reports).filter(({ attempt }) => attempt.memberId === memberId).map(({ cell, attempt }) => {
    const before = cell.attempts.slice(0, cell.attempts.findIndex((a) => a.id === attempt.id));
    const state: MyAttack["state"] = cell.circuit > openCircuit ? "closed" : before.some((a) => !reported.has(a.id)) ? "waits" : "ready";
    return { leaderSlot: cell.leaderSlot, circuit: cell.circuit, attempt, state, tentative: cell.circuit > goalCircuit(plan) };
  }).sort((a, b) => Number(b.state === "ready") - Number(a.state === "ready") || a.circuit - b.circuit || a.leaderSlot - b.leaderSlot);
}
