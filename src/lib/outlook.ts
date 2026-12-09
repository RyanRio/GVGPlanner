// Outlook: how the rest of the event plays out from the gym-wide current circuit.
// In-game no leader's C(N+1) opens until every leader's C(N) is beaten, so the lowest uncleared
// circuit across leaders is the gate. Pure functions (no Supabase); the Outlook tab renders them.
import { cellReports, getCell, nextCircuit, pendingBattleAttempts, type BattleAttempt, type BattlePlan, type BattleReport } from "./battle-plan";
import { positions, startingHp, summarizeCell } from "./damage-log";
import type { GymChallenge } from "../types";

export const EVENT_TICKETS = 30;

type Hp = Record<"center" | "left" | "right", number | null>;

export interface OutlookRun {
  id: string;
  memberId: string;
  purpose: "setup" | "attack";
  tickets: number;
  team: string[];
  notes: string;
  /** A counted report exists for this run (done or in progress). */
  reported: boolean;
  inProgress: boolean;
  /** Reported without a planned attempt. */
  unplanned: boolean;
}

export interface OutlookOpenBattle {
  leaderSlot: number;
  circuit: number;
  cleared: boolean;
  startHp: Hp;
  /** HP left; when the latest reports didn't record it, the last known value (an upper bound). */
  remaining: Hp;
  /** Positions whose HP is the last known value rather than the current one. */
  stale: Record<"center" | "left" | "right", boolean>;
  /** Planned runs not reported yet, in rotation order. */
  pending: OutlookRun[];
}

export interface OutlookPace {
  /** Latest cleared circuit with the same rule. */
  circuit: number;
  tickets: number;
  /** Tickets that circuit took, scaled by the HP ratio. */
  expected: number;
}

export interface OutlookLane {
  leaderSlot: number;
  circuit: number;
  runs: OutlookRun[];
  planned: number;
  pace: OutlookPace | null;
}

export interface OutlookMember {
  memberId: string;
  left: number;
  current: number;
  next: number;
  later: number;
  rest: number;
}

export interface Outlook {
  /** Lowest uncleared circuit across leaders; null when every planned circuit is cleared. */
  gate: number | null;
  next: number | null;
  open: OutlookOpenBattle[];
  lanes: OutlookLane[];
  members: OutlookMember[];
  ticketsLeft: number;
  toCloseGate: number;
  onNext: number;
}

const counts = (r: BattleReport) => r.status === "completed" || r.status === "in_progress";
const total = (hp: Hp) => (positions.every((p) => hp[p] !== null) ? positions.reduce((s, p) => s + hp[p]!, 0) : null);

function toRun(a: BattleAttempt, report: BattleReport | undefined): OutlookRun {
  return {
    id: a.id, memberId: a.memberId, purpose: a.purpose, tickets: report?.tickets ?? a.tickets,
    team: report?.team.length ? report.team : a.team, notes: a.notes,
    reported: Boolean(report), inProgress: report?.status === "in_progress", unplanned: false,
  };
}

/** Rotation for one battle: planned attempts (with their reports), then unplanned reports. */
export function battleRuns(plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number): OutlookRun[] {
  const counted = cellReports(reports, slot, circuit).filter(counts);
  const cell = getCell(plan, slot, circuit);
  const planned = cell.attempts.map((a) => toRun(a, counted.find((r) => r.attemptId === a.id)));
  const ids = new Set(cell.attempts.map((a) => a.id));
  const unplanned = counted
    .filter((r) => !ids.has(r.attemptId))
    .map((r) => ({ id: r.id, memberId: r.memberId, purpose: r.purpose, tickets: r.tickets, team: r.team, notes: r.notes,
      reported: true, inProgress: r.status === "in_progress", unplanned: true }));
  return [...planned, ...unplanned];
}

function pace(challenge: GymChallenge, plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number,
  ruleKey: (circuit: number, slot: number) => string): OutlookPace | null {
  const key = ruleKey(circuit, slot);
  const targetHp = total(startingHp(challenge, circuit));
  if (!key || !targetHp) return null;
  for (let c = circuit - 1; c >= 1; c--) {
    if (ruleKey(c, slot) !== key) continue;
    const summary = summarizeCell(challenge, plan, reports, slot, c);
    if (!summary.cleared) continue;
    const hp = total(summary.startHp);
    if (!hp) return null;
    return { circuit: c, tickets: summary.ticketsSpent, expected: (summary.ticketsSpent * targetHp) / hp };
  }
  return null;
}

export function buildOutlook(
  challenge: GymChallenge,
  plan: BattlePlan,
  reports: BattleReport[],
  memberIds: string[],
  ruleKey: (circuit: number, slot: number) => string,
): Outlook {
  const slots = challenge.leaders.map((l) => l.slotNumber);
  const nexts = slots.map((s) => nextCircuit(plan, reports, s));
  const uncleared = nexts.filter((c): c is number => c !== null);
  const gate = uncleared.length ? Math.min(...uncleared) : null;
  const next = gate !== null && gate < plan.circuitCount ? gate + 1 : null;

  const open: OutlookOpenBattle[] = gate === null ? [] : slots.map((slot) => {
    const summary = summarizeCell(challenge, plan, reports, slot, gate);
    const remaining = { ...summary.remaining };
    const stale = { center: false, left: false, right: false };
    for (const p of positions) {
      if (summary.cleared || remaining[p] !== null) continue;
      const known = [...summary.entries].reverse().find((e) => e.hpAfter[p] !== null);
      remaining[p] = known ? known.hpAfter[p] : summary.startHp[p];
      stale[p] = remaining[p] !== null;
    }
    return {
      leaderSlot: slot, circuit: gate, cleared: summary.cleared, startHp: summary.startHp, stale,
      remaining: summary.cleared ? { center: 0, left: 0, right: 0 } : remaining,
      pending: summary.cleared ? [] : battleRuns(plan, reports, slot, gate).filter((r) => !r.reported),
    };
  });

  const lanes: OutlookLane[] = next === null ? [] : slots.map((slot) => {
    const runs = battleRuns(plan, reports, slot, next);
    return { leaderSlot: slot, circuit: next, runs, planned: runs.reduce((s, r) => s + r.tickets, 0),
      pace: pace(challenge, plan, reports, slot, next, ruleKey) };
  });

  const pending = pendingBattleAttempts(plan, reports);
  const ids = [...new Set([...memberIds, ...pending.map((p) => p.attempt.memberId).filter(Boolean)])];
  const members = ids.map((memberId) => {
    const spent = reports.filter((r) => r.memberId === memberId && counts(r)).reduce((s, r) => s + r.tickets, 0);
    const mine = pending.filter((p) => p.attempt.memberId === memberId);
    const sum = (f: (c: number) => boolean) => mine.filter((p) => f(p.cell.circuit)).reduce((s, p) => s + p.attempt.tickets, 0);
    const left = EVENT_TICKETS - spent;
    const current = gate === null ? 0 : sum((c) => c <= gate);
    const nextT = next === null ? 0 : sum((c) => c === next);
    const later = sum((c) => c > (next ?? gate ?? 0) && c > (gate ?? 0));
    return { memberId, left, current, next: nextT, later, rest: left - current - nextT - later };
  });

  return {
    gate, next, open, lanes, members,
    ticketsLeft: members.reduce((s, m) => s + m.left, 0),
    toCloseGate: open.reduce((s, b) => s + b.pending.reduce((t, r) => t + r.tickets, 0), 0),
    onNext: lanes.reduce((s, l) => s + l.runs.filter((r) => !r.reported).reduce((t, r) => t + r.tickets, 0), 0),
  };
}
