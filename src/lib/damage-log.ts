// Damage analytics derived from reported remaining HP. Pure functions (no Supabase).
import type { BattlePlan, BattleReport } from "./battle-plan";
import type { GymChallenge } from "../types";
import { savedTeamFor, chainDamage, orderCellReports as orderReports } from "../../shared/damage-chain.mjs";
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
  /** A clear or a side at 0 HP: the damage is only a minimum of what the team can do. */
  lowerBound: boolean;
  perTicket: number | null;
  hpAfter: Hp;
}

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
   * Estimated attack tickets to clear: the center's remaining HP at the observed center damage per attack ticket (the
   * center limits clears); null when unknown.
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

export function startingHp(challenge: GymChallenge, circuit: number): Hp {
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

export function summarizeCell(
  challenge: GymChallenge,
  plan: BattlePlan,
  reports: BattleReport[],
  slot: number,
  circuit: number,
): CellSummary {
  const startHp = startingHp(challenge, circuit);
  const entries: DamageEntry[] = chainDamage(startHp, orderedCellReports(plan, reports, slot, circuit));
  const cleared = entries.some((e) => e.report.cleared);
  const before: Hp = entries.length ? entries[entries.length - 1].hpAfter : { ...startHp };
  const remainingTotal = positions.every((p) => before[p] !== null)
    ? positions.reduce((s, p) => s + before[p]!, 0)
    : null;
  const measured = entries.filter((e) => e.complete && e.report.purpose === "attack" && e.report.tickets > 0);
  const measuredTickets = measured.reduce((s, e) => s + e.report.tickets, 0);
  const attackPerTicket = measuredTickets ? measured.reduce((s, e) => s + e.total, 0) / measuredTickets : null;
  // Center damage stays valid when a side dies (only a clear caps it), so use every attack with a known center.
  const centerRuns = entries.filter((e) => e.report.purpose === "attack" && e.report.tickets > 0 && !e.report.cleared && e.damage.center !== null);
  const centerTickets = centerRuns.reduce((s, e) => s + e.report.tickets, 0);
  const centerPerTicket = centerTickets ? centerRuns.reduce((s, e) => s + e.damage.center!, 0) / centerTickets : null;
  return {
    leaderSlot: slot,
    circuit,
    cleared,
    startHp,
    remaining: before,
    remainingTotal: cleared ? 0 : remainingTotal,
    ticketsSpent: entries.reduce((s, e) => s + e.report.tickets, 0),
    attackPerTicket,
    projectedTickets:
      cleared ? 0 : before.center !== null && centerPerTicket ? Math.ceil(before.center / centerPerTicket) : null,
    entries,
  };
}

/** Every battle that has at least one counted report. */
export function summarizeChallenge(challenge: GymChallenge, plan: BattlePlan, reports: BattleReport[]) {
  const keys = [...new Set(reports.filter(counts).map((r) => `${r.leaderSlot}:${r.circuit}`))];
  return keys
    .map((k) => k.split(":").map(Number))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .map(([slot, circuit]) => summarizeCell(challenge, plan, reports, slot, circuit));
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
export function entryPoints(challenge: GymChallenge, entry: DamageEntry, scores: Map<string, RunScore>): EntryPoints {
  const saved = scores.get(entry.report.id);
  if (saved) return { value: saved.score, estimated: false };
  if (!entry.complete) return null;
  const stats = statsForCircuit(challenge, entry.report.circuit);
  const full = startingHp(challenge, entry.report.circuit);
  const fullTotal = positions.reduce((s, p) => s + (full[p] ?? 0), 0);
  if (!stats?.points || !fullTotal) return null;
  return { value: Math.round(Math.min(1, entry.total / fullTotal) * stats.points), estimated: true };
}

function statsForCircuit(challenge: GymChallenge, circuit: number) {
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
  perTicket: number | null;
  players: string[];
  best: DamageEntry | null;
}

/** Which team an attempt used: the saved team whose pairs (or alternates) match, else its pair set. */
export function teamKey(report: BattleReport, templates: TeamTemplate[]) {
  const saved = savedTeamFor(report.team, report.purpose, templates);
  return saved ? { key: saved.id, team: saved } : { key: `pairs:${[...report.team].sort().join(",")}`, team: null };
}

/** Damage grouped by team (and purpose), best damage per ticket first. Attempts without a team are left out. */
export function damageByTeam(entries: DamageEntry[], templates: TeamTemplate[]): TeamDamageRow[] {
  const rows = new Map<string, TeamDamageRow>();
  for (const entry of entries) {
    if (!entry.report.team.length) continue;
    const { key, team } = teamKey(entry.report, templates);
    const id = `${entry.report.purpose}:${key}`;
    const row = rows.get(id) ?? {
      key, team, pairIds: entry.report.team, purpose: entry.report.purpose,
      attempts: 0, tickets: 0, damage: 0, measuredTickets: 0, perTicket: null, players: [], best: null,
    };
    row.attempts += 1;
    row.tickets += entry.report.tickets;
    if (!row.players.includes(entry.report.memberId)) row.players.push(entry.report.memberId);
    if (entry.complete) {
      row.damage += entry.total;
      row.measuredTickets += entry.report.tickets;
      if (entry.perTicket !== null && (!row.best || entry.perTicket > (row.best.perTicket ?? 0))) row.best = entry;
    }
    rows.set(id, row);
  }
  return [...rows.values()]
    .map((row) => ({ ...row, perTicket: row.measuredTickets ? row.damage / row.measuredTickets : null }))
    .sort((a, b) => Number(a.purpose === "setup") - Number(b.purpose === "setup") || (b.perTicket ?? -1) - (a.perTicket ?? -1) || b.damage - a.damage);
}
