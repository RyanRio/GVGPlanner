// A rotation = the recorded steps of a simulated battle (who used what, on whom, and which procs happened). This plays the
// same steps again from another start: other builds, or the same builds with the steps edited. Pure: the engine is passed in.
//
// The engine has no clock for the move gauge: it only spends it. So a move that costs more than is left waits for the gauge it
// lacks (withGauge), and the waiting is counted. Any other step a build can't do (no MP left, sync countdown not at 0, a move it
// doesn't have) is skipped and flagged, never guessed around, and the rest goes on. Comparing players, a sync move whose countdown
// isn't at 0 yet comes as soon as it is (delaySync), as a player would do it.
//
// Enemies whose HP is used up leave the field (enemy-health.ts): moves aimed at them go to the next one standing, and what comes after
// the last one fell is left out.
import { readParameter } from "./battle-parameters";
import type { ActionPreview, BattleSession, SessionAction } from "@battleplanner/engine";
import { hitRolls, type DamageStats } from "./damage-distribution";
import { allDown, faintEnemies, faintLuck, isFaintPick, healthAtEnd, isGamble, keepHealth, luckLine, readTurn, settleTurn, type Carried, type EnemyHealth, type FaintCall, type TurnHealth } from "./enemy-health";
import { breakName, MOVE_BREAKS, readBreaks, readConditions, readEnemyPlaces, type EnemySetupState } from "./battle-engine-bridge";
import { readEnemyMoves } from "./enemy-moves";
import { GEAR_SLOTS, normalizeGearSlots, type GearSlots } from "../../shared/gear-sets.mjs";

type Engine = Pick<typeof import("@battleplanner/engine"),
  "previewAction" | "resolveVariableGaugeAction" | "defaultSelection" | "commitAction" | "recordHp" | "recordForm" | "clearEnemyCondition" | "endBreak" | "toggleFainted" | "setTarget" | "enemiesActBefore">;

interface StepBase { label: string; actorId: string; note: string; durationSeconds: number; observed: number | null }
export type RotationStep = StepBase & (
  | { kind: "action"; actionId: string; targetId: string | null; selected: string[] }
  | { kind: "hp"; percent: number }
  | { kind: "form"; form: string }
  | { kind: "condition"; enemyId: string; condition: string }
  | { kind: "fainted"; enemyId: string; fainted: boolean }
  | { kind: "unsupported" });

/** The steps of a recorded battle. Events are told apart by the labels BattlePlanner's session module gives them. */
export function rotationSteps(session: BattleSession): RotationStep[] {
  return session.history.map((turn): RotationStep => {
    const { action } = turn;
    const base = { label: action.label, actorId: action.actorPairId, note: turn.note, durationSeconds: turn.durationSeconds, observed: turn.observedDamage };
    if (session.actions.some((a) => a.id === action.id && a.actorPairId === action.actorPairId))
      return { ...base, kind: "action", actionId: action.id, targetId: turn.targetId, selected: [...turn.selectedOutcomeIds] };
    const hp = action.label.match(/^HP ([\d.]+)%$/);
    if (hp) return { ...base, kind: "hp", percent: Number(hp[1]) };
    if (action.label.startsWith("Form: ")) return { ...base, kind: "form", form: action.label.slice(6) };
    const field = action.label.match(/ (fainted|back on the field)$/);
    if (field && session.enemies.some((e) => e.id === action.actorPairId)) return { ...base, kind: "fainted", enemyId: action.actorPairId, fainted: field[1] === "fainted" };
    const enemy = session.enemies.find((e) => action.label.startsWith(`${e.label} `) && action.label.endsWith(" ended"));
    if (enemy) return { ...base, kind: "condition", enemyId: enemy.id, condition: action.label.slice(enemy.label.length + 1, -" ended".length) };
    return { ...base, kind: "unsupported" };
  });
}

/** The same battle before its first step. */
export function rewindSession(session: BattleSession): BattleSession {
  const enemies = structuredClone(session.initialEnemies);
  const first = enemies.find((e) => !e.fainted) ?? enemies[0]!;
  return { ...session, battle: structuredClone(session.initialBattle), enemies, target: first.id, history: [],
    context: { ...session.context, enemy: first } as BattleSession["context"] };
}

export interface ReplayedStep {
  status: "done" | "skipped";
  notes: string[];
  /** Gauge the player had to wait for before this move. */
  waited: number;
  /** Position in the replayed session's history; null when skipped. */
  turn: number | null;
  /** Left out because every enemy was down already. */
  over: boolean;
  /** Enemies this may have brought down. */
  calls: FaintCall[];
  /** Outcomes that were ticked although they were down to chance. */
  chance: string[];
  /** Those outcomes in words, each with its chance. */
  luck: string[];
}

/** "Proc (30%): MP +1" as "30% chance: MP +1". */
export const luckText = (label: string) => label.replace(/^(Passive )?Proc \((.+?%)\): /, "$2 chance: ");
/** How likely all of it happens, as a share of 1; null when an effect doesn't say its chance. */
export const luckOdds = (steps: readonly { luck: readonly string[] }[]): number | null => {
  const chances = steps.flatMap((s) => s.luck).map((l) => Number(l.match(/([\d.]+)% chance/)?.[1] ?? NaN) / 100);
  return chances.some(Number.isNaN) ? null : chances.reduce((a, b) => a * b, 1);
};

/**
 * Preview an action, first waiting for the gauge it lacks. A move that uses "up to N" gauge slots uses all N. Commit the preview on the returned session.
 */
export function withGauge(engine: Pick<Engine, "previewAction" | "resolveVariableGaugeAction">, session: BattleSession, picked: SessionAction): { session: BattleSession; preview: ActionPreview; waited: number } {
  const action = picked.variableGauge ? engine.resolveVariableGaugeAction(picked, picked.variableGauge.maximum) : picked;
  try {
    return { session, preview: engine.previewAction(session, action), waited: 0 };
  } catch (e) {
    const short = message(e).match(/needs (\d+) gauge; only (\d+)/);
    if (!short) throw e;
    const ready = { ...session, battle: { ...session.battle, moveGauge: Number(short[1]) } };
    return { session: ready, preview: engine.previewAction(ready, action), waited: Number(short[1]) - Number(short[2]) };
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const COUNTDOWN = /cannot sync with \d+ countdown/;

/**
 * The ids of MP and gauge refreshes end in the passive's position in the build ("10159:mp-refresh:38"), which moves when BattlePlanner
 * reads another passive differently. A recorded refresh that isn't offered is the same move's next one that is.
 */
export function currentRefreshIds(recorded: readonly string[], offered: readonly string[]): string[] {
  const free = offered.filter((id) => !recorded.includes(id));
  return recorded.map((id) => {
    const move = id.match(/^.+:(?:mp|gauge)-refresh:(?=\d+$)/)?.[0];
    if (!move || offered.includes(id)) return id;
    const at = free.findIndex((other) => other.startsWith(move) && /^\d+$/.test(other.slice(move.length)));
    return at < 0 ? id : free.splice(at, 1)[0];
  });
}

/** What an action does on a battle as it stands; who it brings down comes after it. */
interface Acted { session: BattleSession; notes: string[]; waited: number; chance: string[]; luck: string[] }
/** `light` = the turn shares the battle before and after with the sessions instead of having its own copies, and which way to count an enemy that may be down isn't in it. */
function act(engine: Engine, session: BattleSession, step: Extract<RotationStep, { kind: "action" }>, light = false): Acted {
  const notes: string[] = [];
  const action = session.actions.find((a) => a.id === step.actionId && a.actorPairId === step.actorId);
  if (!action) throw new Error("This build doesn't have the move.");
  let from = session;
  if (step.targetId && step.targetId !== from.target && from.enemies.some((e) => e.id === step.targetId && !e.fainted)) from = engine.setTarget(from, step.targetId);
  const ready = withGauge(engine, from, action);
  const { preview } = ready;
  const offered = new Set(preview.outcomes.map((o) => o.id));
  const recorded = currentRefreshIds(step.selected, preview.outcomes.map((o) => o.id));
  const selected = [...new Set([...engine.defaultSelection(preview), ...recorded.filter((id) => offered.has(id))])];
  const picks = recorded.filter(isFaintPick);
  const missing = recorded.filter((id) => !offered.has(id)).length - picks.length;
  if (missing) notes.push(`${missing} recorded effect${missing > 1 ? "s don't" : " doesn't"} happen with this build.`);
  const lucky = preview.outcomes.filter((o) => o.optional && selected.includes(o.id));
  const after = light ? commitLight(engine, ready.session, preview, selected, step)
    : engine.commitAction(ready.session, preview, { selected: [...selected, ...picks], observedDamage: step.observed, durationSeconds: step.durationSeconds, note: step.note });
  const aimed = from.enemies.find((e) => e.id === step.targetId);
  if (aimed?.fainted && preview.hitIds.length === 1) notes.push(`${aimed.label} is down, so it goes to ${from.enemies.find((e) => e.id === preview.hitIds[0])?.label}.`);
  return { session: after, notes, waited: ready.waited, chance: lucky.map((o) => o.id), luck: lucky.map((o) => luckText(o.label)) };
}
/** commitAction with a turn that doesn't copy the battle: nothing changes a session once it is there. */
function commitLight(engine: Engine, session: BattleSession, preview: ActionPreview, selected: string[], { observed, durationSeconds, note }: RotationStep): BattleSession {
  const met = engine.enemiesActBefore(session, preview.action), after = engine.commitAction(met, preview, { selected, durationSeconds, record: false }), rolls = preview.across?.total ?? [], chosen = new Set(selected);
  const range: [number, number] | null = rolls.length ? [rolls[0]!.damage, rolls.at(-1)!.damage] : null;
  return { ...after, history: [...session.history, {
    action: { ...preview.action, selectedOutcomeIds: selected }, before: met.battle, enemiesBefore: session.enemies, after: after.battle, enemiesAfter: after.enemies,
    targetId: preview.hitIds.length ? after.target : null, range, rolls, calculatedDamage: range?.[1] ?? 0, observedDamage: observed ?? null, durationSeconds, note, selectedOutcomeIds: selected,
    perEnemy: (preview.across?.perEnemy ?? []).map(({ targetId, rolls }) => ({ targetId, rolls, range: [rolls[0]!.damage, rolls.at(-1)!.damage] as [number, number] })),
    outcomes: preview.outcomes.filter((o) => !o.optional || chosen.has(o.id)).map((o) => o.label),
  }] } as BattleSession;
}

/**
 * What the engine said about steps it was asked before, by the battle they were played on. The engine doesn't know how much HP an enemy
 * has, only who is still there, so the same attack on enemies with more HP is the same up to where another one falls.
 */
export class Replays {
  private done = new WeakMap<BattleSession, Map<string, Acted | Error>>();
  private keys = new WeakMap<RotationStep, string>();
  private fallen = new WeakMap<BattleSession, Map<string, BattleSession>>();
  /** Steps worked out so far. */
  steps = 0;
  act(engine: Engine, session: BattleSession, step: Extract<RotationStep, { kind: "action" }>): Acted {
    let known = this.done.get(session);
    if (!known) this.done.set(session, (known = new Map()));
    // Which way to count an enemy that may be down is nothing to the engine.
    let key = this.keys.get(step);
    if (key === undefined) this.keys.set(step, (key = JSON.stringify({ ...step, selected: step.selected.filter((id) => !isFaintPick(id)) })));
    let is = known.get(key);
    if (!is) {
      try { is = act(engine, session, step, true); this.steps++; } catch (e) { is = e instanceof Error ? e : new Error(String(e)); }
      known.set(key, is);
    }
    if (is instanceof Error) throw is;
    return is;
  }
  faint(session: BattleSession, ids: readonly string[]): BattleSession {
    let known = this.fallen.get(session);
    if (!known) this.fallen.set(session, (known = new Map()));
    const key = ids.join();
    if (!known.has(key)) known.set(key, faintEnemies(session, ids));
    return known.get(key)!;
  }
}

/** `replays` = with what was worked out before; `health` = what the enemies start with, when that isn't in `start`. */
export function replayRotation(engine: Engine, start: BattleSession, steps: readonly RotationStep[], { delaySync = false, replays, health: from }: { delaySync?: boolean; replays?: Replays; health?: EnemyHealth[] } = {}): { session: BattleSession; steps: ReplayedStep[] } {
  let session = start;
  let health = from ?? healthAtEnd(start);
  const first = health, turns: TurnHealth[] = [];
  const play = (step: RotationStep): ReplayedStep => {
    let chance: string[] = [];
    let luck: string[] = [];
    let notes: string[] = [];
    let waited = 0;
    let calls: FaintCall[] = [];
    if (step.kind !== "fainted" && allDown(session)) return { status: "skipped", notes: ["Every enemy is down already."], waited: 0, turn: null, chance: [], luck: [], calls, over: true };
    const before = session.history.length;
    try {
      if (step.kind === "action") {
        const acted = replays ? replays.act(engine, session, step) : act(engine, session, step);
        ({ waited, chance } = acted);
        notes = [...acted.notes];
        ({ session, health, calls } = replays ? settleTurn(acted.session, health, { picks: step.selected, faint: (s, ids) => replays.faint(s, ids) }) : settleTurn(acted.session, health));
        luck = [...acted.luck, ...calls.filter(isGamble).map(faintLuck)];
      } else if (step.kind === "hp") session = engine.recordHp(session, step.actorId, step.percent);
      else if (step.kind === "form") session = engine.recordForm(session, step.actorId, step.form);
      else if (step.kind === "condition") {
        const over = MOVE_BREAKS.find((b) => breakName(b) === step.condition);
        if (over) {
          if (!session.battle.opponentBreaks?.[step.enemyId]?.[over]) return { status: "skipped", notes: [`${step.condition} is over already.`], waited: 0, turn: null, chance, luck, calls, over: false };
          session = engine.endBreak(session, step.enemyId, over);
        } else if (session.enemies.find((e) => e.id === step.enemyId)?.conditions.includes(step.condition)) session = engine.clearEnemyCondition(session, step.enemyId, step.condition);
        else return { status: "skipped", notes: [`The enemy isn't ${step.condition.toLowerCase()} here.`], waited: 0, turn: null, chance, luck, calls, over: false };
      } else if (step.kind === "fainted") {
        // Only an enemy without a known HP comes back: the others went down by the damage.
        const enemy = session.enemies.find((e) => e.id === step.enemyId);
        if (enemy && Boolean(enemy.fainted) !== step.fainted && (step.fainted || !enemy.maxHp)) {
          session = engine.toggleFainted(session, step.enemyId);
          health = readTurn(health, session.history.at(-1)!).health;
        }
      } else throw new Error("This kind of event can't be replayed.");
    } catch (e) {
      return { status: "skipped", notes: [message(e)], waited: 0, turn: null, chance: [], luck: [], calls: [], over: false };
    }
    if (session.history.length > before) turns.push({ health, calls });
    return { status: "done", notes, waited, turn: session.history.length > before ? session.history.length - 1 : null, chance, luck, calls, over: false };
  };
  const replayed: ReplayedStep[] = [];
  let late: number[] = [];
  steps.forEach((step, i) => {
    replayed[i] = play(step);
    if (delaySync && replayed[i].status === "skipped" && COUNTDOWN.test(replayed[i].notes[0] ?? "")) late.push(i);
    else if (step.kind === "action") {
      late = late.filter((j) => {
        const again = play(steps[j]!);
        if (again.status === "skipped") return true;
        replayed[j] = { ...again, notes: [`Ready only after step ${i + 1}.`, ...again.notes] };
        return false;
      });
    }
  });
  if (replays) session = keepHealth({ ...session, history: [...session.history], carried: first } as BattleSession & Carried, turns);
  return { session, steps: replayed };
}

/** Average damage of one recorded turn per enemy (each enemy rolls on its own; no HP cap). */
export function turnDamage(turn: BattleSession["history"][number]): Record<string, number> {
  return Object.fromEntries(turn.perEnemy.map((hit) => { const rolls = hitRolls(hit); return [hit.targetId, rolls.reduce((s, r) => s + r, 0) / rolls.length]; }));
}

export interface RunStep { status: ReplayedStep["status"]; notes: string[]; damage: number; /** Position in the battle's history; null when skipped. */ turn: number | null; waited: number; /** What had to happen by chance. */ luck: string[]; /** Left out because every enemy was down already. */ over: boolean }
export interface RotationRun {
  /** Averages, capped at each enemy's HP. */
  total: number;
  center: number;
  sides: number;
  stats: DamageStats;
  /** Gauge waited for over the whole rotation. */
  waited: number;
  enemies: { id: string; label: string; mean: number; maxHp: number | null }[];
  steps: RunStep[];
}

/**
 * What the comparison shows of a replayed rotation. `baseline` = the recorded rotation's own replay: an effect that was certain
 * there but is down to chance here is called out, since the replay lets it happen.
 */
export function summarizeRun(replay: ReturnType<typeof replayRotation>, steps: readonly RotationStep[], dealt: { perEnemy: Record<string, DamageStats>; total: DamageStats },
  baseline?: ReturnType<typeof replayRotation>): RotationRun {
  const { session } = replay;
  const enemies = session.enemies.map((e) => ({ id: e.id, label: e.label, mean: dealt.perEnemy[e.id]?.mean ?? 0, maxHp: e.maxHp ?? null }));
  return {
    total: enemies.reduce((s, e) => s + e.mean, 0), center: enemies[0]?.mean ?? 0, sides: enemies.slice(1).reduce((s, e) => s + e.mean, 0),
    stats: dealt.total, enemies, waited: replay.steps.reduce((s, r) => s + r.waited, 0),
    steps: replay.steps.map((r, i) => {
      const step = steps[i]!;
      const notes = [...r.notes];
      const hits = r.turn === null ? {} : turnDamage(session.history[r.turn]!);
      if (baseline) {
        const lucky = r.chance.filter((id) => step.kind === "action" && step.selected.includes(id) && !baseline.steps[i]?.chance.includes(id)).length;
        if (lucky) notes.push(`${lucky} effect${lucky > 1 ? "s are" : " is"} down to chance with this build.`);
        notes.push(...r.calls.filter(isGamble).map((c) => `${luckLine(faintLuck(c))}.`));
      }
      if (step.kind === "fainted" && step.fainted) {
        const enemy = enemies.find((e) => e.id === step.enemyId);
        const dealtSoFar = session.history.slice(0, r.turn ?? undefined).reduce((s, turn) => s + (turnDamage(turn)[step.enemyId] ?? 0), 0);
        if (enemy?.maxHp && dealtSoFar < enemy.maxHp) notes.push(`${enemy.label} wouldn't have fainted yet: ${Math.floor((dealtSoFar / enemy.maxHp) * 100)}% of its HP is gone.`);
      }
      return { status: r.status, notes, damage: Object.values(hits).reduce((s, d) => s + d, 0), turn: r.turn, waited: r.waited, luck: r.luck, over: r.over };
    }),
  };
}

/** A rotation without its battle: enough to play it again with other builds. Stored next to the reference, whose turns are far bigger. */
/** What makes a rotation the gym's for every Gym Battle and leader: such rows have no challenge and no leader. */
export interface SharedRotation {
  /** Runs with the same name are listed as one: the first one, then the next one again and again. "only" = it stands alone. */
  chain: string;
  run: "first" | "next" | "only";
  /** The leaders it is for, by weakness type; "any" = listed under every leader. */
  leaderType: string | "any";
  /** The type most of its damage has: its gear, and whether a leader takes it as supereffective. */
  attackType: string;
  note: string;
  /** "dc": a Damage Challenge of the leader's type instead (damage-challenge.ts). The Gym Battle's lists leave those out. */
  mode?: "dc";
}
/** Gear a rotation is meant to be played with, shared by its three pairs. A copy, like the grids: changing a member's set leaves it alone. */
export interface RotationGear { name: string; slots: GearSlots }
export interface RotationRecipe {
  enemySetup: EnemySetupState;
  steps: RotationStep[];
  builds: { pairId: string; moveLevel: number; gridCellIds: number[]; luckySkillId: number | null;
    /** The level it is meant to be played at (1 to 10, with EX and EX role), for a variant (rotation-variants.ts); left out: full investment. */ at?: number }[];
  /** Left out: the team's default gear. */
  gear?: RotationGear;
  /** From the rotation finder, so nobody has tried it. */
  found: boolean;
  /** Steps (from 0) that start a row of the timeline, set by hand; left out: the usual rule (rotation-rows.ts). */
  rows?: number[];
  /** The rotation this is a newer version of (`lineOf` in rotation-list.ts); null: a rotation of its own. Left out by saves from before versions. */
  line?: string | null;
  /** The line of the rotation it was made from, when that one is for the other mode: Gym Battle or Damage Challenge. */
  from?: string;
  shared?: SharedRotation;
  /** The attacks that follow this one on what it left of the enemies (attack-chain.ts), in order. */
  next?: NextAttack[];
}
/** A later attack of a chain. `enemySetup` holds only what counts throughout, such as a cheer. */
export interface NextAttack extends Pick<RotationRecipe, "enemySetup" | "steps" | "builds" | "gear" | "rows"> { tickets: 1 | 2 | 3; teamId: string | null }
export type RecipeExtra = Partial<Pick<RotationRecipe, "found" | "rows" | "line" | "from" | "shared" | "next">> & { gear?: RotationGear | null };

export const recipeOf = (session: BattleSession, enemySetup: EnemySetupState, { found = false, rows, line, from, shared, next, gear }: RecipeExtra = {}): RotationRecipe => ({
  enemySetup, steps: rotationSteps(session), found, ...(rows ? { rows } : {}), ...(line === undefined ? {} : { line }), ...(from ? { from } : {}), ...(shared ? { shared } : {}), ...(next?.length ? { next } : {}), ...(gear ? { gear } : {}),
  builds: session.builds.map((b) => ({ pairId: b.pair.trackerPairId, moveLevel: b.moveLevel, gridCellIds: [...b.selectedGridCellIds], luckySkillId: b.luckySkillId ?? null })),
});

function readShared(raw: unknown): SharedRotation | null {
  const s = raw as Partial<Record<keyof SharedRotation, unknown>> | null | undefined;
  const run = (["first", "next", "only"] as const).find((r) => r === s?.run);
  return run && typeof s?.chain === "string" && typeof s.leaderType === "string" && typeof s.attackType === "string"
    ? { chain: s.chain, run, leaderType: s.leaderType, attackType: s.attackType, note: typeof s.note === "string" ? s.note : "", ...(s.mode === "dc" ? { mode: "dc" as const } : {}) } : null;
}

function readGear(raw: unknown): RotationGear | null {
  const g = raw as { name?: unknown; slots?: unknown } | null | undefined;
  if (!g || typeof g !== "object" || !g.slots || typeof g.slots !== "object") return null;
  const slots = normalizeGearSlots(g.slots);
  return GEAR_SLOTS.some((s) => slots[s]) ? { name: typeof g.name === "string" && g.name ? g.name : "Own gear", slots } : null;
}

/** One attack with its moves, as a chain or the battle plan stores it; null when it can't be read. */
export function readAttack(raw: unknown): NextAttack | null {
  const own = raw as Partial<NextAttack> | null | undefined;
  const recipe = own && typeof own === "object" ? readRecipe({ ...own, next: undefined, shared: undefined, line: undefined, from: undefined }) : null;
  if (!recipe || recipe.builds.length !== 3 || ![1, 2, 3].includes(own!.tickets!)) return null;
  const { enemySetup, steps, builds, rows, gear } = recipe;
  return { enemySetup, steps, builds, ...(rows ? { rows } : {}), ...(gear ? { gear } : {}), tickets: own!.tickets!, teamId: typeof own!.teamId === "string" ? own!.teamId : null };
}

/** The recipe of a saved rotation's `gvgplanner` part; null for one saved before recipes were stored. */
export function readRecipe(gvgplanner: unknown): RotationRecipe | null {
  const raw = gvgplanner as Partial<Record<keyof RotationRecipe, unknown>> | null;
  const start = readRotationStart({ gvgplanner: raw });
  if (!start || !Array.isArray(raw?.steps) || !Array.isArray(raw.builds)) return null;
  // A later attack is a recipe of its own. When one can't be read, the ones before it still can.
  const next: NextAttack[] = [];
  for (const own of Array.isArray(raw.next) ? raw.next as (Partial<NextAttack> | null)[] : []) {
    const attack = readAttack(own);
    if (!attack) break;
    next.push(attack);
  }
  const steps = raw.steps as RotationStep[], builds = (raw.builds as RotationRecipe["builds"]).map((b) => {
    if (!b || b.at === undefined || (Number.isInteger(b.at) && b.at >= 1 && b.at <= 10)) return b;
    const { at: _, ...rest } = b;
    return rest;
  });
  const valid = steps.every((s) => s && typeof s.kind === "string" && typeof s.actorId === "string" && typeof s.label === "string" && (s.kind !== "action" || (typeof s.actionId === "string" && Array.isArray(s.selected))))
    && builds.every((b) => b && typeof b.pairId === "string" && Array.isArray(b.gridCellIds));
  const rows = Array.isArray(raw.rows) ? raw.rows.filter((n): n is number => Number.isInteger(n) && n > 0 && n < steps.length) : null;
  const shared = readShared(raw.shared), gear = readGear(raw.gear);
  return valid ? { ...start, steps, builds, found: raw.found === true, ...(rows ? { rows } : {}), ...(raw.line === null || typeof raw.line === "string" ? { line: raw.line } : {}), ...(typeof raw.from === "string" && raw.from ? { from: raw.from } : {}), ...(shared ? { shared } : {}), ...(gear ? { gear } : {}), ...(next.length ? { next } : {}) } : null;
}

/** What a saved rotation needs besides BattlePlanner's reference to be started with other builds; stored inside the reference. */
export interface RotationStart { enemySetup: EnemySetupState }

export function readRotationStart(reference: unknown): RotationStart | null {
  const raw = (reference as { gvgplanner?: { enemySetup?: unknown } } | null)?.gvgplanner?.enemySetup;
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const n = (v: unknown) => (Number.isInteger(v) ? (v as number) : 0);
  const other = Object.entries((e.otherRebuffs ?? {}) as Record<string, unknown>).filter(([type, r]) => /^\d+$/.test(type) && [1, 2, 3].includes(r as number)) as [string, number][];
  const conditions = readConditions(e.conditions), breaks = readBreaks(e.breaks), byHand = readEnemyPlaces(e.breakByHand), enemyMoves = readEnemyMoves(e.enemyMoves), parameter = readParameter(e.parameter);
  return { enemySetup: { defenseRank: n(e.defenseRank), specialDefenseRank: n(e.specialDefenseRank), rebuffRanks: n(e.rebuffRanks), affected: e.affected === true, ...(e.cheer === true ? { cheer: true } : {}),
    ...(other.length ? { otherRebuffs: Object.fromEntries(other) } : {}), ...(conditions.length ? { conditions } : {}), ...(breaks.length ? { breaks } : {}), ...(parameter ? { parameter } : {}), ...(e.breakOver === true ? { breakOver: true as const } : {}), ...(byHand.length ? { breakByHand: byHand } : {}), ...(Object.keys(enemyMoves).length ? { enemyMoves } : {}), ...(e.weatherOff === true ? { weatherOff: true as const } : {}) } };
}

/**
 * The enemy state after setup of a rotation saved before it was stored: what the recorded start has beyond `plain`, the same
 * builds' start without any setup. (Drops the team causes on entry are in both, so they aren't counted twice.)
 */
export function inferEnemySetup(recorded: BattleSession, plain: BattleSession): EnemySetupState {
  const [a, b] = [recorded.initialEnemies[0]!, plain.initialEnemies[0]!];
  const type = recorded.context.weaknessTypeId;
  const rebuff = (e: typeof a) => e.typeRebuffRanks[type] ?? 0;
  const has = (e: typeof a, kind: string) => ((e as { damageRules?: { kind: string }[] }).damageRules ?? []).some((r) => r.kind === kind);
  const drop = (x: number, y: number) => Math.max(-6, Math.min(0, x - y));
  return {
    defenseRank: drop(a.defenseRank, b.defenseRank), specialDefenseRank: drop(a.specialDefenseRank, b.specialDefenseRank),
    rebuffRanks: Math.max(0, Math.min(3, rebuff(b) - rebuff(a))), affected: has(b, "no-damage-unless-affected") && !has(a, "no-damage-unless-affected"), ...(has(a, "cheer") ? { cheer: true } : {}),
  };
}
