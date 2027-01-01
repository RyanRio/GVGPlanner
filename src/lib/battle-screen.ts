// What the phone's battle screen (BattleScreen.tsx) shows of a rotation: where each move's button is, why a move can't be used, and the
// battle as it was after any of its steps. Pure: the engine is handed in.
import type { ActionPreview, BattleSession, SessionAction, SessionBattle } from "@battleplanner/engine";
import { settleTurn, type EnemyHealth } from "./enemy-health";
import { luckText, rotationSteps, withGauge, type RotationStep } from "./rotation-replay";

type Engine = Pick<typeof import("@battleplanner/engine"), "hasMove" | "previewAction" | "resolveVariableGaugeAction" | "defaultSelection" | "commitAction" | "undo">;

const moveId = (action: SessionAction) => action.id.split("@")[0]!;

/** One button: a move, or a move that is aimed at an ally, once per ally. */
export interface MoveSlot { name: string; actions: SessionAction[] }
/** A pair's buttons where the game has them: [top left, top right, bottom left, bottom right], its max moves and the sync move. */
export function moveSlots(session: BattleSession, pairId: string, hasMove: Engine["hasMove"]): { moves: (MoveSlot | null)[]; max: MoveSlot[]; sync: MoveSlot | null } {
  // The battle holds the whole pair; its type only names what a battle needs.
  const pair = session.builds.find((b) => b.pair.id === pairId)!.pair as unknown as { moves: { id: number }[]; inBattleMoves?: { move: { id: number }; replaces: number | null }[] };
  const moves: (MoveSlot | null)[] = pair.moves.map(() => null);
  const max: MoveSlot[] = [];
  let sync: MoveSlot | null = null;
  for (const action of session.actions) {
    if (action.actorPairId !== pairId || !hasMove(session.battle, action)) continue;
    const id = Number(moveId(action)), slot = { name: action.moveName ?? action.label.replace(/ → .*$/, ""), actions: [action] };
    if (action.kind === "sync") { sync = slot; continue; }
    if (action.kind === "max") {
      const same = max.find((m) => moveId(m.actions[0]!) === String(id));
      if (same) same.actions.push(action); else max.push(slot);
      continue;
    }
    // A move that comes up during the battle takes the place of the one it replaces.
    const replaces = pair.inBattleMoves?.find((m) => m.move.id === id)?.replaces ?? id;
    const own = pair.moves.findIndex((m) => m.id === replaces), at = own >= 0 ? own : moves.length;
    const there = moves[at];
    if (there && moveId(there.actions[0]!) === String(id)) there.actions.push(action); else moves[at] = slot;
  }
  return { moves, max, sync };
}

/** The moves a pair has now in the same places, as one list: a move that takes another one's place stands where that one was. */
export function movesOf(session: BattleSession, pairId: string, hasMove: Engine["hasMove"]): SessionAction[] {
  const { moves, max, sync } = moveSlots(session, pairId, hasMove);
  return [...moves, ...max, sync].flatMap((slot) => slot?.actions ?? []);
}

/** What is shown as left of a move that has no MP but was queued behind the sync move that took its last. */
export const MP_TRICK = 0.5;
export const MP_TRICK_TEXT = "MP trick: queue it right after the sync move, before its last MP is taken";
/** Whether the battle's next action can use this move as an MP trick. */
export const isMpTrick = ({ mpTrick }: Pick<SessionBattle, "mpTrick">, action: SessionAction) => mpTrick?.[action.actorPairId]?.includes(moveId(action)) === true;

/** Uses left of a move (MP_TRICK for an MP trick) and how many it has in all; null without a limit. A pair has one max move per battle, whichever it is. */
export function usesLeft({ battle }: Pick<BattleSession, "battle">, action: SessionAction): [number, number] | null {
  const own = battle.pairStates[action.actorPairId];
  if (action.kind === "max") return [own?.maxMoveUsed ? 0 : 1, 1];
  if (action.maximumUses && isMpTrick(battle, action)) return [MP_TRICK, action.maximumUses];
  return action.maximumUses ? [own?.remainingUses?.[moveId(action)] ?? action.maximumUses, action.maximumUses] : null;
}

/** The battle after its first `at` steps. */
export function sessionAt(engine: Pick<Engine, "undo">, session: BattleSession, at: number): BattleSession {
  let past = session;
  while (past.history.length > at) past = engine.undo(past);
  return past;
}

export type MoveState = { ready: true; preview: ActionPreview; waited: number; damage: number } | { ready: false; why: string; /** Used up, not locked. */ spent: boolean };
export function moveState(engine: Engine, session: BattleSession, action: SessionAction): MoveState {
  try {
    const { preview, waited } = withGauge(engine, session, action);
    return { ready: true, preview, waited, damage: (preview.across?.perEnemy ?? []).reduce((s, hit) => s + hit.rolls.reduce((t, r) => t + r.damage, 0) / hit.rolls.length, 0) };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { ready: false, why, spent: /no uses remaining/.test(why) };
  }
}

/** Something a step may do by chance, and whether it is counted as happening. */
export interface Chance { id: string; text: string; on: boolean; /** What the step's picks are after switching it. */ next: string[] }
export function chancesOf(engine: Engine & Pick<typeof import("@battleplanner/engine"), "setTarget">, session: BattleSession, step: number): Chance[] {
  const turn = session.history[step];
  if (!turn) return [];
  let before = sessionAt(engine, session, step);
  const action = before.actions.find((a) => a.id === turn.action.id && a.actorPairId === turn.action.actorPairId && a.targetPairId === turn.action.targetPairId);
  if (!action) return [];
  if (before.enemies.some((e) => e.id === turn.targetId && !e.fainted)) before = engine.setTarget(before, turn.targetId!);
  let outcomes: ActionPreview["outcomes"];
  // A battle file that can't be played again keeps its steps, possible or not.
  try { outcomes = withGauge(engine, before, action).preview.outcomes.filter((o) => o.optional); } catch { return []; }
  const picked = turn.selectedOutcomeIds;
  return outcomes.map(({ id, label, group, enemyId }) => {
    const on = picked.includes(id), enemy = before.enemies.length > 1 ? before.enemies.find((e) => e.id === enemyId)?.label : null, text = luckText(label).replace(/^Passive /, "");
    // Of one random pick, only one can happen.
    const others = new Set(group ? outcomes.filter((o) => o.group === group).map((o) => o.id) : [id]);
    return { id, on, text: enemy && !text.includes(enemy) ? `${text} (${enemy})` : text, next: [...picked.filter((x) => !others.has(x)), ...(on ? [] : [id])] };
  });
}

/** The step that playing this move now makes, with what usually happens. `health` = what the enemies have left before it. */
export function stepOf(engine: Engine, session: BattleSession, action: SessionAction, health: readonly EnemyHealth[]): RotationStep {
  const ready = withGauge(engine, session, action);
  const next = engine.commitAction(ready.session, ready.preview, { selected: engine.defaultSelection(ready.preview) });
  return rotationSteps(settleTurn(next, health).session).at(-1)!;
}
