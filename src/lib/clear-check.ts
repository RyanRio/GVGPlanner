// Is a battle's planned rotation expected to clear it? Compares the HP each enemy has left with the damage the runs
// still to come are expected to do. Pure functions (no Supabase); the plan board renders the result.
//
// - A clear needs all three enemies at 0 HP (confirmed by Ryan, 2026-12-23), so each enemy is checked on its own (overkill on one doesn't carry over).
// - A run's damage is teamDamage(): recorded runs first, the team's manual estimate otherwise. Calculated (simulated)
//   estimates are never added in: they stay apart from recorded damage and are only mentioned.
// - Reports can be wrong (another team reported, a run not reported), so an answer that leans on few recorded runs, an
//   earlier challenge or a manual/scaled figure is marked rough.
// - What isn't known is never guessed. If a missing figure could close the gap the answer is "unknown", not "short".
import { activeReport, battleRuleKey, getCell, type BattleAttempt, type BattlePlan, type BattleReport } from "./battle-plan";
import { formatDamage, lastKnownHp, positions, startingHp, summarizeCell, summarizeChallenge, type Position, type RunScore } from "./damage-log";
import {
  damageProfile, fitReason, teamDamage,
  type DamageValue, type EarlierDamage, type TeamTemplate, type TicketCount,
} from "./team-planning";
import type { TypePairEntry } from "./type-pair-catalog";
import type { CalculatedEstimate } from "./simulations-data";
import { savedTeamFor } from "../../shared/damage-chain.mjs";
import type { CatalogPair, GymChallenge } from "../types";

/** Expected damage below this multiple of the HP left is "tight" (the Outlook tab's pace margin). */
export const TIGHT_MARGIN = 1.15;

/** Fewer recorded runs than this and one bad report can swing the average. */
export const SOLID_RUNS = 3;

/** none = nothing planned or reported. */
export type ClearStatus = "cleared" | "none" | "likely" | "tight" | "short" | "unknown";

/** One run still to come. */
export interface ClearRun {
  /** Attempt id (report id for an unplanned run in progress). */
  id: string;
  memberId: string;
  purpose: BattleAttempt["purpose"];
  tickets: number;
  teamName: string | null;
  /** Expected damage; null when there is no figure for this team. */
  damage: DamageValue | null;
  /** Why there is no figure, or why the run counts as 0. */
  note: string;
  /** The run could do more than `damage` says (no figure, or a run already under way), so it can't prove a shortfall. */
  open: boolean;
  /** Simulated damage for this team, battle and ticket count: shown when there is no figure, never counted. */
  calculated: { center: number; side: number } | null;
}

export interface ClearUnit {
  /** HP left now; an upper bound when `stale`. null = unknown. */
  hp: number | null;
  /** The latest run didn't record this enemy's HP. */
  stale: boolean;
  /** Known expected damage from the runs still to come. */
  expected: number;
  /** `expected` is only a minimum. */
  atLeast: boolean;
  /** HP left after the known damage. */
  gap: number;
}

export interface ClearCheck {
  leaderSlot: number;
  circuit: number;
  status: ClearStatus;
  /** Expected damage ÷ HP left for the enemy that limits the clear; null when unknown or nothing is left to beat. */
  coverage: number | null;
  /** The enemy that limits the clear. */
  limiting: Position | null;
  units: Record<Position, ClearUnit>;
  runs: ClearRun[];
  /** Some counted damage rests on thin evidence (see SOLID_RUNS), so one bad report could change the answer. */
  rough: boolean;
  /** What the answer depends on, in words. */
  reasons: string[];
}

export interface ClearCheckInput {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
  scores?: Map<string, RunScore>;
  earlier?: EarlierDamage[];
  calculated?: CalculatedEstimate[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const noHp = (r: BattleReport) => positions.every((p) => r.hp[p] === null);

/** The saved team behind a lineup, or a stand-in so runs with the same pairs still count. */
function teamFor(pairIds: string[], purpose: BattleAttempt["purpose"], templates: TeamTemplate[]): TeamTemplate {
  const saved = savedTeamFor(pairIds, purpose, templates) as TeamTemplate | null;
  if (saved && (saved.purpose === "attack") === (purpose === "attack")) return saved;
  // A team saved for the other kind of run: its recorded runs of this kind count, its manual estimate doesn't.
  return {
    id: saved?.id ?? "", name: saved?.name ?? "", types: saved?.types ?? [], challengeId: null, leaderSlot: null, purpose,
    slots: saved?.slots ?? pairIds.map((pairId) => ({ pairId, alternates: [] })), estimates: {}, notes: "",
  };
}

/** A run to project: a planned attempt, or a hypothetical one that isn't in the plan. */
export type ProjectedAttempt = Pick<BattleAttempt, "purpose" | "tickets" | "team"> & Partial<Pick<BattleAttempt, "id" | "memberId">>;
type Hp = Record<Position, number | null>;

export interface ClearChecker {
  /** A battle of the plan as it stands: HP left after its reports, against its runs still to come. */
  battle(leaderSlot: number, circuit: number): ClearCheck;
  /** Any list of attempts against any HP left (default: the circuit's full HP). Nothing has to be in the plan. */
  project(leaderSlot: number, circuit: number, attempts: ProjectedAttempt[], hp?: Hp): ClearCheck;
}

/** Works out the damage log and team figures once and shares them between battles, so repeated calls are cheap. */
export function clearChecker(input: ClearCheckInput): ClearChecker {
  const { challenge, plan, reports, templates, typeCatalog, catalog, scores, earlier = [], calculated = [] } = input;
  const log = summarizeChallenge(challenge, plan, reports, scores);
  const damageOf = new Map<string, ReturnType<typeof teamDamage>>();

  function clearRun(run: ProjectedAttempt, slot: number, circuit: number): ClearRun {
    const base = { id: run.id ?? "", memberId: run.memberId ?? "", purpose: run.purpose, tickets: run.tickets, calculated: null };
    if (!run.team.length) return { ...base, teamName: null, damage: null, note: "no team chosen", open: true };
    const team = teamFor(run.team, run.purpose, templates);
    const teamName = team.name || null;
    // Only a saved team says which types it is for; without one the rule can't be checked.
    const reason = team.id
      ? fitReason(team, damageProfile(team, typeCatalog, catalog), battleRuleKey(challenge, circuit, slot),
        challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "")
      : "";
    if (reason) return { ...base, teamName, damage: null, note: `counts as 0 under this battle's rule: ${reason}`, open: false };
    const key = `${run.purpose}:${team.id || [...run.team].sort().join(",")}`;
    if (!damageOf.has(key)) damageOf.set(key, teamDamage(team, log, earlier));
    const damage = damageOf.get(key)![run.tickets as TicketCount] ?? null;
    if (damage) return { ...base, teamName, damage, note: "", open: false };
    const simulated = team.id
      ? calculated.find((c) => c.teamId === team.id && c.leaderSlot === slot && c.circuit === circuit && c.tickets === run.tickets)
      : undefined;
    return {
      ...base, teamName, damage: null, note: "no recorded damage or estimate", open: true,
      calculated: simulated ? { center: simulated.center, side: simulated.side } : null,
    };
  }

  /** Compares HP left with the runs still to come. `midRun`: runs under way whose damage so far is already off the HP. */
  function compare(slot: number, circuit: number, attempts: ProjectedAttempt[], hp: Hp, stale: Record<Position, boolean>, midRun: number): ClearCheck {
    const runs = attempts.map((a) => clearRun(a, slot, circuit));
    const units = Object.fromEntries(positions.map((p) => {
      const part = p === "center" ? "center" : "side";
      const expected = runs.reduce((s, r) => s + (r.damage?.[part] ?? 0), 0);
      const left = hp[p];
      const unit: ClearUnit = {
        hp: left, stale: stale[p], expected,
        atLeast: midRun > 0 || runs.some((r) => r.open || r.damage?.atLeast?.[part]),
        gap: left === null ? 0 : Math.max(0, left - expected),
      };
      return [p, unit];
    })) as Record<Position, ClearUnit>;

    const thin = runs.filter((r) => r.damage && (r.damage.source !== "measured" || r.damage.samples < SOLID_RUNS || r.damage.from));
    const result = (status: ClearStatus, reasons: string[] = [], limiting: Position | null = null): ClearCheck => ({
      leaderSlot: slot, circuit, status, limiting, units, runs, reasons, rough: thin.length > 0,
      coverage: limiting && units[limiting].hp ? units[limiting].expected / units[limiting].hp! : null,
    });
    if (positions.some((p) => units[p].hp === null)) return result("unknown", ["The enemies' HP isn't known for this circuit."]);

    const alive = positions.filter((p) => units[p].hp! > 0);
    if (!alive.length) return result("likely", ["Every enemy is at 0 HP; record the clear."]);
    const ratio = (p: Position) => units[p].expected / units[p].hp!;
    const limiting = alive.reduce((worst, p) => (ratio(p) < ratio(worst) ? p : worst));
    const reasons: string[] = [];
    const attacksOpen = runs.filter((r) => r.open && r.purpose === "attack");
    const setupsOpen = runs.filter((r) => r.open && r.purpose === "setup");
    const blocked = runs.filter((r) => !r.damage && !r.open);
    if (attacksOpen.length) reasons.push(`${plural(attacksOpen.length, "attack")} with no damage figure, counted as 0.`);
    if (setupsOpen.length) reasons.push(`${plural(setupsOpen.length, "setup run")} with no damage figure, counted as 0.`);
    if (blocked.length) reasons.push(`${plural(blocked.length, "attack")} can't do damage under this battle's rule.`);
    if (midRun) reasons.push(`${plural(midRun, "run")} still in progress.`);
    if (alive.some((p) => units[p].stale)) reasons.push("The latest run didn't record every enemy's HP, so the HP left is at most what is shown.");
    if (alive.some((p) => runs.some((r) => r.damage?.atLeast?.[p === "center" ? "center" : "side"])))
      reasons.push("Some teams have only killed that enemy, so their damage is a minimum (≥).");
    if (thin.length)
      reasons.push(`Rough: ${plural(thin.length, "run")} without ${SOLID_RUNS} recorded runs of that team and ticket count in this challenge, so one wrong report or estimate could change this.`);
    const from = [...new Set(runs.flatMap((r) => (r.damage?.from ? [r.damage.from] : [])))];
    if (from.length) reasons.push(`Uses runs recorded in ${from.join(", ")}.`);

    const short = alive.filter((p) => units[p].gap > 0);
    if (!short.length) return result(ratio(limiting) < TIGHT_MARGIN ? "tight" : "likely", reasons, limiting);
    // Nothing left to play and not cleared: more runs are needed whatever the exact HP is.
    if (!runs.length && !midRun) return result("short", ["No planned runs are left.", ...reasons], limiting);
    // Setups with no figure don't hide a shortfall (they rarely do much damage); anything else unmeasured might cover it.
    const provenShort = short.some((p) => {
      const part = p === "center" ? "center" : "side";
      return !units[p].stale && !midRun && !attacksOpen.length && !runs.some((r) => r.damage?.atLeast?.[part]);
    });
    return result(provenShort ? "short" : "unknown", reasons, limiting);
  }

  /** Challenges without enemy stats yet can hold 0 as the full HP: that's unknown, not beaten. */
  const known = (circuit: number, hp: Hp): Hp => {
    const full = startingHp(challenge, circuit);
    return { center: full.center ? hp.center : null, left: full.left ? hp.left : null, right: full.right ? hp.right : null };
  };
  const fresh = { center: false, left: false, right: false };

  return {
    project: (slot, circuit, attempts, hp = startingHp(challenge, circuit)) => compare(slot, circuit, attempts, known(circuit, hp), fresh, 0),
    battle(slot, circuit) {
      const summary = summarizeCell(challenge, plan, reports, slot, circuit, scores);
      const attempts = getCell(plan, slot, circuit).attempts;
      if (summary.cleared) return { ...compare(slot, circuit, [], { center: 0, left: 0, right: 0 }, fresh, 0), status: "cleared", reasons: [] };
      const { hp, stale } = lastKnownHp(summary);
      const running = summary.entries.map((e) => e.report).filter((r) => r.status === "in_progress");
      const planned = new Set(attempts.map((a) => a.id));
      const toCome: ProjectedAttempt[] = [];
      for (const a of attempts) {
        const report = activeReport(reports, a.id);
        if (!report) toCome.push(a);
        else if (report.status === "in_progress" && noHp(report))
          toCome.push({ ...report, id: a.id, team: report.team.length ? report.team : a.team });
      }
      for (const r of running) if (!planned.has(r.attemptId) && noHp(r)) toCome.push(r);
      // HP was reported mid-run: that damage is already off the HP left, but the run isn't over.
      const midRun = running.filter((r) => !noHp(r)).length;
      const check = compare(slot, circuit, toCome, known(circuit, hp), stale, midRun);
      return !attempts.length && !summary.entries.length ? { ...check, status: "none", reasons: [] } : check;
    },
  };
}

export const clearStatusLabels: Record<ClearStatus, string> = {
  cleared: "Cleared", none: "", likely: "Likely clears", tight: "Tight", short: "Likely short", unknown: "Can't tell",
};

const unitNames: Record<Position, string> = { center: "center", left: "side", right: "side" };

/** One line for a board cell: "Likely short · 78% of center HP". Empty when there is nothing to say. */
export function clearLabel(check: ClearCheck) {
  if (check.status === "cleared" || check.status === "none") return "";
  const label = clearStatusLabels[check.status];
  if (check.coverage === null || !check.limiting) return check.units.center.hp === null ? `${label} · HP unknown` : label;
  if (!check.runs.length) return `${label} · ${formatDamage(check.units[check.limiting].hp)} ${unitNames[check.limiting]} HP left`;
  if (check.status === "unknown" && !check.coverage) return `${label} · no damage figures`;
  const least = check.units[check.limiting].atLeast ? "≥" : "";
  return `${label} · ${least}${Math.floor(check.coverage * 100)}% of ${unitNames[check.limiting]} HP${check.rough ? " · rough" : ""}`;
}
