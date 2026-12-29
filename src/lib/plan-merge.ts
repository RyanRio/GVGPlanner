// Puts what somebody else saved into the draft that is open here, so that two admins can work on one plan. Where only one of them
// changed a battle or a setting, that change counts; where both did, this draft's stays until its author takes the other one.
import { cellKey, type BattleAttempt, type BattleCell, type BattlePlan, type BattleReport, type ChallengeStrategy } from "./battle-plan";

/** A battle, or one of the other parts of the plan, that both changed. */
export type PlanConflict = { slot: number; circuit: number } | { part: PlanPart };
export type PlanPart = keyof typeof PARTS;
/** What the parts besides the battles are called on the site. */
export const PARTS = {
  startAt: "Event start", circuitCount: "Circuits shown", presets: "Saved rotation presets", allocations: "Player roles", opening: "Opening lineup", dayOneMemberIds: "Day-one players",
  playerAttacksPerDay: "Attacks per day of a player", notes: "Plan notes", goalCircuit: "Goal", ticketRelease: "Tickets arrive", attacksPerDay: "Attacks per player per day",
};
const PLAN_KEYS = ["startAt", "circuitCount", "presets"] as const;
export const conflictKey = (c: PlanConflict) => ("part" in c ? c.part : cellKey(c.slot, c.circuit));

/** Equal whatever the order of the keys: the database sorts them. Left out and undefined are the same. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** One value: whoever changed it counts, and mine when both did. */
function pick<T>(base: T, mine: T, theirs: T): { value: T; both: boolean } {
  if (same(mine, base) || same(mine, theirs)) return { value: theirs, both: false };
  return { value: mine, both: !same(theirs, base) };
}

/** Entries by key, in their order and then what only I have. An entry one of us removed is gone unless the other one changed it. */
function byKey<T>(base: readonly T[], mine: readonly T[], theirs: readonly T[], keyOf: (value: T) => string): { value: T[]; both: string[] } {
  const maps = [base, mine, theirs].map((list) => new Map(list.map((v) => [keyOf(v), v]))) as [Map<string, T>, Map<string, T>, Map<string, T>], both: string[] = [];
  const value = [...new Set([...maps[2].keys(), ...maps[1].keys()])].flatMap((key) => {
    const [b, m, t] = maps.map((map) => map.get(key)), found = pick(b, m, t);
    if (found.both) both.push(key);
    return found.value === undefined ? [] : [found.value];
  });
  // An order that only I changed stays mine.
  const order = (list: readonly T[]) => list.map(keyOf);
  if (!same(order(mine), order(base)) && same(order(theirs), order(base))) { const at = order(mine), place = (v: T) => { const i = at.indexOf(keyOf(v)); return i < 0 ? at.length : i; }; value.sort((a, b) => place(a) - place(b)); }
  return { value, both };
}

/** Attempts somebody reported stay as they were saved and at their place, which the database insists on. */
export function withReported(attempts: readonly BattleAttempt[], saved: readonly BattleAttempt[], reported: ReadonlySet<string>): BattleAttempt[] {
  const out = attempts.filter((a) => !reported.has(a.id) || !saved.some((s) => s.id === a.id));
  for (const [place, attempt] of saved.entries()) {
    if (!reported.has(attempt.id)) continue;
    // Something has to stand before it: what was there.
    for (const before of saved.slice(0, place)) if (out.length < place && !out.some((a) => a.id === before.id)) out.push(before);
    out.splice(place, 0, attempt);
  }
  return out;
}

/** Equal but for the version and the order of the battles. */
export function samePlan(a: BattlePlan, b: BattlePlan) {
  const of = (p: BattlePlan) => ({ ...p, version: 0, datamineStart: null, cells: Object.fromEntries(p.cells.map((c) => [cellKey(c.leaderSlot, c.circuit), c])) });
  return same(of(a), of(b));
}

const emptyCell = (cell: BattleCell | undefined) => !cell || (!cell.attempts.length && !cell.notes && !cell.overridden);

/** `base` = the saved plan my draft started from, `theirs` = the saved plan now. */
export function mergePlans(base: BattlePlan, mine: BattlePlan, theirs: BattlePlan, reports: readonly BattleReport[]): { plan: BattlePlan; conflicts: PlanConflict[] } {
  const conflicts: PlanConflict[] = [], note = (part: PlanPart, both: boolean) => { if (both) conflicts.push({ part }); };
  const reported = new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));
  const cells = new Map<string, BattleCell>(), maps = [base, mine, theirs].map((p) => new Map(p.cells.map((c) => [cellKey(c.leaderSlot, c.circuit), c])));
  for (const key of new Set([...maps[1]!.keys(), ...maps[2]!.keys()])) {
    const [b, m, t] = maps.map((map) => (emptyCell(map.get(key)) ? undefined : map.get(key))), { value, both } = pick(b, m, t);
    const [slot, circuit] = key.split(":").map(Number) as [number, number];
    if (both) conflicts.push({ slot, circuit });
    if (value === t) { const kept = maps[2]!.get(key); if (kept) cells.set(key, kept); continue; }
    const attempts = withReported(value?.attempts ?? [], t?.attempts ?? [], reported);
    if (value || attempts.length) cells.set(key, { ...(value ?? t!), attempts });
  }
  const out = { ...theirs, cells: [...cells.values()] };
  const start = pick(base.startAt, mine.startAt, theirs.startAt), shown = pick(base.circuitCount, mine.circuitCount, theirs.circuitCount);
  // The range one of us made shorter still has to hold what the other one planned.
  const last = Math.max(0, ...out.cells.filter((c) => !emptyCell(c)).map((c) => c.circuit), ...reports.filter((r) => r.status !== "void").map((r) => r.circuit));
  const presets = byKey(base.presets, mine.presets, theirs.presets, (p) => p.id);
  Object.assign(out, { startAt: start.value, circuitCount: Math.max(shown.value, last), presets: presets.value });
  note("startAt", start.both); note("circuitCount", shown.both); note("presets", presets.both.length > 0);
  if (mine.strategy || theirs.strategy) out.strategy = mergeStrategies(base.strategy, mine.strategy, theirs.strategy, note);
  // With nothing of mine left it is their plan, not a draft.
  return { plan: samePlan(out, theirs) ? theirs : out, conflicts };
}

function mergeStrategies(base: ChallengeStrategy | undefined, mine: ChallengeStrategy | undefined, theirs: ChallengeStrategy | undefined, note: (part: PlanPart, both: boolean) => void): ChallengeStrategy {
  const lists = <K extends "allocations" | "opening">(key: K) => { const of = (s?: ChallengeStrategy) => (s?.[key] ?? []) as { id: string }[], { value, both } = byKey(of(base), of(mine), of(theirs), (v) => v.id); note(key, both.length > 0); return value; };
  const ids = (s?: ChallengeStrategy) => s?.dayOneMemberIds ?? [], limits = (s?: ChallengeStrategy) => Object.entries(s?.playerAttacksPerDay ?? {});
  const perPlayer = byKey(limits(base), limits(mine), limits(theirs), ([id]) => id);
  note("playerAttacksPerDay", perPlayer.both.length > 0);
  const out: ChallengeStrategy = { ...theirs, allocations: lists("allocations") as ChallengeStrategy["allocations"], dayOneMemberIds: byKey(ids(base), ids(mine), ids(theirs), (id) => id).value, notes: "" };
  if (mine?.opening || theirs?.opening) out.opening = lists("opening") as ChallengeStrategy["opening"];
  if (mine?.playerAttacksPerDay || theirs?.playerAttacksPerDay) out.playerAttacksPerDay = Object.fromEntries(perPlayer.value);
  for (const key of ["notes", "goalCircuit", "ticketRelease", "attacksPerDay"] as const) {
    const { value, both } = pick<unknown>(base?.[key], mine?.[key], theirs?.[key]);
    if (value === undefined) { if (key !== "notes") delete out[key]; } else Object.assign(out, { [key]: value });
    note(key, both);
  }
  return out;
}

/** My draft with their version of what we both changed. */
export function takeTheirs(plan: BattlePlan, theirs: BattlePlan, conflict: PlanConflict): BattlePlan {
  if (!("part" in conflict)) {
    const here = (c: BattleCell) => c.leaderSlot === conflict.slot && c.circuit === conflict.circuit;
    return { ...plan, circuitCount: Math.max(plan.circuitCount, theirs.cells.some(here) ? conflict.circuit : 0), cells: [...plan.cells.filter((c) => !here(c)), ...theirs.cells.filter(here)] };
  }
  const { part } = conflict;
  if ((PLAN_KEYS as readonly string[]).includes(part)) return { ...plan, [part]: theirs[part as "startAt"] };
  return { ...plan, strategy: { ...plan.strategy!, [part]: theirs.strategy?.[part as "notes"] } };
}
/** Whether my draft still has something else there. */
export function stillDiffers(plan: BattlePlan, theirs: BattlePlan, conflict: PlanConflict): boolean {
  if ("part" in conflict) { const of = (p: BattlePlan) => ((PLAN_KEYS as readonly string[]).includes(conflict.part) ? p[conflict.part as "startAt"] : p.strategy?.[conflict.part as "notes"]); return !same(of(plan), of(theirs)); }
  const of = (p: BattlePlan) => { const c = p.cells.find((x) => x.leaderSlot === conflict.slot && x.circuit === conflict.circuit); return emptyCell(c) ? undefined : c; };
  return !same(of(plan), of(theirs));
}
