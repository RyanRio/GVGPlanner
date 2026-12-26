// Damage analytics derived from reported remaining HP. Pure functions (no Supabase).
import type { BattlePlan, BattleReport } from "./battle-plan";
import type { GymChallengeRoundStat } from "../types";
import { savedTeamFor, chainDamage, enemySummary, markTentative, orderCellReports as orderReports, type Tentative } from "../../shared/damage-chain.mjs";
import type { TeamTemplate } from "./team-planning";

export type Position = "center" | "left" | "right";
export const positions: Position[] = ["center", "left", "right"];
type Hp = Record<Position, number | null>;

export interface DamageEntry {
  report: BattleReport;
  /** Damage per position; null when the HP before or after is unknown. */
  damage: Hp;
  /** Sum of known position damage. */
  total: number;
  /** True when all three positions are known, so total/perTicket are exact. */
  complete: boolean;
  /** A clear or an enemy at 0 HP: some of the damage is only a minimum (see killed/exact). */
  lowerBound: boolean;
  /** The enemy went from alive to 0 HP in this run: its damage is only a minimum. */
  killed: Record<Position, boolean>;
  /** The enemy survived the run: its damage is exact. */
  exact: Record<Position, boolean>;
  perTicket: number | null;
  hpAfter: Hp;
  /** Unplanned, or the score and HP drop disagree: shown, but left out of team damage. */
  tentative: Tentative | null;
}

/** What summaries need from a challenge: its HP and points per circuit. */
export type ChallengeStats = { roundStats: Pick<GymChallengeRoundStat, "roundNumber" | "points" | "middleHp" | "sideHp">[] };

export interface CellSummary {
  leaderSlot: number;
  circuit: number;
  cleared: boolean;
  startHp: Hp;
  remaining: Hp;
  remainingTotal: number | null;
  ticketsSpent: number;
  attackPerTicket: number | null;
  /**
   * Estimated attack tickets until the center and both sides are down: each enemy's remaining HP at the damage per attack
   * ticket seen on it so far, for the enemy that takes longest. null when any of them is unknown.
   */
  projectedTickets: number | null;
  entries: DamageEntry[];
}

export interface PlayerDamage {
  memberId: string;
  attempts: number;
  tickets: number;
  damage: number;
  /** Tickets behind attempts whose damage is fully known. */
  measuredTickets: number;
  perTicket: number | null;
  best: DamageEntry | null;
}

const counts = (r: BattleReport) => r.status === "completed" || r.status === "in_progress";

export function startingHp(challenge: ChallengeStats, circuit: number): Hp {
  const stats = statsForCircuit(challenge, circuit);
  return stats
    ? { center: stats.middleHp, left: stats.sideHp, right: stats.sideHp }
    : { center: null, left: null, right: null };
}

/** Reports for one battle in play order: planned rotation order first, then unplanned by time. */
export function orderedCellReports(plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number) {
  const cell = plan.cells.find((c) => c.leaderSlot === slot && c.circuit === circuit);
  return orderReports(cell?.attempts.map((a) => a.id) ?? [], reports, slot, circuit);
}

/**
 * One battle's damage chain. Runs are marked tentative when unplanned (not a plan attempt or an
 * opening-lineup run), when someone marked them uncertain, or when their screenshot score disagrees with the HP drop (needs `scores`).
 * Tentative runs stay in the chain (HP is HP) but are left out of the rates.
 */
export function summarizeCell(
  challenge: ChallengeStats,
  plan: BattlePlan,
  reports: BattleReport[],
  slot: number,
  circuit: number,
  scores?: Map<string, RunScore>,
): CellSummary {
  const startHp = startingHp(challenge, circuit);
  const entries: DamageEntry[] = markTentative(chainDamage(startHp, orderedCellReports(plan, reports, slot, circuit)), {
    plannedIds: new Set(plan.cells.flatMap((c) => c.attempts.map((a) => a.id))),
    opening: plan.strategy?.opening ?? [],
    scores: scores ?? null,
    fullHp: startHp.center === null ? null : startHp,
    points: statsForCircuit(challenge, circuit)?.points ?? null,
  });
  const cleared = entries.some((e) => e.report.cleared);
  const before: Hp = entries.length ? entries[entries.length - 1].hpAfter : { ...startHp };
  const remainingTotal = positions.every((p) => before[p] !== null)
    ? positions.reduce((s, p) => s + before[p]!, 0)
    : null;
  const measured = entries.filter((e) => e.complete && !e.tentative && e.report.purpose === "attack" && e.report.tickets > 0);
  const measuredTickets = measured.reduce((s, e) => s + e.report.tickets, 0);
  const attackPerTicket = measuredTickets ? measured.reduce((s, e) => s + e.total, 0) / measuredTickets : null;
  // A clear needs every enemy at 0 HP, so the enemy that takes longest sets the estimate. Each rate uses only the
  // attacks that enemy survived (a kill caps just that enemy); both sides share one per-side rate.
  const rates = enemySummary(entries.filter((e) => e.report.purpose === "attack"), { perTicket: true });
  const ticketsFor = (p: Position) => {
    if (before[p] === null) return null;
    if (before[p] === 0) return 0;
    const rate = p === "center" ? rates.center : rates.side;
    return rate.value && !rate.atLeast ? Math.ceil(before[p]! / rate.value) : null;
  };
  const needed = positions.map(ticketsFor);
  return {
    leaderSlot: slot,
    circuit,
    cleared,
    startHp,
    remaining: before,
    remainingTotal: cleared ? 0 : remainingTotal,
    ticketsSpent: entries.reduce((s, e) => s + e.report.tickets, 0),
    attackPerTicket,
    projectedTickets: cleared ? 0 : needed.some((n) => n === null) ? null : Math.max(...(needed as number[])),
    entries,
  };
}

/** HP left per enemy; when the latest reports didn't record it, the last known value (an upper bound, `stale`). */
export function lastKnownHp(summary: Pick<CellSummary, "entries" | "startHp" | "remaining">) {
  const hp = { ...summary.remaining };
  const stale: Record<Position, boolean> = { center: false, left: false, right: false };
  for (const p of positions) {
    if (hp[p] !== null) continue;
    const known = [...summary.entries].reverse().find((e) => e.hpAfter[p] !== null);
    hp[p] = known ? known.hpAfter[p] : summary.startHp[p];
    stale[p] = hp[p] !== null;
  }
  return { hp, stale };
}

/** Every battle that has at least one counted report. */
export function summarizeChallenge(challenge: ChallengeStats, plan: BattlePlan, reports: BattleReport[], scores?: Map<string, RunScore>) {
  const keys = [...new Set(reports.filter(counts).map((r) => `${r.leaderSlot}:${r.circuit}`))];
  return keys
    .map((k) => k.split(":").map(Number))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map(([slot, circuit]) => summarizeCell(challenge, plan, reports, slot, circuit, scores));
}

export function playerDamage(cells: CellSummary[]): PlayerDamage[] {
  const byPlayer = new Map<string, PlayerDamage>();
  for (const entry of cells.flatMap((c) => c.entries)) {
    const id = entry.report.memberId;
    const row = byPlayer.get(id) ?? { memberId: id, attempts: 0, tickets: 0, damage: 0, measuredTickets: 0, perTicket: null, best: null };
    row.attempts += 1;
    row.tickets += entry.report.tickets;
    if (entry.complete) {
      row.damage += entry.total;
      row.measuredTickets += entry.report.tickets;
      if (entry.perTicket !== null && (!row.best || entry.perTicket > (row.best.perTicket ?? 0))) row.best = entry;
    }
    byPlayer.set(id, row);
  }
  return [...byPlayer.values()]
    .map((row) => ({ ...row, perTicket: row.measuredTickets ? row.damage / row.measuredTickets : null }))
    .sort((a, b) => (b.perTicket ?? -1) - (a.perTicket ?? -1) || b.damage - a.damage);
}

/** 81_000_000 → "81.0M", 950_000 → "950K". */
export function formatDamage(value: number | null) {
  if (value === null) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(Math.round(value));
}

/** A damage figure that may only be a minimum: "≥10.0M". */
export function formatFloor(value: number | null, atLeast: boolean | undefined) {
  return value === null ? "—" : `${atLeast ? "≥" : ""}${formatDamage(value)}`;
}

/** "1,234,567" → HP; "99%" → that share of full HP; "" → unknown; otherwise undefined (invalid). */
export function parseHpInput(text: string, max: number | null): number | null | undefined {
  const t = text.trim().replace(/[,\s]/g, "");
  if (!t) return null;
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(t);
  if (percent) {
    const p = Number(percent[1]);
    return max && p <= 100 ? Math.round((p / 100) * max) : undefined;
  }
  return /^\d+$/.test(t) ? Number(t) : undefined;
}

/* ---------------- Points ---------------- */

/** Points shown by a results screen, saved with screenshot submissions. */
export type RunScore = { score: number; baseScore: number | null };
export type EntryPoints = { value: number; estimated: boolean } | null;

/**
 * Points for an attempt: the screenshot's score when there is one, otherwise an estimate from
 * damage ÷ the circuit's full HP × its base points (the game scores the share of total HP dealt).
 */
export function entryPoints(challenge: ChallengeStats, entry: DamageEntry, scores: Map<string, RunScore>): EntryPoints {
  const saved = scores.get(entry.report.id);
  if (saved) return { value: saved.score, estimated: false };
  if (!entry.complete) return null;
  const stats = statsForCircuit(challenge, entry.report.circuit);
  const full = startingHp(challenge, entry.report.circuit);
  const fullTotal = positions.reduce((s, p) => s + (full[p] ?? 0), 0);
  if (!stats?.points || !fullTotal) return null;
  return { value: Math.round(Math.min(1, entry.total / fullTotal) * stats.points), estimated: true };
}

function statsForCircuit(challenge: ChallengeStats, circuit: number) {
  return (
    challenge.roundStats.find((r) => r.roundNumber === circuit) ??
    // Datamines list "and onward" tiers once; later circuits reuse the last known stats.
    [...challenge.roundStats].sort((a, b) => b.roundNumber - a.roundNumber).find((r) => r.roundNumber <= circuit) ??
    null
  );
}

/* ---------------- Per team ---------------- */

export interface TeamDamageRow {
  /** Saved team id, or "pairs:<sorted ids>" for a lineup that matches no saved team. */
  key: string;
  team: TeamTemplate | null;
  pairIds: string[];
  purpose: BattleReport["purpose"];
  attempts: number;
  tickets: number;
  damage: number;
  measuredTickets: number;
  /** Total per ticket from runs where no enemy died; else a floor from runs with kills (perTicketAtLeast). */
  perTicket: number | null;
  perTicketAtLeast: boolean;
  /** Center per ticket from runs the center survived (sides may have died); else a floor. */
  centerPerTicket: number | null;
  centerAtLeast: boolean;
  /** Tentative attempts (counted in attempts, left out of the damage figures). */
  tentative: number;
  players: string[];
  best: DamageEntry | null;
}

/** Which team an attempt used: the saved team whose pairs (or alternates) match, else its pair set. */
export function teamKey(report: BattleReport, templates: TeamTemplate[]) {
  const saved = savedTeamFor(report.team, report.purpose, templates);
  return saved ? { key: saved.id, team: saved } : { key: `pairs:${[...report.team].sort().join(",")}`, team: null };
}

/**
 * Damage grouped by team (and purpose), best damage per ticket first. Attempts without a team are left out.
 * Rates use per-enemy exact values (an enemy that died only gives a floor for that enemy); tentative runs are left out.
 */
export function damageByTeam(entries: DamageEntry[], templates: TeamTemplate[]): TeamDamageRow[] {
  const rows = new Map<string, TeamDamageRow & { entries: DamageEntry[] }>();
  for (const entry of entries) {
    if (!entry.report.team.length) continue;
    const { key, team } = teamKey(entry.report, templates);
    const id = `${entry.report.purpose}:${key}`;
    const row = rows.get(id) ?? {
      key, team, pairIds: entry.report.team, purpose: entry.report.purpose,
      attempts: 0, tickets: 0, damage: 0, measuredTickets: 0, perTicket: null, perTicketAtLeast: false,
      centerPerTicket: null, centerAtLeast: false, tentative: 0, players: [], best: null, entries: [],
    };
    row.attempts += 1;
    row.tickets += entry.report.tickets;
    row.entries.push(entry);
    if (!row.players.includes(entry.report.memberId)) row.players.push(entry.report.memberId);
    if (entry.tentative) row.tentative += 1;
    else if (entry.complete) {
      row.damage += entry.total;
      row.measuredTickets += entry.report.tickets;
      if (entry.perTicket !== null && (!row.best || entry.perTicket > (row.best.perTicket ?? 0))) row.best = entry;
    }
    rows.set(id, row);
  }
  return [...rows.values()]
    .map(({ entries: own, ...row }) => {
      const s = enemySummary(own, { perTicket: true });
      return { ...row, perTicket: s.total.value, perTicketAtLeast: s.total.atLeast, centerPerTicket: s.center.value, centerAtLeast: s.center.atLeast };
    })
    .sort((a, b) => Number(a.purpose === "setup") - Number(b.purpose === "setup") || (b.perTicket ?? -1) - (a.perTicket ?? -1) || b.damage - a.damage);
}
