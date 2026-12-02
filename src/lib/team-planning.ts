// Teams & Cascade planning. Pure functions (no Supabase) so they can be unit tested.
//
// Event model (confirmed with the gym, 2026-11-30):
// - Eight leaders run in parallel. Within a leader, circuit N+1 opens only after circuit N is cleared.
// - Each battle has a center and two side opponents with their own HP. HP and debuffs/rebuff/break
//   carry over between members' attempts on the same circuit.
// - Points (datamine tier points) are earned when a leader's circuit is cleared.
// - Each member receives 12 tickets on day 1 and 3 more on days 2–7 (30 total); an attempt costs 1–3.
// - "Normal or supereffective only" (No. 5: C7+) is the only rule that excludes off-type teams.
//
// A team is just up to three pairs. What it can be used for is derived from those pairs.
import type { BattleAttempt, BattlePlan, BattleReport } from "./battle-plan";
import { battleRuleKey, getCell, nextCircuit, replaceCell, ticketsReleased } from "./battle-plan";
import type { CatalogPair, GymChallenge, ImportedMember, ImportedPair } from "../types";
import { isGeneralistSection, type TypePairEntry } from "./type-pair-catalog";
import { summarizeCell, summarizeChallenge, type CellSummary } from "./damage-log";
import { stepsForCell, type OpeningStep } from "../../shared/opening-lineup.mjs";

/** Legacy single-type label for teams that apply to every leader (stored in the old `type` column). */
export const OFF_TYPE = "Off-type";
export type TeamPurpose = "attack" | "setup" | "cheer";
export type TicketCount = 1 | 2 | 3;
/** Damage to the center opponent and to each side opponent in one attempt. */
export type UnitDamage = { center: number; side: number };

export interface TeamSlot {
  pairId: string;
  alternates: string[];
}
export interface TeamTemplate {
  id: string;
  name: string;
  /**
   * Weakness types the team is for; empty = every leader. An attack team for every leader is an
   * off-type team (no super-effective-only circuits); setup/cheer teams for one type usually carry
   * that type's Arc Suit rebuff.
   */
  types: string[];
  challengeId: string | null;
  leaderSlot: number | null;
  purpose: TeamPurpose;
  slots: TeamSlot[];
  estimates: Partial<Record<TicketCount, UnitDamage>>;
  notes: string;
  updatedAt?: string;
}

/* ---------------- Types ---------------- */

export const forAllTypes = (team: Pick<TeamTemplate, "types">) => team.types.length === 0;
/** Does the team list this weakness type (not counting "all types")? */
export const hitsType = (team: Pick<TeamTemplate, "types">, weaknessType: string) =>
  team.types.some((t) => t.toLowerCase() === weaknessType.toLowerCase());
/** Usable against a leader with this weakness: listed, or for all types. */
export const coversType = (team: Pick<TeamTemplate, "types">, weaknessType: string) => forAllTypes(team) || hitsType(team, weaknessType);
export const typesLabel = (team: Pick<TeamTemplate, "types">) => (forAllTypes(team) ? "All types" : team.types.join(" / "));
/** Value for the legacy `type` column: the one type, else OFF_TYPE. */
export const legacyType = (types: string[]) => (types.length === 1 ? types[0] : OFF_TYPE);
/** Normalise user input ("fire", "all", "off-type") to catalog type names; [] = all types. */
export function normaliseTypes(input: string[], known: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of input.map((s) => s.trim()).filter(Boolean)) {
    if (/^(all|any|off-?type|off)$/i.test(raw)) return [];
    const match = known.find((k) => k.toLowerCase() === raw.toLowerCase());
    if (!match) throw new Error(`Unknown type "${raw}". Use a Pokémon type, a comma list, or "all".`);
    if (!out.includes(match)) out.push(match);
  }
  return out;
}

/* ---------------- Rules ---------------- */

export type RuleTag = "physical_only" | "special_only" | "status_required" | "gauge_penalty" | "supereffective_only";
export const ruleTagLabels: Record<RuleTag, string> = {
  physical_only: "Physical only",
  special_only: "Special only",
  status_required: "Status required",
  gauge_penalty: "Move gauge penalty",
  supereffective_only: "Super-effective only",
};

/** Restrictions a battle rule imposes, parsed from datamine text. "No rules" → []. */
export function ruleTags(rule: string): RuleTag[] {
  const text = rule.toLowerCase();
  const tags: RuleTag[] = [];
  if (/zero special damage/.test(text)) tags.push("physical_only");
  if (/zero physical damage/.test(text)) tags.push("special_only");
  if (/zero damage when unaffected/.test(text)) tags.push("status_required");
  if (/move gauge max\s*-/.test(text)) tags.push("gauge_penalty");
  if (/normal or supereffective only|zero damage when not super effective/.test(text)) tags.push("supereffective_only");
  return tags;
}

/** unknown = no pair is classified as a damage dealer; such teams are not blocked, just flagged. */
export type DamageProfile = { physical: boolean; special: boolean; unknown?: boolean };

/**
 * Which damage kinds a team deals, from its pairs: the Pair Catalog category for the team's
 * type wins (it knows e.g. that a Sprint pair attacks physically); otherwise the pair's role.
 */
export function damageProfile(team: Pick<TeamTemplate, "slots" | "types">, typeCatalog: TypePairEntry[], catalog: Map<string, CatalogPair>): DamageProfile {
  const profile = { physical: false, special: false };
  for (const slot of team.slots) {
    for (const id of [slot.pairId, ...slot.alternates]) {
      const entries = typeCatalog.filter((e) => e.pairId === id && (forAllTypes(team) || team.types.includes(e.usefulType) || isGeneralistSection(e.usefulType)));
      const categories = entries.map((e) => e.damageCategory);
      const role = catalog.get(id)?.roleLabel ?? "";
      if (categories.some((c) => c === "physical" || c === "both") || (!categories.length && /strike \(physical\)|^multi/i.test(role))) profile.physical = true;
      if (categories.some((c) => c === "special" || c === "both") || (!categories.length && /strike \(special\)|^multi/i.test(role))) profile.special = true;
    }
  }
  return profile.physical || profile.special ? profile : { ...profile, unknown: true };
}

/**
 * Can this team be used on a battle with this rule? Support runs (setup/cheer) always fit.
 * Status-required and move-gauge circuits are assumed fine: the setup run applies status
 * and the gauge penalty slows a team down rather than blocking it.
 */
export function teamFitsBattle(team: Pick<TeamTemplate, "types" | "purpose">, profile: DamageProfile, rule: string, weaknessType: string) {
  if (team.purpose !== "attack") return true;
  const tags = ruleTags(rule);
  if (tags.includes("supereffective_only") && !hitsType(team, weaknessType)) return false;
  if (profile.unknown) return true;
  if (tags.includes("physical_only") && !profile.physical) return false;
  if (tags.includes("special_only") && !profile.special) return false;
  return true;
}

/** Why a team can't be used on a rule, for the UI. */
export function fitReason(team: Pick<TeamTemplate, "types" | "purpose">, profile: DamageProfile, rule: string, weaknessType: string) {
  const tags = ruleTags(rule);
  if (team.purpose !== "attack") return "";
  if (tags.includes("supereffective_only") && !hitsType(team, weaknessType)) return "off-type: not super effective";
  if (profile.unknown) return "";
  if (tags.includes("physical_only") && !profile.physical) return "no physical damage dealer";
  if (tags.includes("special_only") && !profile.special) return "no special damage dealer";
  return "";
}

/**
 * Damage multiplier a rule grants teams that hit super-effectively, e.g.
 * "ally supereffective power ↑5" = +50% (No. 5, Extra Battle 4 onward).
 * Estimates and measured averages are kept as no-boost baselines.
 */
export const SUPEREFFECTIVE_BOOST = 1.5;
export function ruleDamageMultiplier(team: Pick<TeamTemplate, "types">, rule: string, weaknessType: string) {
  return /supereffective power/i.test(rule) && hitsType(team, weaknessType) ? SUPEREFFECTIVE_BOOST : 1;
}

/** Teams usable against one leader: teams for its weakness type or all types, and teams pinned to it. */
export function teamsForLeader(templates: TeamTemplate[], challenge: GymChallenge, slot: number) {
  const leader = challenge.leaders.find((l) => l.slotNumber === slot);
  if (!leader) return [];
  return templates.filter((t) =>
    t.challengeId
      ? t.challengeId === challenge.id && t.leaderSlot === slot
      : coversType(t, leader.weaknessType),
  );
}

/* ---------------- Roster fielding ---------------- */

/** SyncPairsTracker value: level|image|star|fav|roleEX|grid. Level index 0–9 → move level 1–10. */
export function moveLevel(pair: Pick<ImportedPair, "rawValue" | "syncLevel">) {
  const index = Number.parseInt(String(pair.rawValue ?? "").split("|")[0] ?? "", 10);
  return Number.isInteger(index) && index >= 0 && index <= 9 ? index + 1 : pair.syncLevel;
}
export function hasExRole(pair: Pick<ImportedPair, "rawValue">) {
  return String(pair.rawValue ?? "").split("|")[4] === "1";
}
/** Compact build label like the gym sheets: "5EXR", "10R", "3EX", "1". */
export function buildLabel(pair: Pick<ImportedPair, "rawValue" | "syncLevel" | "isEx">) {
  return `${moveLevel(pair)}${pair.isEx ? "EX" : ""}${hasExRole(pair) ? "R" : ""}`;
}

export type SlotFit = { slot: number; pairId: string | null; build: string; ok: boolean };
export type Fielding = { status: "full" | "partial" | "none"; pairIds: string[]; slots: SlotFit[]; missing: number };

/** A member fields a team when they own every pair (or an alternate). Builds are shown, not required. */
export function fieldTeam(team: Pick<TeamTemplate, "slots">, member: ImportedMember): Fielding {
  const used = new Set<string>();
  const slots = team.slots.map((slot, index) => {
    const id = [slot.pairId, ...slot.alternates].find((p) => !used.has(p) && member.pairs.some((x) => x.pairId === p));
    if (id) used.add(id);
    const owned = id ? member.pairs.find((x) => x.pairId === id) : undefined;
    return { slot: index, pairId: id ?? null, build: owned ? buildLabel(owned) : "", ok: Boolean(id) };
  });
  const missing = slots.filter((s) => !s.ok).length;
  return {
    status: missing === 0 ? "full" : missing === 1 && slots.length > 1 ? "partial" : "none",
    pairIds: slots.map((s) => s.pairId).filter((id): id is string => Boolean(id)),
    slots,
    missing,
  };
}

/* ---------------- Damage values: estimate + actuals ---------------- */

export type DamageValue = UnitDamage & { source: "measured" | "estimate" | "scaled"; samples: number };
export type TeamDamage = Partial<Record<TicketCount, DamageValue>>;

/** A report used this team when every slot is covered by its primary pair or an alternate. */
export function reportMatchesTeam(team: Pick<TeamTemplate, "slots">, reportTeam: string[]) {
  if (reportTeam.length !== team.slots.length) return false;
  const remaining = new Set(reportTeam);
  for (const slot of team.slots) {
    const hit = [slot.pairId, ...slot.alternates].find((id) => remaining.has(id));
    if (!hit) return false;
    remaining.delete(hit);
  }
  return true;
}

/** Fill 1/2/3-ticket values linearly from a per-ticket rate. */
export function linearEstimates(perTicket: UnitDamage): Record<TicketCount, UnitDamage> {
  const r = (n: number) => Math.round(n);
  return {
    1: { center: r(perTicket.center), side: r(perTicket.side) },
    2: { center: r(perTicket.center * 2), side: r(perTicket.side * 2) },
    3: { center: r(perTicket.center * 3), side: r(perTicket.side * 3) },
  };
}

/**
 * Measured averages from the Damage Log (center, and the mean of the two sides) override estimates
 * for the same ticket count. Missing counts scale linearly from the best known one ("scaled").
 * multiplierOf(slot, circuit) normalises boosted runs back to a no-boost baseline.
 */
export function teamDamage(
  team: TeamTemplate,
  cells: CellSummary[],
  multiplierOf: (leaderSlot: number, circuit: number) => number = () => 1,
): TeamDamage {
  const result: TeamDamage = {};
  for (const t of [1, 2, 3] as TicketCount[]) {
    const samples = cells.flatMap((c) =>
      c.entries
        .filter((e) => e.complete && e.report.tickets === t && e.report.purpose === (team.purpose === "attack" ? "attack" : "setup") && reportMatchesTeam(team, e.report.team))
        .map((e) => {
          const m = multiplierOf(c.leaderSlot, c.circuit);
          return { center: e.damage.center! / m, side: (e.damage.left! + e.damage.right!) / 2 / m };
        }),
    );
    if (samples.length)
      result[t] = {
        center: samples.reduce((s, x) => s + x.center, 0) / samples.length,
        side: samples.reduce((s, x) => s + x.side, 0) / samples.length,
        source: "measured",
        samples: samples.length,
      };
    else if (team.estimates[t] && (team.estimates[t]!.center > 0 || team.estimates[t]!.side > 0))
      result[t] = { ...team.estimates[t]!, source: "estimate", samples: 0 };
  }
  const known = ([3, 2, 1] as TicketCount[]).find((t) => result[t]);
  if (known)
    for (const t of [1, 2, 3] as TicketCount[])
      if (!result[t]) result[t] = { center: (result[known]!.center * t) / known, side: (result[known]!.side * t) / known, source: "scaled", samples: 0 };
  return result;
}

/* ---------------- Cascade simulation ---------------- */

type Hp = { center: number; left: number; right: number };
export type CascadePurpose = TeamPurpose;
export interface CascadeAttempt {
  leaderSlot: number;
  circuit: number;
  day: number;
  memberId: string;
  teamId: string;
  teamName: string;
  purpose: CascadePurpose;
  tickets: number;
  pairIds: string[];
  expected: UnitDamage;
  expectedDamage: number; // total dealt this attempt (capped by remaining HP)
  damageSource: DamageValue["source"] | "none" | "lineup";
  /** Name of the opening-lineup step this attempt belongs to. */
  lineup?: string;
}
export interface CascadeClear { leaderSlot: number; circuit: number; day: number; points: number }
export interface LeaderOutcome {
  leaderSlot: number;
  startCircuit: number | null;
  circuit: number | null; // first uncleared circuit at the end
  remaining: number;
  remainingUnits: Hp;
  cleared: number;
  stall: string;
}
export interface CascadeResult {
  attempts: CascadeAttempt[];
  clears: CascadeClear[];
  leaders: LeaderOutcome[];
  players: { memberId: string; spentBefore: number; planned: number; left: number }[];
  points: number;
  issues: string[];
}
export interface CascadeOptions {
  startDay: number;
  maxCircuit: number;
  leaderSlots?: number[];
  excludedMemberIds?: string[];
  allocationBonus?: number;
}

const CLEAR_BONUS = 0.25;
function stats(challenge: GymChallenge, circuit: number) {
  return (
    challenge.roundStats.find((r) => r.roundNumber === circuit) ??
    [...challenge.roundStats].sort((a, b) => b.roundNumber - a.roundNumber).find((r) => r.roundNumber <= circuit)
  );
}
export function unitHp(challenge: GymChallenge, circuit: number): Hp {
  const s = stats(challenge, circuit);
  return s ? { center: s.middleHp, left: s.sideHp, right: s.sideHp } : { center: 0, left: 0, right: 0 };
}
const total = (hp: Hp) => hp.center + hp.left + hp.right;
const dealtTo = (hp: Hp, dmg: UnitDamage): Hp => ({
  center: Math.min(hp.center, dmg.center),
  left: Math.min(hp.left, dmg.side),
  right: Math.min(hp.right, dmg.side),
});
const clears = (hp: Hp, dmg: UnitDamage) => dmg.center >= hp.center - 0.5 && dmg.side >= Math.max(hp.left, hp.right) - 0.5;

export function runCascade(input: {
  challenge: GymChallenge;
  plan: BattlePlan;
  reports: BattleReport[];
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
  options: CascadeOptions;
}): CascadeResult {
  const { challenge, plan, reports, members, templates, typeCatalog, catalog, options } = input;
  const issues: string[] = [];
  const excluded = new Set(options.excludedMemberIds ?? []);
  const roster = members.filter((m) => !excluded.has(m.id));
  const slots = (options.leaderSlots ?? challenge.leaders.map((l) => l.slotNumber)).filter((s) => challenge.leaders.some((l) => l.slotNumber === s));
  const weakness = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";
  const cells = summarizeChallenge(challenge, plan, reports);
  const profiles = new Map(templates.map((t) => [t.id, damageProfile(t, typeCatalog, catalog)]));
  const damage = new Map(
    templates.map((t) => [t.id, teamDamage(t, cells, (s, c) => ruleDamageMultiplier(t, battleRuleKey(challenge, c, s), weakness(s)))]),
  );
  const fielding = new Map<string, Fielding>();
  const key = (teamId: string, memberId: string) => `${teamId}:${memberId}`;
  for (const t of templates) for (const m of roster) fielding.set(key(t.id, m.id), fieldTeam(t, m));
  const allocated = new Set((plan.strategy?.allocations ?? []).filter((a) => !a.conditional).map((a) => `${a.leaderSlot}:${a.memberId}`));
  const bonus = options.allocationBonus ?? 0.15;

  const spentBefore = new Map<string, number>();
  for (const r of reports)
    if (r.status === "completed" || r.status === "in_progress") spentBefore.set(r.memberId, (spentBefore.get(r.memberId) ?? 0) + r.tickets);
  const planned = new Map<string, number>();
  type LeaderState = { slot: number; startCircuit: number | null; circuit: number | null; hp: Hp; cleared: number };
  const leaders: LeaderState[] = slots.map((slot) => {
    const circuit = nextCircuit(plan, reports, slot);
    if (circuit === null || circuit > options.maxCircuit) return { slot, startCircuit: circuit, circuit: null, hp: { center: 0, left: 0, right: 0 }, cleared: 0 };
    const full = unitHp(challenge, circuit);
    const rem = summarizeCell(challenge, plan, reports, slot, circuit).remaining;
    return {
      slot,
      startCircuit: circuit,
      circuit,
      hp: { center: rem.center ?? full.center, left: rem.left ?? full.left, right: rem.right ?? full.right },
      cleared: 0,
    };
  });

  const attempts: CascadeAttempt[] = [];
  const clearList: CascadeClear[] = [];
  let points = 0;
  const available = (memberId: string, day: number) => ticketsReleased(day) - (spentBefore.get(memberId) ?? 0) - (planned.get(memberId) ?? 0);

  // Opening lineup: fixed crews own their steps' battles (see shared/opening-lineup.mjs).
  const opening: OpeningStep[] = (plan.strategy?.opening ?? []).filter((st) => st.circuits.length && st.crew.length);
  const teamById = new Map(templates.map((t) => [t.id, t]));
  const leaderBySlot = new Map(leaders.map((l) => [l.slot, l]));
  const stepOpen = (st: OpeningStep) =>
    (st.leaderSlots.length ? st.leaderSlots : slots).some((slot) => {
      const l = leaderBySlot.get(slot);
      return Boolean(l && l.circuit !== null && l.circuit <= Math.max(...st.circuits));
    });
  /** Crew of a step that still has battles ahead only plays inside their steps. */
  const committed = () => {
    const out = new Map<string, OpeningStep[]>();
    for (const st of opening) if (stepOpen(st)) for (const c of st.crew) out.set(c.memberId, [...(out.get(c.memberId) ?? []), st]);
    return out;
  };
  const trustedWarned = new Set<string>();
  const stepTickets = new Map<string, number>();

  type Candidate = { score: number; leader: LeaderState; team: TeamTemplate; memberId: string; tickets: TicketCount; value: DamageValue | (UnitDamage & { source: "lineup"; samples: 0 }); dealt: Hp; pairIds: string[]; lineup?: OpeningStep };

  /** Best run for one member with one team on a leader's current battle (or null). */
  function evaluate(leader: LeaderState, team: TeamTemplate, memberId: string, day: number, ticketsPerClear: number | null): Omit<Candidate, "score" | "pairIds" | "lineup"> & { base: number } | null {
    const circuit = leader.circuit!;
    const rule = battleRuleKey(challenge, circuit, leader.slot);
    if (team.purpose !== "attack" || !teamFitsBattle(team, profiles.get(team.id)!, rule, weakness(leader.slot))) return null;
    const fullTotal = total(unitHp(challenge, circuit)) || 1;
    const pts = stats(challenge, circuit)?.points ?? 0;
    const own = available(memberId, day);
    const base = damage.get(team.id) ?? {};
    if (!base[1] && !base[2] && !base[3]) {
      // No damage data: an opening step may say one run of N tickets clears.
      if (!ticketsPerClear || ticketsPerClear > own) return null;
      const tickets = ticketsPerClear as TicketCount;
      const dealt = { ...leader.hp };
      return { leader, team, memberId, tickets, value: { center: leader.hp.center, side: Math.max(leader.hp.left, leader.hp.right), source: "lineup", samples: 0 }, dealt, base: ((total(dealt) / fullTotal) * pts) / tickets * (1 + CLEAR_BONUS) };
    }
    const m = ruleDamageMultiplier(team, rule, weakness(leader.slot));
    const counts = ([1, 2, 3] as TicketCount[]).filter((t) => t <= own && base[t]);
    if (!counts.length) return null;
    const scaled = (t: TicketCount) => ({ center: base[t]!.center * m, side: base[t]!.side * m });
    const tickets = counts.find((t) => clears(leader.hp, scaled(t))) ?? counts[counts.length - 1];
    const dmg = scaled(tickets);
    const dealt = dealtTo(leader.hp, dmg);
    let score = ((total(dealt) / fullTotal) * pts) / tickets;
    if (clears(leader.hp, dmg)) score *= 1 + CLEAR_BONUS;
    return { leader, team, memberId, tickets, value: { ...base[tickets]!, ...dmg }, dealt, base: score };
  }

  /** Crew candidates for the first step on this battle whose crew can still play it. */
  function lineupCandidates(leader: LeaderState, cellSteps: OpeningStep[], day: number): Candidate[] {
    for (const st of cellSteps) {
      const index = opening.indexOf(st);
      if (st.day && st.day > day) {
        // Crew plays later: the battle waits for them unless others may help.
        return [];
      }
      const found: Candidate[] = [];
      st.crew.forEach((crew, crewIndex) => {
        const member = roster.find((m) => m.id === crew.memberId);
        if (!member) return;
        const listed = crew.teamIds.map((id) => teamById.get(id)).filter((t): t is TeamTemplate => Boolean(t));
        const teams = listed.length
          ? listed
          : teamsForLeader(templates, challenge, leader.slot).filter((t) => fielding.get(key(t.id, member.id))?.status === "full");
        let best: Candidate | null = null;
        for (const team of teams) {
          const run = evaluate(leader, team, member.id, day, st.ticketsPerClear);
          if (!run) continue;
          const fit = fielding.get(key(team.id, member.id)) ?? fieldTeam(team, member);
          const pairIds = fit.status === "full" ? fit.pairIds : team.slots.map((x) => x.pairId);
          // Earlier steps first; within a step, spread runs across the crew, then crew order.
          const score = 1e9 * (opening.length - index) - 1e4 * (stepTickets.get(`${st.id}:${member.id}`) ?? 0) - 10 * crewIndex + run.base / 1e6;
          if (!best || score > best.score) best = { ...run, score, pairIds, lineup: st };
        }
        if (best) found.push(best);
      });
      if (found.length) return found;
    }
    return [];
  }

  for (let day = Math.max(1, options.startDay); day <= 7; day++) {
    for (let guard = 0; guard < 2000; guard++) {
      let best: Candidate | null = null;
      const busy = committed();
      for (const leader of leaders) {
        if (leader.circuit === null) continue;
        const cellSteps = stepsForCell(opening, leader.slot, leader.circuit);
        if (cellSteps.length) {
          const crew = lineupCandidates(leader, cellSteps, day);
          for (const c of crew) if (c.score > (best?.score ?? 0)) best = c;
          // The crew owns this battle; others only help once no crew member can continue.
          if (crew.length || !cellSteps.some((st) => st.othersHelp)) continue;
        }
        for (const team of teamsForLeader(templates, challenge, leader.slot)) {
          for (const member of roster) {
            if (busy.has(member.id)) continue;
            if (fielding.get(key(team.id, member.id))!.status !== "full") continue;
            const run = evaluate(leader, team, member.id, day, null);
            if (!run) continue;
            let score = run.base;
            if (allocated.has(`${leader.slot}:${member.id}`)) score *= 1 + bonus;
            if (score > (best?.score ?? 0))
              best = { ...run, score, pairIds: fielding.get(key(team.id, member.id))!.pairIds };
          }
        }
      }
      if (!best) break;
      const { leader, team, memberId, tickets, value, dealt, pairIds, lineup } = best;
      const circuit = leader.circuit!;
      planned.set(memberId, (planned.get(memberId) ?? 0) + tickets);
      if (lineup) {
        stepTickets.set(`${lineup.id}:${memberId}`, (stepTickets.get(`${lineup.id}:${memberId}`) ?? 0) + tickets);
        const member = roster.find((m) => m.id === memberId);
        const warnKey = `${team.id}:${memberId}`;
        if (member && fieldTeam(team, member).status !== "full" && !trustedWarned.has(warnKey)) {
          trustedWarned.add(warnKey);
          issues.push(`${member.displayName} is lined up with "${team.name}" but their imported roster is missing some of its pairs; planned anyway.`);
        }
      }
      attempts.push({
        leaderSlot: leader.slot, circuit, day, memberId, teamId: team.id, teamName: team.name, purpose: "attack", tickets,
        pairIds, expected: { center: value.center, side: value.side },
        expectedDamage: total(dealt), damageSource: value.source, lineup: lineup?.name || undefined,
      });
      leader.hp = { center: leader.hp.center - dealt.center, left: leader.hp.left - dealt.left, right: leader.hp.right - dealt.right };
      if (total(leader.hp) <= 1.5) {
        const pts = stats(challenge, circuit)?.points ?? 0;
        points += pts;
        clearList.push({ leaderSlot: leader.slot, circuit, day, points: pts });
        leader.cleared += 1;
        if (circuit + 1 > options.maxCircuit) leader.circuit = null;
        else {
          leader.circuit = circuit + 1;
          leader.hp = unitHp(challenge, circuit + 1);
        }
      }
    }
  }

  const outcomes: LeaderOutcome[] = leaders.map((leader) => {
    let stall = "";
    const lineupSteps = leader.circuit !== null ? stepsForCell(opening, leader.slot, leader.circuit) : [];
    if (leader.circuit !== null && lineupSteps.length && !lineupSteps.some((st) => st.othersHelp)) {
      const name = challenge.leaders.find((l) => l.slotNumber === leader.slot)?.leaderName ?? `Leader ${leader.slot}`;
      const crew = [...new Set(lineupSteps.flatMap((st) => st.crew.map((c) => members.find((m) => m.id === c.memberId)?.displayName ?? c.memberId)))];
      stall = `Lineup crew (${crew.join(", ")}) can't continue`;
      issues.push(`${name} C${leader.circuit}: lineup crew ${crew.join(", ")} is out of tickets or has no usable team (set tickets per clear or add damage estimates).`);
    } else if (leader.circuit !== null) {
      const rule = battleRuleKey(challenge, leader.circuit, leader.slot);
      const teams = teamsForLeader(templates, challenge, leader.slot).filter((t) => t.purpose === "attack");
      const fitting = teams.filter((t) => teamFitsBattle(t, profiles.get(t.id)!, rule, weakness(leader.slot)));
      const valued = fitting.filter((t) => Object.keys(damage.get(t.id) ?? {}).length);
      const fielded = valued.filter((t) => roster.some((m) => fielding.get(key(t.id, m.id))!.status === "full"));
      const name = challenge.leaders.find((l) => l.slotNumber === leader.slot)?.leaderName ?? `Leader ${leader.slot}`;
      if (!teams.length) stall = "No teams for this leader yet";
      else if (!fitting.length) stall = `No team fits "${rule}"`;
      else if (!valued.length) stall = "Fitting teams have no damage estimate";
      else if (!fielded.length) stall = "Nobody can field a fitting team";
      else stall = "Out of tickets";
      if (stall !== "Out of tickets") issues.push(`${name} C${leader.circuit}: ${stall.toLowerCase()}.`);
    }
    return {
      leaderSlot: leader.slot, startCircuit: leader.startCircuit, circuit: leader.circuit,
      remaining: Math.max(0, total(leader.hp)), remainingUnits: leader.hp, cleared: leader.cleared, stall,
    };
  });

  return {
    attempts,
    clears: clearList,
    leaders: outcomes,
    players: roster
      .map((m) => ({
        memberId: m.id,
        spentBefore: spentBefore.get(m.id) ?? 0,
        planned: planned.get(m.id) ?? 0,
        left: ticketsReleased(7) - (spentBefore.get(m.id) ?? 0) - (planned.get(m.id) ?? 0),
      }))
      .sort((a, b) => b.planned - a.planned || a.memberId.localeCompare(b.memberId)),
    points,
    issues,
  };
}

/* ---------------- Apply to the Battle Plan draft ---------------- */

export interface ApplyResult {
  plan: BattlePlan;
  changed: string[];
  skippedOverridden: string[];
}

/**
 * Writes cascade attempts into plan cells. Reported attempts (and everything before the last
 * reported one) stay exactly in place; unreported attempts after them are replaced.
 * Manually overridden cells are skipped unless includeOverridden.
 */
export function applyCascade(
  plan: BattlePlan,
  reports: BattleReport[],
  result: Pick<CascadeResult, "attempts">,
  options: { includeOverridden?: boolean; newId?: () => string; formatDamage?: (n: number) => string } = {},
): ApplyResult {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const fmt = options.formatDamage ?? ((n: number) => `${(n / 1e6).toFixed(1)}M`);
  const reported = new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));
  const groups = new Map<string, CascadeAttempt[]>();
  for (const a of result.attempts) {
    const k = `${a.leaderSlot}:${a.circuit}`;
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  let next = plan;
  const changed: string[] = [];
  const skippedOverridden: string[] = [];
  for (const [k, list] of groups) {
    const [slot, circuit] = k.split(":").map(Number);
    const cell = getCell(next, slot, circuit);
    if (cell.overridden && !options.includeOverridden) {
      skippedOverridden.push(k);
      continue;
    }
    const lastReported = cell.attempts.reduce((last, a, i) => (reported.has(a.id) ? i : last), -1);
    const kept = cell.attempts.slice(0, lastReported + 1);
    const generated: BattleAttempt[] = list.map((a) => ({
      id: newId(),
      memberId: a.memberId,
      purpose: a.purpose === "attack" ? "attack" : "setup",
      tickets: a.tickets,
      day: a.day,
      team: a.pairIds,
      notes: `${a.purpose === "cheer" ? "Cheer: " : ""}${a.teamName}${a.lineup ? ` · lineup: ${a.lineup}` : a.expected ? ` · est ${fmt(a.expected.center)} center / ${fmt(a.expected.side)} sides` : ""} [cascade]`,
    }));
    next = replaceCell(next, { ...cell, overridden: false, attempts: [...kept, ...generated].slice(0, 30) });
    changed.push(k);
  }
  return { plan: next, changed, skippedOverridden };
}
