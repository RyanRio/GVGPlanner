// Other gyms' clears of past Gym Battles, and the cheapest one per battle next to ours. Pure functions (no Supabase).
import type { CellSummary, Position } from "./damage-log";
import { positions } from "./damage-log";

/** Stands for a pair nobody could make out in the video. */
export const UNKNOWN_PAIR = "?";
export const MAX_RUNS = 20;

export interface RecordRun {
  /** null: not seen. */
  tickets: number | null;
  purpose: "attack" | "setup";
  team: string[];
  damage: Record<Position, number | null> | null;
  score: number | null;
  /** The move order, as text. */
  rotation: string;
  note: string;
}
export interface RecordInput {
  challengeId: string;
  leaderSlot: number;
  circuit: number;
  gym: string;
  /** null: only some of its runs were seen. */
  cleared: boolean | null;
  runs: RecordRun[];
  /** Percent of extra damage from gear; seen false = an estimate. */
  gear: { move: number | null; sync: number | null; seen: boolean };
  video: string;
  note: string;
}
export interface ClearRecord extends RecordInput {
  id: string;
  createdBy: string | null;
}

export const newRun = (): RecordRun => ({ tickets: 3, purpose: "attack", team: [], damage: null, score: null, rotation: "", note: "" });

/** null when a run's tickets weren't seen. */
export function recordTickets(record: Pick<RecordInput, "runs">): number | null {
  return record.runs.reduce<number | null>((sum, r) => (sum === null || r.tickets === null ? null : sum + r.tickets), 0);
}

export interface Clear { gym: string | null; tickets: number; runs: number }
/** gym null = ours. */
export interface BattleBest {
  /** The cheapest full clear anyone has on record. Ours wins a tie. */
  best: Clear | null;
  ours: Clear | null;
  records: ClearRecord[];
}
export const battleKey = (slot: number, circuit: number) => `${slot}:${circuit}`;

/** Our own clear of a battle. A run that was never reported is missing from its tickets. */
export function ownClear(cell: Pick<CellSummary, "cleared" | "ticketsSpent" | "entries"> | undefined): Clear | null {
  return cell?.cleared && cell.ticketsSpent > 0 ? { gym: null, tickets: cell.ticketsSpent, runs: cell.entries.length } : null;
}

/** Every battle somebody has a record or a clear of, by battleKey. */
export function bestClears(records: readonly ClearRecord[], cells: readonly CellSummary[]): Map<string, BattleBest> {
  const out = new Map<string, BattleBest>();
  const at = (slot: number, circuit: number) => {
    const key = battleKey(slot, circuit);
    if (!out.has(key)) out.set(key, { best: null, ours: null, records: [] });
    return out.get(key)!;
  };
  for (const cell of cells) {
    const ours = ownClear(cell);
    if (ours) Object.assign(at(cell.leaderSlot, cell.circuit), { ours, best: ours });
  }
  for (const record of records) {
    const battle = at(record.leaderSlot, record.circuit), tickets = recordTickets(record);
    battle.records.push(record);
    if (record.cleared !== true || tickets === null) continue;
    const { best } = battle;
    if (!best || tickets < best.tickets || (tickets === best.tickets && best.gym !== null && record.runs.length < best.runs))
      battle.best = { gym: record.gym, tickets, runs: record.runs.length };
  }
  // Full clears first, cheapest on top.
  const rank = (r: ClearRecord) => (r.cleared === true ? recordTickets(r) ?? 900 : 1000);
  for (const battle of out.values()) battle.records.sort((a, b) => rank(a) - rank(b) || a.gym.localeCompare(b.gym));
  return out;
}

/** What a circuit costs at the best clear of each leader, and what it cost us. A total is null until every leader has one. */
export function circuitTotals(battles: ReadonlyMap<string, BattleBest>, slots: readonly number[], circuit: number) {
  const total = (which: "best" | "ours") => {
    const clears = slots.map((s) => battles.get(battleKey(s, circuit))?.[which] ?? null);
    return clears.length && clears.every((c) => c !== null) ? clears.reduce((s, c) => s + c!.tickets, 0) : null;
  };
  return { best: total("best"), ours: total("ours") };
}

/** Known damage of a run, and whether every enemy's is known. */
export function runDamage(run: RecordRun): { total: number; complete: boolean } | null {
  const known = positions.flatMap((p) => run.damage?.[p] ?? []);
  return known.length ? { total: known.reduce((s, n) => s + n, 0), complete: known.length === positions.length } : null;
}

export function gearText({ move, sync, seen }: RecordInput["gear"]) {
  const parts = [move !== null && `+${move}% moves`, sync !== null && `+${sync}% syncs`].filter(Boolean);
  return parts.length ? `${parts.join(", ")}${seen ? "" : " (estimate)"}` : "gear unknown";
}

/** What stops a record from being saved, in words. */
export function recordIssues(record: RecordInput, knowsPair: (id: string) => boolean): string[] {
  const issues: string[] = [];
  const percent = (n: number | null) => n === null || (Number.isFinite(n) && n >= 0 && n <= 100);
  if (!record.gym.trim()) issues.push("Name the gym.");
  if (record.gym.trim().length > 60) issues.push("The gym's name can have 60 characters.");
  if (!Number.isInteger(record.leaderSlot) || record.leaderSlot < 1 || record.leaderSlot > 8) issues.push("Choose a leader.");
  if (!Number.isInteger(record.circuit) || record.circuit < 1 || record.circuit > 60) issues.push("The circuit goes from 1 to 60.");
  if (!percent(record.gear.move) || !percent(record.gear.sync)) issues.push("Gear goes from 0 to 100%.");
  if (record.video && !/^https:\/\/\S+$/.test(record.video)) issues.push("The video link must start with https://.");
  if (record.video.length > 300) issues.push("The video link is too long.");
  if (record.note.length > 1000) issues.push("The note can have 1,000 characters.");
  if (!record.runs.length) issues.push("Add at least one run.");
  if (record.runs.length > MAX_RUNS) issues.push(`A record holds up to ${MAX_RUNS} runs.`);
  record.runs.forEach((run, i) => {
    const say = (text: string) => issues.push(`Run ${i + 1}: ${text}`);
    if (run.tickets !== null && ![1, 2, 3].includes(run.tickets)) say("tickets are 1, 2 or 3.");
    if (run.purpose !== "attack" && run.purpose !== "setup") say("it is an attack or a setup.");
    if (run.team.length > 3) say("a team has up to 3 pairs.");
    const known = run.team.filter((id) => id !== UNKNOWN_PAIR);
    if (new Set(known).size !== known.length) say("a pair is in the team twice.");
    for (const id of known) if (!knowsPair(id)) say(`unknown pair ${id}.`);
    for (const n of [run.score, ...positions.map((p) => run.damage?.[p] ?? null)])
      if (n !== null && (!Number.isFinite(n) || n < 0)) { say("damage and score can't be negative."); break; }
  });
  return issues;
}

/* ---------------- Import file ---------------- */

type Named = { id: string; name: string; leaders: { slotNumber: number; leaderName: string }[] };
/** "Pasio Gym Battle No. 5" → 5. */
export const battleNumber = (name: string) => Number(/No\.\s*(\d+)/i.exec(name)?.[1] ?? NaN);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numberOr = (v: unknown) => (v === null || v === undefined ? null : typeof v === "number" ? v : NaN);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** A link that opens the video where the battle starts (YouTube only). */
export function videoAt(url: string, seconds: number | null) {
  if (!seconds || !/^https:\/\/((www|m)\.)?(youtube\.com|youtu\.be)\//.test(url) || /[?&]t=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}t=${Math.floor(seconds)}s`;
}

/**
 * Reads a file of clears (docs/CLEAR-RECORDS.md). Clears with a problem are left out and named in `problems`; nothing in them is
 * filled in or guessed.
 */
export function parseRecordFile(json: unknown, challenges: readonly Named[], knowsPair: (id: string) => boolean): { records: RecordInput[]; problems: string[] } {
  if (!isObject(json) || json.schemaVersion !== 1 || !Array.isArray(json.clears)) throw new Error('Expected { "schemaVersion": 1, "clears": [...] }.');
  const records: RecordInput[] = [], problems: string[] = [], seen = new Set<string>();
  json.clears.forEach((c: unknown, index) => {
    if (!isObject(c)) return problems.push(`Clear ${index + 1}: not an object.`);
    const where = `Clear ${index + 1} (No. ${c.gymBattle} ${c.leader} C${c.circuit}, ${c.gym})`;
    const matches = challenges.filter((x) => battleNumber(x.name) === c.gymBattle);
    if (matches.length !== 1) return problems.push(`${where}: ${matches.length ? "more than one" : "no"} saved Gym Battle No. ${c.gymBattle}.`);
    const leader = matches[0]!.leaders.find((l) => l.leaderName.toLowerCase() === text(c.leader).toLowerCase());
    if (!leader) return problems.push(`${where}: no leader called ${c.leader} in ${matches[0]!.name}.`);
    if (c.cleared !== true && c.cleared !== false && c.cleared !== null) return problems.push(`${where}: "cleared" must be true, false or null.`);
    const gear = isObject(c.gear) ? c.gear : {};
    const record: RecordInput = {
      challengeId: matches[0]!.id, leaderSlot: leader.slotNumber, circuit: Number(c.circuit), gym: text(c.gym), cleared: c.cleared,
      gear: { move: numberOr(gear.moveDamage), sync: numberOr(gear.syncDamage), seen: gear.seen === true },
      video: videoAt(text(c.video), numberOr(c.videoAt)), note: text(c.note),
      runs: (Array.isArray(c.runs) ? c.runs : []).map((r: unknown) => {
        const run = isObject(r) ? r : {}, damage = isObject(run.damage) ? run.damage : null;
        return {
          tickets: numberOr(run.tickets), purpose: (run.purpose ?? "attack") as RecordRun["purpose"],
          team: Array.isArray(run.team) ? run.team.map(String) : [],
          damage: damage && { center: numberOr(damage.center), left: numberOr(damage.left), right: numberOr(damage.right) },
          score: numberOr(run.score), rotation: text(run.rotation), note: text(run.note),
        };
      }),
    };
    const issues = recordIssues(record, knowsPair), key = recordKey(record);
    if (seen.has(key)) issues.push("this battle is in the file twice for this gym.");
    seen.add(key);
    if (issues.length) problems.push(`${where}: ${issues.join(" ")}`); else records.push(record);
  });
  return { records, problems };
}

/** One gym's battle: what a second import of it replaces. */
export const recordKey = (r: Pick<RecordInput, "challengeId" | "leaderSlot" | "circuit" | "gym">) => [r.challengeId, r.leaderSlot, r.circuit, r.gym].join("|");
