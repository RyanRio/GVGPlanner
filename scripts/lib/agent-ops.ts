// Pure plan/team operations for scripts/gvg-agent.ts (no Supabase), so they can be unit tested.
import { endsText } from "../../src/lib/chain-ends";
import type { BattleAttempt, BattleCell, BattlePlan, BattleReport, Schedule } from "../../src/lib/battle-plan";
import { applyBulk, battleRule, battleRuleKey, dayLabel, getCell, newAttempt, replaceCell } from "../../src/lib/battle-plan";
import { fieldTeam, normaliseTypes, type TeamTemplate, type TicketCount, type UnitDamage } from "../../src/lib/team-planning";
import { pokemonTypes } from "../../src/lib/type-pair-catalog";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

export interface Ctx {
  challenge: GymChallenge;
  members: ImportedMember[];
  templates: TeamTemplate[];
  catalog: Map<string, CatalogPair>;
}

export function resolveMember(ctx: Pick<Ctx, "members">, ref: string): ImportedMember {
  const want = ref.trim().toLowerCase();
  const hit =
    ctx.members.find((m) => m.id.toLowerCase() === want) ??
    ctx.members.filter((m) => m.displayName.toLowerCase() === want).at(0);
  if (hit) return hit;
  const partial = ctx.members.filter((m) => m.id.toLowerCase().includes(want) || m.displayName.toLowerCase().includes(want));
  if (partial.length === 1) return partial[0];
  throw new Error(
    partial.length ? `Member "${ref}" is ambiguous: ${partial.map((m) => `${m.displayName} (${m.id})`).join(", ")}` : `No member "${ref}". Run: members`,
  );
}

export function resolveTeam(ctx: Pick<Ctx, "templates">, ref: string): TeamTemplate {
  const want = ref.trim().toLowerCase();
  const hit = ctx.templates.find((t) => t.id === ref) ?? ctx.templates.filter((t) => t.name.toLowerCase() === want).at(0);
  if (hit) return hit;
  throw new Error(`No team "${ref}". Run: teams`);
}

export function checkPairs(ctx: Pick<Ctx, "catalog">, ids: string[]): string[] {
  const unknown = ids.filter((id) => !ctx.catalog.has(id));
  if (unknown.length) throw new Error(`Unknown pair id(s): ${unknown.join(", ")}. Run: pairs <search>`);
  if (new Set(ids).size !== ids.length) throw new Error("A team can't use the same pair twice.");
  if (ids.length > 3) throw new Error("A team has at most three pairs.");
  return ids;
}

/**
 * Attempt spec: member:purpose:tickets[:day][:team]
 *   purpose = attack|setup (a|s), tickets = 1–3, day = 1–7 or "-",
 *   team = pairId,pairId,pairId  or  @Team name / @teamId (uses the pairs that member fields).
 * Example: alice:attack:2:3:@Water hitters      bob:setup:1:-:001|0025,012|0130
 */
export function parseAttempt(ctx: Ctx, spec: string): BattleAttempt {
  const [memberRef, purposeRaw = "attack", ticketsRaw = "3", dayRaw = "-", ...rest] = spec.split(":");
  const teamRaw = rest.join(":").trim();
  const member = resolveMember(ctx, memberRef);
  const purpose = /^s/i.test(purposeRaw) ? "setup" : /^a/i.test(purposeRaw) ? "attack" : null;
  if (!purpose) throw new Error(`Purpose must be attack or setup in "${spec}".`);
  const tickets = Number(ticketsRaw);
  if (![1, 2, 3].includes(tickets)) throw new Error(`Tickets must be 1–3 in "${spec}".`);
  const day = dayRaw === "-" || dayRaw === "" ? null : Number(dayRaw.replace(/^d/i, ""));
  if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= 7)) throw new Error(`Day must be 1–7 or "-" in "${spec}".`);
  let team: string[] = [];
  let notes = "";
  if (teamRaw.startsWith("@")) {
    const template = resolveTeam(ctx, teamRaw.slice(1));
    const fit = fieldTeam(template, member);
    if (fit.status !== "full") throw new Error(`${member.displayName} can't field "${template.name}" (missing ${fit.missing} pair${fit.missing === 1 ? "" : "s"}).`);
    team = fit.pairIds;
    notes = template.name;
  } else if (teamRaw) team = checkPairs(ctx, teamRaw.split(",").map((s) => s.trim()).filter(Boolean));
  return { ...newAttempt(purpose), memberId: member.id, tickets, day, team, notes };
}

const activeReportIds = (reports: BattleReport[]) => new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));

/** Replace a battle's unreported attempts. Reported attempts (and anything before the last one) stay. */
export function setCell(plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number, attempts: BattleAttempt[], notes?: string): BattlePlan {
  assertCircuit(plan, circuit);
  const cell = getCell(plan, slot, circuit);
  const reported = activeReportIds(reports);
  const lastReported = cell.attempts.reduce((last, a, i) => (reported.has(a.id) ? i : last), -1);
  const next = [...cell.attempts.slice(0, lastReported + 1), ...attempts];
  if (next.length > 30) throw new Error("A battle can have at most 30 attempts.");
  return replaceCell(plan, { ...cell, notes: notes ?? cell.notes, attempts: next, overridden: true });
}

export function addAttempt(plan: BattlePlan, slot: number, circuit: number, attempt: BattleAttempt, position?: number): BattlePlan {
  assertCircuit(plan, circuit);
  const cell = getCell(plan, slot, circuit);
  if (cell.attempts.length >= 30) throw new Error("A battle can have at most 30 attempts.");
  const at = position === undefined ? cell.attempts.length : Math.max(0, Math.min(cell.attempts.length, position - 1));
  const attempts = [...cell.attempts.slice(0, at), attempt, ...cell.attempts.slice(at)];
  return replaceCell(plan, { ...cell, attempts, overridden: true });
}

/** position is 1-based, as printed by `show`. */
export function removeAttempt(plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number, position: number): BattlePlan {
  const cell = getCell(plan, slot, circuit);
  const target = cell.attempts[position - 1];
  if (!target) throw new Error(`C${circuit} has no attempt #${position}.`);
  if (activeReportIds(reports).has(target.id)) throw new Error(`Attempt #${position} on C${circuit} has a report; void it in the UI first.`);
  return replaceCell(plan, { ...cell, attempts: cell.attempts.filter((_, i) => i !== position - 1), overridden: true });
}

export function clearCell(plan: BattlePlan, reports: BattleReport[], slot: number, circuit: number): BattlePlan {
  if (reports.some((r) => r.leaderSlot === slot && r.circuit === circuit && r.status !== "void"))
    throw new Error(`C${circuit} has reports; remove unreported attempts with remove-attempt instead.`);
  return { ...plan, cells: plan.cells.filter((c) => c.leaderSlot !== slot || c.circuit !== circuit) };
}

export function setProtected(plan: BattlePlan, slot: number, circuit: number, value: boolean): BattlePlan {
  return replaceCell(plan, { ...getCell(plan, slot, circuit), overridden: value });
}

/** Copy one battle forward. rules: "same" (default) = this battle's rule, "all", or a list of rule keys. */
export function fillForward(
  plan: BattlePlan,
  reports: BattleReport[],
  challenge: GymChallenge,
  slot: number,
  circuit: number,
  options: { through?: number; rules?: "same" | "all" | string[]; overwrite?: boolean } = {},
) {
  assertCircuit(plan, circuit);
  const source = getCell(plan, slot, circuit);
  if (!source.attempts.length) throw new Error(`C${circuit} has no attempts to copy.`);
  const rules =
    options.rules === "all" ? [] : Array.isArray(options.rules) ? options.rules : [battleRuleKey(challenge, circuit, slot)];
  return applyBulk(plan, reports, challenge, slot, {
    from: circuit + 1,
    to: options.through ?? plan.circuitCount,
    overwrite: options.overwrite ?? false,
    source,
    rules,
  });
}

function assertCircuit(plan: BattlePlan, circuit: number) {
  if (!Number.isInteger(circuit) || circuit < 1 || circuit > plan.circuitCount) throw new Error(`Circuit must be 1–${plan.circuitCount}.`);
}

/* ---------------- Teams ---------------- */

export function parseEstimate(spec: string): [TicketCount, UnitDamage] {
  // 3=12.5/6  → 3 tickets: 12.5M center, 6M each side (values in millions unless > 1000).
  const m = spec.match(/^([123])=([\d.]+)\/([\d.]+)$/);
  if (!m) throw new Error(`Estimate must look like 3=12.5/6 (tickets=centerM/sideM), got "${spec}".`);
  const scale = (n: number) => (n > 1000 ? n : n * 1e6);
  return [Number(m[1]) as TicketCount, { center: scale(Number(m[2])), side: scale(Number(m[3])) }];
}

export function buildTeam(
  ctx: Ctx,
  input: {
    /** Comma list of types, or "all"/"off-type". Optional when updating (keeps the team's types). */
    id?: string; name: string; type?: string; pairs: string[]; alternates?: Record<number, string[]>;
    purpose?: TeamTemplate["purpose"]; leaderSlot?: number | null; thisChallenge?: boolean; estimates?: string[]; notes?: string;
  },
): TeamTemplate {
  const existing = input.id ? resolveTeam(ctx, input.id) : ctx.templates.find((t) => t.name.toLowerCase() === input.name.trim().toLowerCase());
  checkPairs(ctx, input.pairs);
  for (const alts of Object.values(input.alternates ?? {})) for (const a of alts) checkPairs(ctx, [a]);
  if (input.type === undefined && !existing) throw new Error('--type is required for a new team: a Pokémon type, a comma list ("Rock,Ground") or "all".');
  const types = input.type === undefined ? existing!.types : normaliseTypes(input.type.split(","), pokemonTypes);
  if (input.leaderSlot != null && !ctx.challenge.leaders.some((l) => l.slotNumber === input.leaderSlot)) throw new Error(`No leader slot ${input.leaderSlot}.`);
  const estimates = { ...(existing?.estimates ?? {}) };
  for (const e of input.estimates ?? []) {
    const [t, v] = parseEstimate(e);
    estimates[t] = v;
  }
  const pinned = input.thisChallenge || input.leaderSlot != null;
  return {
    id: existing?.id ?? crypto.randomUUID(),
    name: input.name.trim(),
    types,
    challengeId: pinned ? ctx.challenge.id : null,
    leaderSlot: input.leaderSlot ?? null,
    purpose: input.purpose ?? existing?.purpose ?? "attack",
    slots: input.pairs.map((pairId, i) => ({ pairId, alternates: input.alternates?.[i + 1] ?? [] })),
    estimates,
    notes: input.notes ?? existing?.notes ?? "",
  };
}

/** The team without its manual estimates for the given ticket counts (all of them when none are given). */
export function clearEstimates(team: TeamTemplate, tickets?: number[]): TeamTemplate {
  for (const t of tickets ?? []) if (![1, 2, 3].includes(t)) throw new Error(`--tickets takes 1, 2 or 3 (got ${t}).`);
  const estimates = tickets?.length
    ? Object.fromEntries(Object.entries(team.estimates).filter(([k]) => !tickets.includes(Number(k))))
    : {};
  return { ...team, estimates };
}

export function fielders(team: TeamTemplate, members: ImportedMember[]) {
  const out = { full: [] as string[], partial: [] as string[] };
  for (const m of members) {
    const f = fieldTeam(team, m);
    if (f.status === "full") out.full.push(m.displayName);
    else if (f.status === "partial") out.partial.push(m.displayName);
  }
  return out;
}

/* ---------------- Printing ---------------- */

/** How it is played, for the diff: its rotation, or what it is said to leave. */
function playText({ play }: BattleAttempt) {
  if (!play) return "";
  return play.ends ? ` · leaves ${endsText(play.ends, "type") || "nothing"}` : ` · ${play.rotation ?? "own moves"}${play.rotation && play.own ? " (changed here)" : ""}${play.before ? `, on enemies with ${endsText(play.before, "type") || "nothing"}` : ""}${play.cheer === undefined ? "" : play.cheer ? ", cheered" : ", no cheer"}`;
}

export function describeAttempt(ctx: Pick<Ctx, "members" | "catalog">, a: BattleAttempt, reported = false, schedule?: Schedule) {
  const who = ctx.members.find((m) => m.id === a.memberId)?.displayName ?? (a.memberId || "(unassigned)");
  const team = a.team.map((id) => ctx.catalog.get(id)?.label ?? id).join(" / ") || "no team";
  return `${who} · ${a.purpose} ${a.tickets}t · ${dayLabel(a, schedule)} · ${team}${playText(a)}${a.notes ? ` · "${a.notes}"` : ""}${reported ? " · REPORTED" : ""}`;
}

export function describeCell(ctx: Ctx, cell: BattleCell, reports: BattleReport[], schedule?: Schedule) {
  const reported = activeReportIds(reports);
  const cleared = reports.some((r) => r.status === "completed" && r.cleared && r.leaderSlot === cell.leaderSlot && r.circuit === cell.circuit);
  const tentative = schedule?.goalCircuit !== undefined && cell.circuit > schedule.goalCircuit;
  const lines = [
    `C${cell.circuit} · ${battleRule(ctx.challenge, cell.circuit, cell.leaderSlot)}${tentative ? " · TENTATIVE (after the goal)" : ""}${cell.overridden ? " · protected" : ""}${cleared ? " · CLEARED (unreported attempts don't count)" : ""}${cell.notes ? ` · notes: ${cell.notes}` : ""}`,
  ];
  if (!cell.attempts.length) lines.push("   (no attempts)");
  cell.attempts.forEach((a, i) => lines.push(`  ${i + 1}. ${describeAttempt(ctx, a, reported.has(a.id), schedule)}`));
  const tickets = cell.attempts.reduce((s, a) => s + a.tickets, 0);
  if (tickets) lines.push(`   = ${cell.attempts.length} attempts, ${tickets} tickets`);
  return lines.join("\n");
}

/** Cells whose attempts, notes or protection differ, as printable before → after blocks. */
export function diffPlans(ctx: Ctx, before: BattlePlan, after: BattlePlan, reports: BattleReport[]) {
  const keys = new Set([...before.cells, ...after.cells].map((c) => `${c.leaderSlot}:${c.circuit}`));
  const sig = (c: BattleCell) =>
    JSON.stringify([c.overridden, c.notes, c.attempts.map((a) => [a.memberId, a.purpose, a.tickets, a.day, a.team, a.notes, a.play ?? null])]);
  const out: string[] = [];
  for (const k of [...keys].sort((a, b) => {
    const [sa, ca] = a.split(":").map(Number), [sb, cb] = b.split(":").map(Number);
    return sa - sb || ca - cb;
  })) {
    const [slot, circuit] = k.split(":").map(Number);
    const a = getCell(before, slot, circuit), b = getCell(after, slot, circuit);
    if (sig(a) === sig(b)) continue;
    const leader = ctx.challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
    out.push(`── ${leader} (slot ${slot}) ──\nBEFORE ${describeCell(ctx, a, reports)}\nAFTER  ${describeCell(ctx, b, reports)}`);
  }
  if (JSON.stringify(before.strategy ?? null) !== JSON.stringify(after.strategy ?? null)) out.push("(strategy changed)");
  return out;
}

/* ---------------- Ops (single commands and batch files) ---------------- */

export type PlanOp =
  | { op: "set"; leader: number | string; circuit: number; attempts: string[]; notes?: string }
  | { op: "add"; leader: number | string; circuit: number; attempt: string; position?: number; forward?: boolean }
  | { op: "remove"; leader: number | string; circuit: number; position: number }
  | { op: "clear"; leader: number | string; circuit: number }
  | { op: "protect"; leader: number | string; circuit: number; value?: boolean }
  | { op: "notes"; leader: number | string; circuit: number; notes: string }
  | { op: "fill"; leader: number | string; circuit: number; through?: number; rules?: "same" | "all" | string[]; overwrite?: boolean };

export function resolveLeader(challenge: GymChallenge, ref: number | string): number {
  const n = Number(ref);
  if (Number.isInteger(n) && challenge.leaders.some((l) => l.slotNumber === n)) return n;
  const want = String(ref).trim().toLowerCase();
  const hits = challenge.leaders.filter((l) => l.leaderName.toLowerCase().includes(want) || l.weaknessType.toLowerCase() === want);
  if (hits.length === 1) return hits[0].slotNumber;
  throw new Error(`Leader "${ref}" ${hits.length ? "is ambiguous" : "not found"}. Leaders: ${challenge.leaders.map((l) => `${l.slotNumber} ${l.leaderName} (${l.weaknessType})`).join(", ")}`);
}

/** A Gym Battle by its id, or by a part of its name that only one has ("No. 6"). */
export function pickChallenge<T extends Pick<GymChallenge, "id" | "name">>(challenges: readonly T[], ref: string): T {
  const want = ref.trim().toLowerCase(), exact = challenges.filter((c) => c.id === ref || c.name.toLowerCase() === want);
  const hits = exact.length ? exact : challenges.filter((c) => c.name.toLowerCase().includes(want));
  if (hits.length === 1) return hits[0]!;
  throw new Error(`Gym Battle "${ref}" ${hits.length ? "is ambiguous" : "not found"}. There are: ${challenges.map((c) => c.name).join(", ")}`);
}

/** Apply one op; returns the new plan and human notes (skips etc.). */
export function applyOp(ctx: Ctx, plan: BattlePlan, reports: BattleReport[], op: PlanOp): { plan: BattlePlan; notes: string[] } {
  const slot = resolveLeader(ctx.challenge, op.leader);
  const c = Number(op.circuit);
  switch (op.op) {
    case "set":
      return { plan: setCell(plan, reports, slot, c, op.attempts.map((s) => parseAttempt(ctx, s)), op.notes), notes: [] };
    case "add": {
      const next = addAttempt(plan, slot, c, parseAttempt(ctx, op.attempt), op.position);
      if (!op.forward) return { plan: next, notes: [] };
      const filled = fillForward(next, reports, ctx.challenge, slot, c);
      return { plan: filled.plan, notes: fillNotes(c, filled) };
    }
    case "remove":
      return { plan: removeAttempt(plan, reports, slot, c, Number(op.position)), notes: [] };
    case "clear":
      return { plan: clearCell(plan, reports, slot, c), notes: [] };
    case "protect":
      return { plan: setProtected(plan, slot, c, op.value ?? true), notes: [] };
    case "notes":
      return { plan: replaceCell(plan, { ...getCell(plan, slot, c), notes: op.notes, overridden: true }), notes: [] };
    case "fill": {
      const filled = fillForward(plan, reports, ctx.challenge, slot, c, op);
      return { plan: filled.plan, notes: fillNotes(c, filled) };
    }
  }
}

function fillNotes(from: number, r: ReturnType<typeof applyBulk>) {
  const notes = [`fill from C${from}: ${r.changed.length ? `C${r.changed.join(", C")}` : "nothing to fill"}`];
  if (r.protectedCircuits.length) notes.push(`  skipped (has reports): C${r.protectedCircuits.join(", C")}`);
  if (r.overriddenCircuits.length) notes.push(`  skipped (protected; use overwrite): C${r.overriddenCircuits.join(", C")}`);
  return notes;
}

/* ---------- availability import (timezones, notes, schedule entries) ---------- */

export type AvailabilityKind = "free" | "busy" | "tentative";
export interface AvailabilityEntry {
  kind: AvailabilityKind;
  days: number[] | null;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  startAt: string | null;
  endAt: string | null;
  note: string | null;
}
export interface AvailabilityImportFile {
  members: { member: string; timezone?: string | null; note?: string | null; entries?: Partial<AvailabilityEntry>[] }[];
}
export interface CurrentAvailability {
  profiles: { memberId: string; timezone: string | null; note: string | null }[];
  entries: (AvailabilityEntry & { id: string; memberId: string; source: string })[];
}
export interface AvailabilityImportPlan {
  lines: string[];
  problems: string[];
  profiles: { member_slug: string; timezone: string | null; note: string | null }[];
  removeIds: string[];
  inserts: { member_slug: string; entry: AvailabilityEntry }[];
}

function normalizeImportEntry(raw: Partial<AvailabilityEntry>): AvailabilityEntry {
  const kind = raw.kind as AvailabilityKind;
  if (!["free", "busy", "tentative"].includes(kind)) throw new Error(`kind must be free, busy or tentative (got ${raw.kind})`);
  const time = (t: string | null | undefined) => {
    if (t === null || t === undefined) return null;
    if (!/^([01]\d|2[0-4]):[0-5]\d$/.test(t) || (t.startsWith("24") && t !== "24:00")) throw new Error(`bad time ${t} (HH:MM)`);
    return t;
  };
  const date = (d: string | null | undefined) => {
    if (d === null || d === undefined) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`bad date ${d} (YYYY-MM-DD)`);
    return d;
  };
  const entry: AvailabilityEntry = {
    kind,
    days: raw.days ? [...raw.days].sort((a, b) => a - b) : null,
    startDate: date(raw.startDate),
    endDate: date(raw.endDate),
    startTime: time(raw.startTime),
    endTime: time(raw.endTime),
    startAt: raw.startAt ? new Date(raw.startAt).toISOString() : null,
    endAt: raw.endAt ? new Date(raw.endAt).toISOString() : null,
    note: raw.note ?? null,
  };
  if (entry.days?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error("days are 0 (Sun) – 6 (Sat)");
  const exact = Boolean(entry.startAt || entry.endAt);
  if (exact && (!entry.startAt || !entry.endAt || entry.endAt <= entry.startAt || entry.days || entry.startDate || entry.endDate || entry.startTime || entry.endTime))
    throw new Error("an exact entry has only startAt < endAt");
  if (!exact && (!entry.startTime || !entry.endTime || entry.startTime === entry.endTime || entry.startTime === "24:00" || entry.endTime === "00:00"))
    throw new Error("a rule entry needs startTime and endTime (different; end 24:00 for midnight)");
  if (entry.startDate && entry.endDate && entry.endDate < entry.startDate) throw new Error("endDate is before startDate");
  return entry;
}
const entryKey = (e: AvailabilityEntry) =>
  JSON.stringify([e.kind, e.days, e.startDate, e.endDate, e.startTime, e.endTime, e.startAt && Date.parse(e.startAt), e.endAt && Date.parse(e.endAt), e.note ?? null]);

/**
 * Preview of an availability import. For each listed member: timezone/note are set when given
 * (null timezone keeps the current one), and when `entries` is given it replaces that member's
 * previously imported entries. Entries players added through Discord are never touched.
 */
export function planAvailabilityImport(
  ctx: Pick<Ctx, "members">,
  file: AvailabilityImportFile,
  current: CurrentAvailability,
  describe: (entry: AvailabilityEntry, timeZone: string | null) => string,
  isValidTimeZone: (zone: string) => boolean,
): AvailabilityImportPlan {
  const plan: AvailabilityImportPlan = { lines: [], problems: [], profiles: [], removeIds: [], inserts: [] };
  const seen = new Set<string>();
  for (const item of file.members ?? []) {
    let member: ImportedMember;
    try {
      member = resolveMember(ctx, item.member);
    } catch (error) {
      plan.problems.push(`${item.member}: ${(error as Error).message}`);
      continue;
    }
    if (seen.has(member.id)) {
      plan.problems.push(`${item.member}: listed twice`);
      continue;
    }
    seen.add(member.id);
    const before = current.profiles.find((p) => p.memberId === member.id);
    if (item.timezone && !isValidTimeZone(item.timezone)) {
      plan.problems.push(`${member.displayName}: unknown timezone ${item.timezone}`);
      continue;
    }
    let entries: AvailabilityEntry[] | null = null;
    try {
      entries = item.entries ? item.entries.map(normalizeImportEntry) : null;
    } catch (error) {
      plan.problems.push(`${member.displayName}: ${(error as Error).message}`);
      continue;
    }
    const timezone = item.timezone ?? before?.timezone ?? null;
    const note = item.note !== undefined ? item.note || null : before?.note ?? null;
    const memberLines: string[] = [];
    if (timezone !== (before?.timezone ?? null)) memberLines.push(`  timezone: ${before?.timezone ?? "(none)"} → ${timezone ?? "(none)"}`);
    if (note !== (before?.note ?? null)) memberLines.push(`  note: ${before?.note ?? "(none)"} → ${note ?? "(none)"}`);
    if (memberLines.length || !before) plan.profiles.push({ member_slug: member.id, timezone, note });
    const mine = current.entries.filter((e) => e.memberId === member.id);
    if (entries) {
      const previous = mine.filter((e) => e.source === "import");
      const same =
        previous.length === entries.length &&
        previous.map(entryKey).sort().join("|") === entries.map(entryKey).sort().join("|");
      if (!same) {
        plan.removeIds.push(...previous.map((e) => e.id));
        for (const e of previous) memberLines.push(`  - ${describe(e, timezone)}`);
        for (const e of entries) {
          plan.inserts.push({ member_slug: member.id, entry: e });
          memberLines.push(`  + ${describe(e, timezone)}`);
        }
      }
    }
    const kept = mine.filter((e) => e.source !== "import").length;
    if (memberLines.length)
      plan.lines.push(`${member.displayName} (${member.id})${kept ? ` — keeps ${kept} entr${kept === 1 ? "y" : "ies"} added in Discord` : ""}`, ...memberLines);
  }
  return plan;
}
