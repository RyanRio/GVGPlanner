// Team library planning: rule fit, fielding and damage values. Pure functions (no Supabase) so they can be unit tested.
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
import type { CatalogPair, GymChallenge, ImportedMember, ImportedPair } from "../types";
import { isGeneralistSection, type TypePairEntry } from "./type-pair-catalog";
import type { CellSummary } from "./damage-log";
import { reportMatchesTeam as sharedReportMatchesTeam } from "../../shared/damage-chain.mjs";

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

export type DamageValue = UnitDamage & { source: "measured" | "estimate" | "scaled"; samples: number; scaling?: "fitted" | "linear" };
export type TeamDamage = Partial<Record<TicketCount, DamageValue>>;

/** A report used this team when every slot is covered by its primary pair or an alternate. */
export function reportMatchesTeam(team: Pick<TeamTemplate, "slots">, reportTeam: string[]) {
  return sharedReportMatchesTeam(team, reportTeam);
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
 * Damage ratio between ticket counts, fitted from teams with measured runs at both counts (median over teams, needs
 * ≥3 teams); damage does not grow linearly with tickets (a short 1-ticket run rarely reaches the sync move).
 */
export function fittedTicketRatios(cells: CellSummary[]): Partial<Record<`${TicketCount}/${TicketCount}`, number>> {
  const byTeam = new Map<string, Partial<Record<TicketCount, number[]>>>();
  for (const e of cells.flatMap((c) => c.entries)) {
    if (!e.complete || e.lowerBound || e.report.purpose !== "attack" || !e.report.team?.length || !e.report.tickets) continue;
    const key = [...e.report.team].sort().join(",");
    const row = byTeam.get(key) ?? {};
    (row[e.report.tickets as TicketCount] ??= []).push(e.total);
    byTeam.set(key, row);
  }
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };
  const out: Partial<Record<`${TicketCount}/${TicketCount}`, number>> = {};
  for (const a of [1, 2, 3] as TicketCount[]) for (const b of [1, 2, 3] as TicketCount[]) {
    if (a === b) continue;
    const ratios = [...byTeam.values()].filter((r) => r[a]?.length && r[b]?.length).map((r) => mean(r[a]!) / mean(r[b]!));
    if (ratios.length >= 3) out[`${a}/${b}`] = median(ratios);
  }
  return out;
}

/**
 * Measured averages from the Damage Log (center, and the mean of the two sides) override estimates for the same ticket
 * count. Runs whose damage is only a minimum (a clear, or a side at 0 HP) are left out. Missing counts scale from the
 * best known one with ratios fitted from the gym's runs, or linearly when too few teams have runs at both counts.
 */
export function teamDamage(
  team: TeamTemplate,
  cells: CellSummary[],
): TeamDamage {
  const result: TeamDamage = {};
  for (const t of [1, 2, 3] as TicketCount[]) {
    const samples = cells.flatMap((c) =>
      c.entries
        .filter((e) => e.complete && !e.lowerBound && e.report.tickets === t && e.report.purpose === (team.purpose === "attack" ? "attack" : "setup") && reportMatchesTeam(team, e.report.team))
        .map((e) => ({ center: e.damage.center!, side: (e.damage.left! + e.damage.right!) / 2 })),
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
  const ratios = fittedTicketRatios(cells);
  if (known)
    for (const t of [1, 2, 3] as TicketCount[]) {
      if (result[t]) continue;
      const fitted = ratios[`${t}/${known}`];
      const ratio = fitted ?? t / known;
      result[t] = { center: result[known]!.center * ratio, side: result[known]!.side * ratio, source: "scaled", samples: 0, scaling: fitted ? "fitted" : "linear" };
    }
  return result;
}
