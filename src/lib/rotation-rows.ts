// A rotation as a timeline: one row per stretch between two enemy attacks, with what each action changed and spent, and the state the
// row ends in. States and countdown come from the engine. Where the enemies attack does NOT: the engine has no clock and no enemy
// turns, so rows follow the rule in `usualRows`, or what a planner set by hand.
import type { BattleSession, SessionBattle, SessionEnemy, SessionPairState, SessionTurn } from "@battleplanner/engine";
import { healthOf, startHealth, type EnemyHealth, type TurnHealth } from "./enemy-health";
import { gearTypeName } from "../../shared/gear-sets.mjs";

/* ---------- rows ---------- */
export interface RowStep {
  action: boolean; sync: boolean; /** The pair that acts. */ actor: string;
  /** The enemies lose an attack to a flinch from this action: by its own text, or by a passive of the pair (Staggering). */
  flinch: "move" | "passive" | null;
  /** With `flinch`: only the enemy whose attack was due flinches, not every enemy on the field. */
  one?: boolean;
  /** With `flinch: "move"`: the sync countdown wasn't at 0 before it, so no sync move can use the lost attack. */
  late?: boolean;
  /** The first sync move of an Arc Suit pair, which can't queue a move right after it. */
  busy?: boolean;
}

/** Between two enemy attacks each pair makes one move at most, and a sync move can go in front. */
const MOVES_PER_ROW = 3;

/**
 * Steps (from 0) before which the enemies attack, by Ryan's rule; BattlePlanner's search plays by the same one (turn-order.ts). A row
 * holds one move of each pair, and starts with the sync move if there is one. When every enemy flinches, or the one whose attack is due, that attack is lost and the
 * row goes on; `lost` are those places. The pair that made them flinch can't use that, as the enemies still have trainer moves, unless
 * the flinch comes from its passive. Neither can a sync move, unless one was ready before the move that flinched. After its first sync move an Arc Suit pair waits for the enemies too.
 */
export function usualRows(steps: readonly RowStep[]): { starts: number[]; lost: number[] } {
  const starts: number[] = [], lost: number[] = [];
  let moved: string[] = [], moves = 0, synced = false, free = false;
  let flinch: { held: string | null; one?: boolean; late?: boolean } | null = null;
  steps.forEach((step, i) => {
    if (!step.action) return;
    if (step.sync ? synced || (moves > 0 && !free) : moves === MOVES_PER_ROW || moved.includes(step.actor)) {
      const skipped = flinch !== null && flinch.held !== step.actor && !(step.sync && flinch.late);
      (skipped ? lost : starts).push(i);
      moved = skipped && flinch?.held ? [flinch.held] : [];
      free = skipped && !flinch?.late;
      flinch = skipped || flinch?.one ? null : flinch && { held: null };
      moves = 0;
      synced = false;
    }
    if (step.sync) { synced = true; if (step.busy) moved.push(step.actor); }
    else { moved.push(step.actor); moves++; }
    if (step.flinch) flinch = { held: step.flinch === "move" ? step.actor : null, one: step.one, late: step.flinch === "move" && step.late };
  });
  return { starts, lost };
}

/** The rows as [first step, one past the last step]. */
export const rowRanges = (starts: readonly number[], length: number): [number, number][] => {
  const at = [0, ...[...new Set(starts)].filter((s) => s > 0 && s < length).sort((a, b) => a - b)];
  return length ? at.map((s, i) => [s, at[i + 1] ?? length]) : [];
};

/** Where an action goes: a row (one past the last = a new row) and its position among that row's other actions. */
export interface Place { row: number; at: number }

/** Puts a step somewhere else. `order` lists the steps in their new order; a row left empty is gone. */
export function moveStep(starts: readonly number[], length: number, step: number, to: Place): { order: number[]; starts: number[] } {
  const layout = rowRanges(starts, length).map(([a, b]) => Array.from({ length: b - a }, (_, k) => a + k).filter((i) => i !== step));
  if (!layout[to.row]) layout.push([]);
  layout[Math.min(to.row, layout.length - 1)]!.splice(to.at, 0, step);
  const rows = layout.filter((r) => r.length);
  let at = 0;
  return { order: rows.flat(), starts: rows.map((r) => (at += r.length) - r.length).slice(1) };
}

const rowOf = (ranges: readonly [number, number][], step: number) => ranges.findIndex(([a, b]) => step >= a && step < b);

/** One place earlier or later: past its neighbour, or over the enemies' attack; null at either end. */
export function nextPlace(starts: readonly number[], length: number, step: number, by: -1 | 1): Place | null {
  const ranges = rowRanges(starts, length), row = rowOf(ranges, step);
  const [from, to] = ranges[row]!;
  const inside = step + by;
  if (inside >= from && inside < to) return { row, at: inside - from };
  if (by < 0) return row > 0 ? { row: row - 1, at: from - ranges[row - 1]![0] } : null;
  return row < ranges.length - 1 || to - from > 1 ? { row: row + 1, at: 0 } : null;
}

/** Moves a step to another row without changing the order: the steps between come along. */
export function shiftToRow(starts: readonly number[], length: number, step: number, row: number): number[] {
  const ranges = rowRanges(starts, length), own = rowOf(ranges, step);
  if (row === own) return [...starts];
  const [low, high] = row < own ? [ranges[row]![0], step + 1] : [step, ranges[row]?.[0] ?? length];
  const kept = starts.filter((s) => s <= low || s > high);
  return [...new Set([...kept, row < own ? high : low])].filter((s) => s > 0 && s < length).sort((a, b) => a - b);
}

/** Rows set by hand once the rotation got another step at its end, or lost some there: the last row goes on by the rule. */
export function followRows(starts: readonly number[], steps: readonly RowStep[], added: boolean): number[] {
  const kept = starts.filter((s) => s < steps.length), last = Math.max(0, ...kept), end = steps.length - 1;
  return added && usualRows(steps.slice(last)).starts.includes(end - last) ? [...kept, end] : kept;
}

/** Rows of a rotation's steps as rows of the battle it was played in, which lacks the steps that weren't possible. */
export const rowsInBattle = (starts: readonly number[], turns: readonly (number | null)[]): number[] =>
  [...new Set(rowRanges(starts, turns.length).slice(1).map(([a, b]) => Math.min(...turns.slice(a, b).filter((t) => t !== null))))].filter((t) => t > 0 && Number.isFinite(t)).sort((a, b) => a - b);

const flinching = (e: SessionEnemy) => e.conditions.some((c) => c.toLowerCase() === "flinching");
const standing = (enemies: readonly SessionEnemy[]) => enemies.filter((e) => !e.fainted);
export const madeAllFlinch = (turn: Pick<SessionTurn, "enemiesBefore" | "enemiesAfter">) =>
  standing(turn.enemiesAfter).length > 0 && standing(turn.enemiesAfter).every(flinching) && !standing(turn.enemiesBefore).every(flinching);

/** Whether the enemies lose an attack to a flinch from this action. Whose attack is due is known to the engine, in a battle where the enemies move. */
function flinchOf(turn: SessionTurn): Pick<RowStep, "flinch" | "one" | "late"> {
  const late = turn.before.syncCountdown > 0;
  if (madeAllFlinch(turn)) return { flinch: turn.selectedOutcomeIds.some((id) => id.includes(":condition:Flinching")) ? "move" : "passive", late };
  const lost = turn.after.enemyClock?.order.flinch;
  if (!lost?.one || !turn.enemiesAfter.some((e, i) => flinching(e) && !flinching(turn.enemiesBefore[i]!))) return { flinch: null };
  return { flinch: lost.held ? "move" : "passive", one: true, late };
}

/** What the rule needs to know of each step; `turn` is null for one that wasn't possible. */
export const rowSteps = ({ builds }: Pick<BattleSession, "builds">, steps: readonly { kind: string; turn: SessionTurn | null }[]): RowStep[] =>
  steps.map(({ kind, turn }) => ({ action: kind === "action" && turn !== null, sync: turn?.action.kind === "sync", actor: turn?.action.actorPairId ?? "",
    busy: turn?.action.kind === "sync" && !turn.before.pairStates[turn.action.actorPairId]?.syncsUsed && builds.some(({ pair }) => pair.id === turn.action.actorPairId && pair.displayName.startsWith("Arc Suit")),
    ...(turn ? flinchOf(turn) : { flinch: null }) }));

/* ---------- state ---------- */
export type EffectIcon = "smun" | "pmun" | "syncmun" | "seun" | "break-physical" | "break-special" | "rebuff" | "attack" | "special-attack" | "defense" | "special-defense" | "speed" | "crit"
  | "form" | "status" | "field" | "circle" | "reduction";
export interface Effect {
  key: string;
  /** Short, as players write it. */
  label: string;
  full: string;
  /** Null: it is there or it isn't. */
  value: number | null;
  /** Written with its sign, like a stat rank. */
  signed: boolean;
  icon: EffectIcon;
  typeId?: number;
  /** Of weather, terrain and zone: how long it lasts in all, with every time it was set again. None = no time limit. */
  seconds?: number;
  /** Of a circle: which of Physical, Special and Defensive are up. */
  kinds?: string[];
}
const count = (key: string, label: string, full: string, value: number | undefined, icon: EffectIcon): Effect[] => (value ? [{ key, label, full, value, signed: false, icon }] : []);
const rank = (key: string, label: string, full: string, value: number | undefined, icon: EffectIcon, typeId?: number): Effect[] =>
  (value ? [{ key, label, full, value, signed: true, icon, ...(typeId ? { typeId } : {}) }] : []);
const flag = (key: string, label: string, full: string, on: unknown, icon: EffectIcon): Effect[] => (on ? [{ key, label, full, value: null, signed: false, icon }] : []);

export const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
/** "50s", "2m", "2m 30s". */
export const minutes = (seconds: number) => [seconds >= 60 ? `${Math.floor(seconds / 60)}m` : "", seconds % 60 ? `${seconds % 60}s` : ""].filter(Boolean).join(" ");
export const effectText = (e: Effect, name = e.label) => (e.value === null ? `${name}${e.seconds ? ` ${minutes(e.seconds)}` : ""}` : `${name} ${e.signed ? signed(e.value) : e.value}`);

/** Of a pair, these rarely decide the damage: listed only where everything is. */
export const isMinor = (side: string, e: Effect) => side === "pairs" && ["spe", "def", "spd"].includes(e.key.replace("ended:", ""));

/** What a pair has on it, most important for damage first. */
export function pairEffects(p: SessionPairState | undefined, baseForm?: string): Effect[] {
  if (!p) return [];
  return [
    ...count("smun", "SMUN", "Special Moves Up Next", p.specialMovesUpNext, "smun"), ...count("pmun", "PMUN", "Physical Moves Up Next", p.physicalMovesUpNext, "pmun"),
    ...count("syncmun", "Sync MUN", "Sync Move Up Next", p.syncMoveUpNext, "syncmun"), ...flag("seun", "SEUN", "Supereffective Up Next", p.superEffectiveUpNext, "seun"),
    ...rank("spa", "Sp. Atk", "Special Attack", p.specialAttackRank, "special-attack"), ...rank("atk", "Atk", "Attack", p.attackRank, "attack"), ...rank("crit", "Crit", "Critical-hit rate", p.criticalRateRank, "crit"),
    ...(p.statusConditions ?? []).flatMap((s) => flag(`status:${s}`, s, s, true, "status")), ...flag("confused", "Confused", "Confused", p.confused, "status"),
    ...flag("trapped", "Trapped", "Trapped", p.trapped, "status"), ...flag("flinching", "Flinching", "Flinching", p.flinching, "status"),
    ...(p.form && p.form !== baseForm ? flag(`form:${p.form}`, p.form, `Form: ${p.form}`, true, "form") : []),
    ...rank("spe", "Speed", "Speed", p.speedRank, "speed"), ...rank("def", "Def", "Defense", p.defenseRank, "defense"), ...rank("spd", "Sp. Def", "Special Defense", p.specialDefenseRank, "special-defense"),
  ];
}

export function enemyEffects(battle: SessionBattle, enemy: SessionEnemy): Effect[] {
  const breaks = battle.opponentBreaks?.[enemy.id];
  return [
    ...flag("fainted", "Fainted", "Fainted", enemy.fainted, "status"),
    ...flag("break-special", "Sp. Break", "Special Break", breaks?.special, "break-special"), ...flag("break-physical", "Ph. Break", "Physical Break", breaks?.physical, "break-physical"),
    ...Object.entries(enemy.typeRebuffRanks).flatMap(([type, n]) => rank(`rebuff:${type}`, `${gearTypeName(Number(type))} Rebuff`, `${gearTypeName(Number(type))} Type Rebuff`, n, "rebuff", Number(type))),
    ...rank("spd", "Sp. Def", "Special Defense", enemy.specialDefenseRank, "special-defense"), ...rank("def", "Def", "Defense", enemy.defenseRank, "defense"),
    ...enemy.conditions.flatMap((c) => flag(`status:${c}`, c, c, true, "status")),
    ...rank("spa", "Sp. Atk", "Special Attack", enemy.specialAttackRank, "special-attack"), ...rank("atk", "Atk", "Attack", enemy.attackRank, "attack"),
  ];
}

/** The weather an action put up ("sun"), if it did. */
export const weatherSet = ({ before, after }: Pick<SessionTurn, "before" | "after">) =>
  (after.fieldApplications ?? []).slice(before.fieldApplications?.length ?? 0).filter((f) => f.kind === "weather").at(-1)?.id ?? null;

/** Terrain, weather and zone, then circles, then what protects the team. The three kinds of one circle are one entry. */
export function fieldEffects(battle: SessionBattle): Effect[] {
  const circles = new Map<string, string[]>();
  const [ground, other]: Effect[][] = [[], []];
  for (const f of battle.fields) {
    const circle = f.kind === "circle" ? f.id.match(/^(.*) \((.+)\)$/) : null;
    if (circle) circles.set(circle[1]!, [...(circles.get(circle[1]!) ?? []), circle[2]!]);
    else if (["terrain", "weather", "zone"].includes(f.kind)) {
      const name = f.variant === "ex" ? `EX ${f.id}` : f.id;
      const off = f.kind === "weather" && battle.weatherWearsOff;
      ground!.push(...flag(`${f.kind}:${name}`, off ? `${name} (wears off)` : name, off ? `${name}, has to wear off before the hits: no damage counts it` : name, true, "field")
        .map((e) => ({ ...e, ...(f.totalDurationSeconds ? { seconds: f.totalDurationSeconds } : {}) })));
    } else other!.push(...flag(`${f.side}:${f.id}`, `${f.side === "allies" ? "" : "Enemy "}${f.id.replace("Damage Reduction", "DR")}`, `${f.id} for ${f.side === "allies" ? "the team" : "the enemies"}`, true, "reduction"));
  }
  return [...ground!, ...[...circles].flatMap(([name, kinds]) => {
    const all = kinds.length === 3;
    return flag(`circle:${name}:${kinds.join()}`, all ? name : `${name} (${kinds.join(", ")})`, `${name}: ${kinds.join(", ")}`, true, "circle").map((e) => ({ ...e, kinds }));
  }), ...other!];
}

/* ---------- who has it ---------- */
export type Side = "pairs" | "enemies" | "field";
export interface EffectLine {
  side: Side;
  /** A pair's engine id, or "all" / "center" / "sides" / an enemy's id, or "field". */
  who: string;
  effects: (Effect & { change: "new" | "kept" })[];
}
interface Holder { side: Side; who: string; effects: Effect[] }

export const sameEffect = (a: Effect | undefined, b: Effect | undefined) => a?.value === b?.value && a?.seconds === b?.seconds && Boolean(a) === Boolean(b);

/** Enemies that share an effect are named once: all of them, else the two sides together, else each on its own. */
function groupEnemies(enemies: readonly SessionEnemy[], of: (e: SessionEnemy) => Effect[]): Holder[] {
  const up = standing(enemies);
  const lists = up.map((e) => ({ id: e.id, effects: of(e) }));
  if (!lists.length) return [];
  const shared = (group: typeof lists) => group[0]!.effects.filter((e) => group.every((l) => sameEffect(l.effects.find((x) => x.key === e.key), e)));
  const all = shared(lists);
  const center = enemies[0]?.id;
  const rest = lists.map((l) => ({ ...l, effects: l.effects.filter((e) => !all.some((a) => a.key === e.key)) }));
  const sides = rest.filter((l) => l.id !== center);
  const both = sides.length > 1 ? shared(sides) : [];
  return [
    { who: "all", effects: all }, ...rest.filter((l) => l.id === center).map((l) => ({ who: "center", effects: l.effects })), { who: "sides", effects: both },
    ...sides.map((l) => ({ who: l.id, effects: l.effects.filter((e) => !both.some((b) => b.key === e.key)) })),
  ].filter((l) => l.effects.length).map((l) => ({ side: "enemies" as const, ...l }));
}

interface Snapshot { battle: SessionBattle; enemies: SessionEnemy[] }
type Forms = Readonly<Record<string, string | undefined>>;

/** The whole state, with what is new since `since`. */
export function stateLines(now: Snapshot, since: Snapshot, pairIds: readonly string[], baseForms: Forms = {}, hidden: ReadonlySet<string> = new Set()): EffectLine[] {
  const mark = (effects: Effect[], old: (key: string) => Effect | undefined) => effects.filter((e) => !hidden.has(e.key)).map((e) => ({ ...e, change: sameEffect(e, old(e.key)) ? "kept" as const : "new" as const }));
  const oldEnemies = standing(now.enemies).map((e) => ({ id: e.id, effects: enemyEffects(since.battle, since.enemies.find((x) => x.id === e.id) ?? e) }));
  const members = (who: string) => oldEnemies.filter((e) => who === "all" || (who === "center" ? e.id === now.enemies[0]?.id : who === "sides" ? e.id !== now.enemies[0]?.id : e.id === who));
  const oldField = fieldEffects(since.battle);
  return [
    ...groupEnemies(now.enemies, (e) => enemyEffects(now.battle, e)).map((l) => ({ ...l, effects: mark(l.effects, (key) => {
      const old = members(l.who).map((e) => e.effects.find((x) => x.key === key));
      return old.every((o) => sameEffect(o, old[0])) ? old[0] : undefined;
    }) })),
    ...pairIds.map((id) => ({ side: "pairs" as const, who: id, effects: mark(pairEffects(now.battle.pairStates[id], baseForms[id]), (key) => pairEffects(since.battle.pairStates[id], baseForms[id]).find((e) => e.key === key)) })),
    { side: "field" as const, who: "field", effects: mark(fieldEffects(now.battle), (key) => oldField.find((e) => e.key === key)) },
  ].filter((l) => l.effects.length);
}

/** Boosts the action spent, and the Break it hit into. */
export function spentEffects(turn: Pick<SessionTurn, "action" | "before" | "perEnemy">): Effect[] {
  const own = pairEffects(turn.before.pairStates[turn.action.actorPairId]);
  const { kind, damageCategory: category } = turn.action;
  const keys = kind === "sync" ? ["syncmun", "seun"] : kind === "max" ? ["seun"] : category === "special" ? ["smun", "seun"] : category === "physical" ? ["pmun", "seun"] : [];
  if (!turn.perEnemy.length) return [];
  const broken = kind !== "sync" && kind !== "max" && (category === "special" || category === "physical") && turn.perEnemy.some((h) => turn.before.opponentBreaks?.[h.targetId]?.[category]);
  return [...own.filter((e) => keys.includes(e.key)),
    ...(broken ? flag(`break-${category}`, category === "special" ? "Sp. Break" : "Ph. Break", category === "special" ? "Special Break" : "Physical Break", true, category === "special" ? "break-special" : "break-physical") : [])];
}

/** What the action changed, as differences (SMUN +2); an effect that ended has `ended`. A boost the action spent is not listed again. */
export interface ChangeLine { side: Side; who: string; effects: (Effect & { ended: boolean })[] }
export function turnChanges(turn: Pick<SessionTurn, "action" | "before" | "after" | "enemiesBefore" | "enemiesAfter" | "perEnemy">, pairIds: readonly string[], baseForms: Forms = {}): ChangeLine[] {
  const spent = new Set(spentEffects(turn).map((e) => e.key));
  const diff = (before: Effect[], after: Effect[], used = new Set<string>()): Effect[] => {
    const out: Effect[] = [];
    for (const e of after) {
      const old = used.has(e.key) ? undefined : before.find((b) => b.key === e.key);
      if (e.value === null) { if (!sameEffect(old, e)) out.push(e); } else if (e.value !== (old?.value ?? 0)) out.push({ ...e, value: e.value - (old?.value ?? 0), signed: true });
    }
    for (const b of before) if (!used.has(b.key) && !b.key.startsWith("form:") && !after.some((a) => a.key === b.key)) { const { seconds: _over, ...rest } = b; out.push({ ...rest, value: null, key: `ended:${b.key}` }); }
    return out;
  };
  const line = ({ side, who, effects }: Holder): ChangeLine => ({ side, who, effects: effects.map((e) => ({ ...e, ended: e.key.startsWith("ended:") })) });
  const pairs = pairIds.map((id) => ({ side: "pairs" as const, who: id,
    effects: diff(pairEffects(turn.before.pairStates[id], baseForms[id]), pairEffects(turn.after.pairStates[id], baseForms[id]), id === turn.action.actorPairId ? spent : undefined) }));
  const team = pairs.length > 1 ? pairs[0]!.effects.filter((e) => pairs.every((p) => sameEffect(p.effects.find((x) => x.key === e.key), e))) : [];
  const enemies = groupEnemies(turn.enemiesAfter, (e) => diff(enemyEffects(turn.before, turn.enemiesBefore.find((x) => x.id === e.id) ?? e), enemyEffects(turn.after, e)));
  return [
    { side: "pairs" as const, who: "all", effects: team }, ...pairs.map((p) => ({ ...p, effects: p.effects.filter((e) => !team.some((t) => t.key === e.key)) })),
    ...enemies, { side: "field" as const, who: "field", effects: diff(fieldEffects(turn.before), fieldEffects(turn.after)) },
  ].filter((l) => l.effects.length).map(line);
}

/* ---------- sync countdown ---------- */
const FULL_COUNTDOWN = 9;
const reasons = (history: readonly string[], pattern: RegExp) => {
  const by = new Map<string, number>();
  for (const line of history) {
    const m = line.match(pattern);
    if (m) by.set(m[1]!, (by.get(m[1]!) ?? 0) + Number(m[2]));
  }
  return [...by].map(([name, less]) => ({ name, less }));
};
/** Why the countdown doesn't start at 9: Head Start and the like, several of one level added up. */
export const startCountdown = (battle: SessionBattle) => ({ from: FULL_COUNTDOWN, to: battle.syncCountdown, reasons: reasons(battle.history, /^entry:countdown:(.+):(\d+)$/) });
/** What shortened the countdown right after this sync move, such as Adrenaline. */
export const syncCountdownReasons = (turn: Pick<SessionTurn, "before" | "after">) => reasons(turn.after.history.slice(turn.before.history.length), /^first-sync:countdown:(.+):(\d+)$/);

/* ---------- the timeline ---------- */
export interface TimelineStep { index: number; turn: SessionTurn | null; /** The enemies after it. */ after: TurnHealth | null; /** Enemies it brought down. */ downed: string[]; /** The enemies' attack right before this step is lost to flinching. */ lostBefore: boolean }
export interface TimelineRow {
  steps: TimelineStep[];
  /** Countdown at the start, then before and after each sync move, then at the end. */
  countdown: number[];
  buffs: [number, number];
  damage: number;
  state: EffectLine[];
  /** What the enemies have left at its end. */
  health: EnemyHealth[];
}
export interface Timeline { rows: TimelineRow[]; /** The rows the rule gives. */ usual: number[]; starts: number[]; /** The step before which the enemies stop flinching. */ flinchEnd: number; start: { health: EnemyHealth[]; state: EffectLine[]; countdown: ReturnType<typeof startCountdown> } }

/** Conditions that are over at a step although the engine still has them. */
export const hiddenAt = (step: number, flinchEnd: number): ReadonlySet<string> => new Set(step >= flinchEnd ? ["status:Flinching"] : []);

export function timelineOf(session: BattleSession, steps: readonly { kind: string; turn: number | null; damage: number }[], custom: readonly number[] | null = null): Timeline {
  const pairIds = session.builds.map((b) => b.pair.id);
  const baseForms = Object.fromEntries(session.builds.map((b) => [b.pair.id, b.pair.baseForm]));
  const turns = steps.map((s) => (s.turn === null ? null : session.history[s.turn] ?? null));
  const health = healthOf(session), full = startHealth(session);
  let left = full;
  const usual = usualRows(rowSteps(session, steps.map((s, i) => ({ kind: s.kind, turn: turns[i]! }))));
  const starts = custom ? [...custom] : usual.starts;
  const opening: Snapshot = { battle: session.initialBattle, enemies: session.initialEnemies };
  let now = opening;
  // Flinching costs the enemies one attack; the engine keeps the condition, which would look as if they flinch for good.
  const flinchedIn = turns.findIndex((t) => t !== null && madeAllFlinch(t));
  const flinchEnd = flinchedIn < 0 ? Infinity : usual.lost.find((i) => i > flinchedIn) ?? starts.find((i) => i > flinchedIn) ?? Infinity;
  const rows = rowRanges(starts, steps.length).map(([from, to]): TimelineRow => {
    const before = now;
    const own = Array.from({ length: to - from }, (_, k) => from + k);
    const countdown = [before.battle.syncCountdown];
    let last = countdown[0]!;
    const played = own.map((index): TimelineStep => {
      const at = steps[index]!.turn, after = at === null ? null : health[at] ?? null, was = left;
      if (after) left = after.health;
      return { index, turn: turns[index] ?? null, after, downed: left.filter((e, i) => e.down && !was[i]!.down).map((e) => e.label), lostBefore: index > from && usual.lost.includes(index) };
    });
    for (const i of own) {
      const turn = turns[i];
      if (!turn) continue;
      if (turn.action.kind === "sync") { if (last !== countdown.at(-1)) countdown.push(last); countdown.push(turn.after.syncCountdown); }
      last = turn.after.syncCountdown;
      now = { battle: turn.after, enemies: turn.enemiesAfter };
    }
    if (last !== countdown.at(-1)) countdown.push(last);
    return {
      steps: played, countdown, health: left,
      buffs: [before.battle.syncBuffRanks, now.battle.syncBuffRanks], damage: own.reduce((s, i) => s + steps[i]!.damage, 0),
      state: stateLines(now, before, pairIds, baseForms, hiddenAt(to - 1, flinchEnd)),
    };
  });
  return { rows, usual: usual.starts, starts, flinchEnd, start: { health: full, state: stateLines(opening, opening, pairIds, baseForms), countdown: startCountdown(session.initialBattle) } };
}

/** The row starts after splitting before a step, or joining a step's row with the one above. */
export const toggleRow = (starts: readonly number[], step: number) => (starts.includes(step) ? starts.filter((s) => s !== step) : [...starts, step].sort((a, b) => a - b));
