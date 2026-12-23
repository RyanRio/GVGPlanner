// Who should be a clearer, a setup player or an early clearer, from what each member can field. Pure functions (no Supabase, no engine);
// the "Player roles" section shows the proposal and the admin applies it. See docs/ROLE-ALLOCATION.md.
//
// - Clearers are for the late circuits. Only teams of the leader's weakness type count for them (Ryan, 2026-12-23): from there on battles
//   have damage rules, and off-type damage is usually blocked.
// - A member's figure for a leader is their best such team: its damage, moved up or down by the member's own move levels. How much the levels
//   matter comes from BattlePlanner's engine (shared/team-forecast.mjs); recorded runs weigh in more the more of them there are.
// - The next circuit opens only once all eight leaders are cleared, so clearers are spread to help the leader with the least damage most.
// - The members who add least as clearers open the event on the early circuits and spend the rest of their tickets on setups.
import { battleRuleKey, goalCircuit, type BattlePlan, type ChallengeStrategy, type PlayerAllocation } from "./battle-plan";
import type { CellSummary } from "./damage-log";
import { pairReadiness } from "./roster-strength";
import {
  buildLabel, damageProfile, fieldTeam, forAllTypes, moveLevel, reportMatchesTeam, ruleTags, teamDamage, teamFitsBattle, teamsForLeader,
  type EarlierDamage, type TeamTemplate,
} from "./team-planning";
import type { TypePairEntry } from "./type-pair-catalog";
import { DEFAULT_ATTACKS_PER_DAY, EVENT_TICKETS } from "../../shared/ticket-rules.mjs";
import type { CatalogPair, GymChallenge, ImportedMember } from "../types";

/** Recorded runs that weigh as much as the engine's own comparison: reports can name the wrong team or miss damage. */
const TRUSTED_RUNS = 3;
/** Leaders one setup player looks after at most. */
const SETUP_LEADERS = 2;
const UNRULED_CIRCUITS = 3;

export type Blocked = "" | "physical" | "special";
/** One lineup at one member's levels against one weakness type, for the engine. */
export interface ForecastQuery { key: string; pairIds: string[]; levels: number[]; weaknessType: string; blocked: Blocked }
export interface Forecast { attackers: string[]; sync: number; move: number; damage: number }
/** Results by query key; null = no attack that counts, or no battle data for a pair. A missing key = not worked out. */
export type Forecasts = ReadonlyMap<string, Forecast | null>;

export interface RoleInput {
  challenge: GymChallenge;
  plan: BattlePlan;
  members: ImportedMember[];
  templates: TeamTemplate[];
  typeCatalog: TypePairEntry[];
  catalog: Map<string, CatalogPair>;
  cells: CellSummary[];
  earlier?: EarlierDamage[];
  /** Days each member can play; members not listed can play any day. */
  availableDays?: Map<string, number[]>;
}

/** A member's best team for one leader. */
export interface ClearFigure {
  team: TeamTemplate;
  pairIds: string[];
  builds: string[];
  /** Expected center damage of a 3-ticket run, averaged over the late circuits' rules. For comparing, not a promise. */
  damage: number;
  /** Against the best member for this leader, 0 to 1. */
  share: number;
  /** Recorded runs behind the team's damage; 0 = the engine alone. */
  runs: number;
}
export interface ClearerRole { memberId: string; leaderSlot: number; figure: ClearFigure; tickets: number }
export interface SetupRole { memberId: string; leaderSlot: number; team: TeamTemplate; pairIds: string[]; builds: string[]; tickets: number }
export interface EarlyRole { memberId: string; team: TeamTemplate | null; pairIds: string[]; builds: string[]; tickets: number }
export interface RoleProposal {
  /** Last circuit without damage rules: early clearers work up to here, clearers after it. */
  earlyThrough: number;
  clearers: ClearerRole[];
  setups: SetupRole[];
  early: EarlyRole[];
  /** Members whose roles were kept as they are. */
  kept: string[];
  /** Members left out: no day they can play. */
  away: string[];
  /** Leaders with nobody to clear or set up, and the clearers of other leaders who could. */
  gaps: { leaderSlot: number; role: "clearer" | "setup"; able: string[] }[];
  /** Every member's figure per leader, best first within a leader. */
  figures: Map<string, Map<number, ClearFigure>>;
  /** Some figures don't use the engine (no battle data), only move levels. */
  withoutEngine: number;
}

/**
 * The last circuit before any leader's battle has a rule; clearers take over after it. A preparation draft only knows some of the rules,
 * so its first known one doesn't mean the circuits before it have none: they are taken as free up to C3, as in every Gym Battle so far.
 */
export function earlyCircuits(challenge: GymChallenge, circuitCount: number) {
  for (let circuit = 1; circuit <= circuitCount; circuit++) {
    const ruled = challenge.leaders.some((l) => { const rule = battleRuleKey(challenge, circuit, l.slotNumber); return rule && !/^no rules?$/i.test(rule.trim()); });
    if (ruled) return challenge.notes?.startsWith("[Preparation draft]") ? Math.min(UNRULED_CIRCUITS, circuit - 1) : circuit - 1;
  }
  return Math.min(UNRULED_CIRCUITS, circuitCount);
}

/** Players needed to do every early battle on the first day, one attack a battle, leaving at least one clearer per leader. */
export function defaultEarlyPlayers(challenge: GymChallenge, plan: BattlePlan, members: number) {
  const perDay = plan.strategy?.attacksPerDay ?? DEFAULT_ATTACKS_PER_DAY;
  const needed = Math.ceil((challenge.leaders.length * earlyCircuits(challenge, plan.circuitCount)) / perDay);
  return Math.max(0, Math.min(needed, members - challenge.leaders.length));
}

const queryKey = (pairIds: string[], levels: number[], type: string, blocked: Blocked) =>
  `${type}|${blocked}|${pairIds.map((id, i) => `${id}@${levels[i]}`).sort().join(",")}`;

interface Lineup { team: TeamTemplate; pairIds: string[]; builds: string[]; readiness: number; query: (blocked: Blocked) => ForecastQuery | null }

function lineup(team: TeamTemplate, member: ImportedMember, catalog: Map<string, CatalogPair>, type: string): Lineup | null {
  const fit = fieldTeam(team, member);
  if (fit.status !== "full") return null;
  const pairs = fit.pairIds.map((id) => member.pairs.find((p) => p.pairId === id)!);
  const levels = pairs.map(moveLevel);
  return {
    team, pairIds: fit.pairIds, builds: pairs.map(buildLabel),
    readiness: Math.min(...pairs.map((p) => pairReadiness(p, catalog.get(p.pairId)?.acquisition))),
    query: (blocked) => (pairs.length <= 3 ? { key: queryKey(fit.pairIds, levels, type, blocked), pairIds: fit.pairIds, levels, weaknessType: type, blocked } : null),
  };
}

/** The late circuits' rules per leader: which on-type attack teams fit, and which damage kind is blocked, with the share of circuits. */
function lateBattles(input: RoleInput) {
  const { challenge, plan, templates, typeCatalog, catalog } = input;
  const last = goalCircuit(plan), first = Math.min(earlyCircuits(challenge, plan.circuitCount) + 1, last);
  return challenge.leaders.map((leader) => {
    const teams = teamsForLeader(templates, challenge, leader.slotNumber).filter((t) => t.purpose === "attack" && t.slots.length > 0 && !forAllTypes(t));
    const rules = new Map<string, number>();
    for (let c = first; c <= last; c++) { const rule = battleRuleKey(challenge, c, leader.slotNumber); rules.set(rule, (rules.get(rule) ?? 0) + 1); }
    return {
      slot: leader.slotNumber, type: leader.weaknessType,
      rules: [...rules].map(([rule, count]) => {
        const tags = ruleTags(rule);
        return {
          share: count / (last - first + 1),
          blocked: (tags.includes("special_only") ? "physical" : tags.includes("physical_only") ? "special" : "") as Blocked,
          teams: teams.filter((t) => teamFitsBattle(t, damageProfile(t, typeCatalog, catalog), rule, leader.weaknessType)),
        };
      }).sort((a, b) => b.share - a.share),
    };
  });
}

/** Everything the engine has to work out before proposeRoles, without repeats. */
export function forecastQueries(input: RoleInput): ForecastQuery[] {
  const out = new Map<string, ForecastQuery>();
  for (const leader of lateBattles(input)) for (const rule of leader.rules) for (const team of rule.teams) for (const member of input.members) {
    const query = lineup(team, member, input.catalog, leader.type)?.query(rule.blocked);
    if (query) out.set(query.key, query);
  }
  return [...out.values()];
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : null; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** Each member's best on-type team per leader over the late circuits. */
function clearFigures(input: RoleInput, forecasts: Forecasts) {
  const { members, catalog, cells, earlier = [] } = input;
  const battles = lateBattles(input);
  let withoutEngine = 0;
  type Row = { memberId: string; line: Lineup; model: number };
  // Per leader, rule and team: what each member's levels make of it. Without the engine, readiness stands in for damage.
  const groups = battles.flatMap((leader) => leader.rules.flatMap((rule) => rule.teams.map((team) => {
    const rows = members.flatMap((member): Row[] => {
      const line = lineup(team, member, catalog, leader.type);
      if (!line) return [];
      const query = line.query(rule.blocked);
      const forecast = query ? forecasts.get(query.key) : undefined;
      return [{ memberId: member.id, line, model: forecast?.damage ?? NaN }];
    });
    // The recorded average belongs to the members who ran the team, at their levels.
    const damage = teamDamage(team, cells, earlier)[3] ?? null;
    const source = damage?.from ? earlier.flatMap((e) => e.cells) : cells;
    const runners = new Set(source.flatMap((c) => c.entries).filter((e) => !e.tentative && e.report.purpose === "attack" && reportMatchesTeam(team, e.report.team)).map((e) => e.report.memberId));
    const known = rows.filter((r) => r.model > 0);
    const reference = mean(known.filter((r) => runners.has(r.memberId)).map((r) => r.model)) ?? median(known.map((r) => r.model));
    // Scaled and manual figures count as one run.
    const runs = damage?.source === "measured" ? damage.samples : 0;
    return { slot: leader.slot, rule, team, rows, center: damage && damage.center > 0 ? damage.center : null, weight: Math.max(1, runs), runs, reference };
  })));
  // Engine units to recorded damage, from the teams that have both.
  const scale = median(groups.filter((g) => g.center && g.reference).map((g) => g.center! / g.reference!)) ?? 1;
  const typical = median(groups.flatMap((g) => g.rows.filter((r) => r.model > 0).map((r) => r.model * scale))) ?? median(groups.flatMap((g) => (g.center ? [g.center] : []))) ?? 1;

  const figures = new Map<string, Map<number, ClearFigure>>(members.map((m) => [m.id, new Map()]));
  for (const leader of battles) {
    for (const member of members) {
      let damage = 0;
      let shown: Omit<ClearFigure, "damage" | "share"> | null = null;
      for (const rule of leader.rules) {
        let best: { damage: number; line: Lineup; runs: number } | null = null;
        for (const g of groups) {
          if (g.slot !== leader.slot || g.rule !== rule) continue;
          const row = g.rows.find((r) => r.memberId === member.id);
          if (!row) continue;
          let value: number;
          if (row.model > 0) {
            const model = row.model * scale;
            const trust = g.weight / (g.weight + TRUSTED_RUNS);
            value = g.center && g.reference ? model ** (1 - trust) * (g.center * (row.model / g.reference)) ** trust : model;
          } else {
            withoutEngine++;
            value = (g.center ?? typical) * row.line.readiness;
          }
          if (value > 0 && (!best || value > best.damage)) best = { damage: value, line: row.line, runs: g.runs };
        }
        if (!best) continue;
        damage += best.damage * rule.share;
        shown ??= { team: best.line.team, pairIds: best.line.pairIds, builds: best.line.builds, runs: best.runs };
      }
      if (shown && damage > 0) figures.get(member.id)!.set(leader.slot, { ...shown, damage, share: 0 });
    }
    const all = members.flatMap((m) => figures.get(m.id)!.get(leader.slot) ?? []);
    const top = Math.max(0, ...all.map((f) => f.damage));
    for (const f of all) f.share = f.damage / top;
  }
  return { figures, withoutEngine };
}

/** Members to spread over the leaders so that the leaders with the least damage gain most. `fixed` = damage already there per leader. */
function chooseClearers(candidates: string[], slots: number[], count: number, worth: (id: string, slot: number) => number, fixed: Map<number, number>) {
  const unit = mean(candidates.flatMap((id) => slots.map((s) => worth(id, s))).filter((x) => x > 0)) ?? 1;
  const at = new Map<string, number>();
  // Rounds a leader takes are its HP over its damage: the sum is small only when no leader is left behind.
  const cost = (assigned: Map<string, number>) => slots.reduce((sum, slot) => {
    let total = fixed.get(slot) ?? 0;
    for (const [id, s] of assigned) if (s === slot) total += worth(id, s);
    return sum + 1 / (0.02 + total / unit);
  }, 0);
  const attempt = (change: (m: Map<string, number>) => void) => { const next = new Map(at); change(next); return { next, cost: cost(next) }; };
  while (at.size < count) {
    const best = candidates.filter((id) => !at.has(id)).flatMap((id) => slots.filter((s) => worth(id, s) > 0).map((s) => attempt((m) => m.set(id, s)))).sort((a, b) => a.cost - b.cost)[0];
    if (!best) break;
    for (const [id, s] of best.next) at.set(id, s);
  }
  for (let now = cost(at); ;) {
    const moves = [...at].flatMap(([id, slot]) => [
      ...slots.filter((s) => s !== slot && worth(id, s) > 0).map((s) => attempt((m) => m.set(id, s))),
      ...[...at].filter(([other, s]) => other > id && s !== slot && worth(id, s) > 0 && worth(other, slot) > 0).map(([other, s]) => attempt((m) => m.set(id, s).set(other, slot))),
      ...candidates.filter((c) => !at.has(c)).flatMap((c) => slots.filter((s) => worth(c, s) > 0).map((s) => attempt((m) => { m.delete(id); m.set(c, s); }))),
    ]);
    const best = moves.sort((a, b) => a.cost - b.cost)[0];
    if (!best || best.cost >= now - 1e-9) return at;
    now = best.cost;
    at.clear();
    for (const [id, s] of best.next) at.set(id, s);
  }
}

export interface RoleOptions {
  /** Members for the early circuits and setups; everyone else becomes a clearer. */
  earlyPlayers: number;
  /** Leave members who already have a role as they are and plan around them. */
  keepExisting: boolean;
}

export function proposeRoles(input: RoleInput, forecasts: Forecasts, options: RoleOptions): RoleProposal {
  const { challenge, plan, templates, catalog, availableDays } = input;
  const strategy = plan.strategy;
  const members = [...input.members].sort((a, b) => a.id.localeCompare(b.id));
  const slots = challenge.leaders.map((l) => l.slotNumber);
  const earlyThrough = earlyCircuits(challenge, plan.circuitCount);
  const { figures, withoutEngine } = clearFigures({ ...input, members }, forecasts);

  const existing = options.keepExisting ? strategy?.allocations ?? [] : [];
  const keptEarly = options.keepExisting ? strategy?.dayOneMemberIds ?? [] : [];
  const kept = members.filter((m) => existing.some((a) => a.memberId === m.id) || keptEarly.includes(m.id)).map((m) => m.id);
  const away = members.filter((m) => !kept.includes(m.id) && availableDays?.get(m.id)?.length === 0).map((m) => m.id);
  const free = members.filter((m) => !kept.includes(m.id) && !away.includes(m.id));

  // Tickets a member can spend in the days they have.
  const capacity = (id: string) => {
    const days = availableDays?.get(id)?.length;
    const perDay = strategy?.playerAttacksPerDay?.[id] ?? strategy?.attacksPerDay ?? DEFAULT_ATTACKS_PER_DAY;
    return days === undefined ? EVENT_TICKETS : Math.min(EVENT_TICKETS, days * perDay * 3);
  };
  const worth = (id: string, slot: number) => (figures.get(id)?.get(slot)?.damage ?? 0) * capacity(id);
  const clears = (a: PlayerAllocation) => (a.role === "attack" || a.role === "finisher") && !a.conditional;
  const fixed = new Map<number, number>();
  for (const a of existing.filter(clears)) {
    const own = existing.filter((x) => clears(x) && x.memberId === a.memberId).length;
    fixed.set(a.leaderSlot, (fixed.get(a.leaderSlot) ?? 0) + (figures.get(a.memberId)?.get(a.leaderSlot)?.damage ?? 0) * (a.ticketBudget ?? capacity(a.memberId) / own));
  }

  const benchSize = Math.max(0, Math.min(free.length, options.earlyPlayers - keptEarly.length));
  const chosen = chooseClearers(free.map((m) => m.id), slots, free.length - benchSize, worth, fixed);
  const clearers = [...chosen].map(([memberId, leaderSlot]): ClearerRole => ({ memberId, leaderSlot, figure: figures.get(memberId)!.get(leaderSlot)!, tickets: capacity(memberId) }))
    .sort((a, b) => a.leaderSlot - b.leaderSlot || b.figure.damage - a.figure.damage);

  const bench = free.filter((m) => !chosen.has(m.id));
  const best = (member: ImportedMember, teams: TeamTemplate[], type: string) =>
    teams.flatMap((t) => lineup(t, member, catalog, type) ?? []).sort((a, b) => b.readiness - a.readiness || a.team.name.localeCompare(b.team.name))[0] ?? null;

  const setupLine = (member: ImportedMember, slot: number) =>
    best(member, teamsForLeader(templates, challenge, slot).filter((t) => t.purpose === "setup" && t.slots.length > 0), "");

  // Setups: one player per leader, the leaders with the fewest candidates first, spread over the bench.
  const lateCount = Math.max(0, goalCircuit(plan) - earlyThrough);
  const load = new Map<string, number>();
  const wanted = slots.filter((slot) => !existing.some((a) => a.leaderSlot === slot && a.role === "setup")).map((slot) => {
    return { slot, able: bench.flatMap((m) => { const line = setupLine(m, slot); return line ? [{ memberId: m.id, line }] : []; }) };
  }).sort((a, b) => a.able.length - b.able.length || a.slot - b.slot);
  const setups: SetupRole[] = [];
  for (const { slot, able } of wanted) {
    const pick = able.filter((a) => (load.get(a.memberId) ?? 0) < SETUP_LEADERS)
      .sort((a, b) => (load.get(a.memberId) ?? 0) - (load.get(b.memberId) ?? 0) || b.line.readiness - a.line.readiness || a.memberId.localeCompare(b.memberId))[0];
    if (!pick) continue;
    load.set(pick.memberId, (load.get(pick.memberId) ?? 0) + 1);
    setups.push({ memberId: pick.memberId, leaderSlot: slot, team: pick.line.team, pairIds: pick.line.pairIds, builds: pick.line.builds, tickets: 0 });
  }
  setups.sort((a, b) => a.leaderSlot - b.leaderSlot);
  // The first day is for the early circuits; what is left of a member's tickets goes to setups, one ticket each.
  const earlyTickets = bench.length ? Math.min(EVENT_TICKETS, Math.ceil((slots.length * earlyThrough) / (bench.length + keptEarly.length)) * 3) : 0;
  for (const s of setups) s.tickets = Math.min(lateCount, Math.floor(Math.max(0, capacity(s.memberId) - earlyTickets) / load.get(s.memberId)!));
  const early = bench.map((member): EarlyRole => {
    const teams = templates.filter((t) => t.purpose === "attack" && t.slots.length > 0 && challenge.leaders.some((l) => teamsForLeader([t], challenge, l.slotNumber).length));
    const line = best(member, teams, "");
    return { memberId: member.id, team: line?.team ?? null, pairIds: line?.pairIds ?? [], builds: line?.builds ?? [], tickets: Math.min(earlyTickets, capacity(member.id)) };
  });

  const gaps = slots.flatMap((leaderSlot): RoleProposal["gaps"] => [
    ...(clearers.some((c) => c.leaderSlot === leaderSlot) || existing.some((a) => a.leaderSlot === leaderSlot && clears(a)) ? [] : [{ leaderSlot, role: "clearer" as const, able: clearers.filter((c) => figures.get(c.memberId)?.has(leaderSlot)).map((c) => c.memberId) }]),
    ...(setups.some((s) => s.leaderSlot === leaderSlot) || existing.some((a) => a.leaderSlot === leaderSlot && a.role === "setup") ? [] : [{ leaderSlot, role: "setup" as const, able: clearers.filter((c) => setupLine(members.find((m) => m.id === c.memberId)!, leaderSlot)).map((c) => c.memberId) }]),
  ]);
  return { earlyThrough, clearers, setups, early, kept, away, gaps, figures, withoutEngine };
}

/** The plan's strategy with the proposal in it. Kept members' rows stay; everyone else's are replaced. */
export function applyRoles(strategy: ChallengeStrategy, proposal: RoleProposal): ChallengeStrategy {
  const row = (r: ClearerRole | SetupRole, role: PlayerAllocation["role"], team: TeamTemplate, pairIds: string[]): PlayerAllocation =>
    ({ id: crypto.randomUUID(), leaderSlot: r.leaderSlot, memberId: r.memberId, role, ticketBudget: r.tickets, conditional: false, pairIds: [...pairIds], notes: team.name });
  return {
    ...strategy,
    allocations: [
      ...strategy.allocations.filter((a) => proposal.kept.includes(a.memberId)),
      ...proposal.clearers.map((c) => row(c, "attack", c.figure.team, c.figure.pairIds)),
      ...proposal.setups.map((s) => row(s, "setup", s.team, s.pairIds)),
    ],
    dayOneMemberIds: [...strategy.dayOneMemberIds.filter((id) => proposal.kept.includes(id)), ...proposal.early.map((e) => e.memberId)],
  };
}

/** How far a role moves a member up or down in attack suggestions. Nobody is left out by it. */
export const ROLE_WEIGHT = 1.5;
export type RoleFit = { factor: number; text: string } | null;
/** What a member's role says about attacking this battle; null = they have no role that says anything. */
export function roleForBattle(strategy: ChallengeStrategy | undefined, memberId: string, slot: number, circuit: number, earlyThrough: number): RoleFit {
  const own = strategy?.allocations.filter((a) => a.memberId === memberId && a.role !== "helper" && !a.conditional) ?? [];
  const early = strategy?.dayOneMemberIds.includes(memberId) ?? false;
  const clears = own.filter((a) => a.role !== "setup");
  if (circuit <= earlyThrough) {
    if (early) return { factor: ROLE_WEIGHT, text: "early clearer" };
    return clears.length ? { factor: 1 / ROLE_WEIGHT, text: "clearer, save for late circuits" } : null;
  }
  if (clears.some((a) => a.leaderSlot === slot)) return { factor: ROLE_WEIGHT, text: "clearer for this leader" };
  if (clears.length) return { factor: 1 / ROLE_WEIGHT, text: "clearer for another leader" };
  return early || own.length ? { factor: 1 / ROLE_WEIGHT, text: own.length ? "on setups" : "early clearer" } : null;
}
