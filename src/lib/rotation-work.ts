// A rotation as it is worked on in the rotation window (RotationWindow.tsx): one or more attacks with their builds, gear, moves and rows,
// opened from a saved one, shown as a timeline, and turned into a saved one again. Every step is kept, also those that this circuit
// doesn't need or these builds can't do, so looking at a rotation somewhere else never loses anything.
import type { BattleSession } from "@battleplanner/engine";
import { withLevels, type ChainAttack } from "./attack-chain";
import type { BattleKit } from "./battle-engine";
import { aboutMoves, type EnemySetupState } from "./battle-engine-bridge";
import { playAtMax, playFrom, savedRecipe, type MaxContext, type MaxRun } from "./max-rotation";
import type { RotationRunSource } from "./rotation-list";
import { rebuiltRecord, rotationRecord } from "./rotation-record";
import { rewindSession, rotationSteps, type NextAttack, type ReplayedStep, type RotationRecipe, type RotationStep, type SharedRotation } from "./rotation-replay";
import { rowsInBattle } from "./rotation-rows";

type Played = Pick<ReplayedStep, "turn" | "over" | "status">;

/** The steps in the order they were played, with those that weren't right after what came before them. `turns` = where each is in the battle. */
export function settledPlan(plan: readonly RotationStep[], played: readonly Played[]): { plan: RotationStep[]; turns: (number | null)[] } {
  let last = -1;
  const order = plan.map((step, i) => {
    const turn = played[i]!.turn;
    if (turn !== null) last = Math.max(last, turn);
    return { step, turn, at: turn ?? last, i };
  }).sort((a, b) => a.at - b.at || Number(a.turn === null) - Number(b.turn === null) || a.i - b.i);
  return { plan: order.map((o) => o.step), turns: order.map((o) => o.turn) };
}

/** Rows of the battle as rows of a plan that has steps the battle lacks. */
const rowsInPlan = (rows: readonly number[], turns: readonly (number | null)[]) => rows.map((r) => turns.indexOf(r)).filter((i) => i > 0);

/** An attack as the Timeline shows it: every step with how it went. */
export type AttackView = Pick<MaxRun, "kit" | "session" | "played" | "steps" | "rows" | "health" | "figures" | "total" | "center" | "enemies">;
export function viewOf(kit: BattleKit, attack: Pick<ChainAttack, "session" | "plan" | "rows">): AttackView {
  const start = rewindSession(attack.session), { replay, run, figures, health } = playFrom(kit, start, attack.plan);
  return { ...run, kit, session: replay.session, played: attack.plan, figures, health, rows: attack.rows && rowsInPlan(attack.rows, replay.steps.map((s) => s.turn)) };
}

/** The steps at the end that aren't needed, because every enemy is down before them. */
export function stepsLeftOver(kit: BattleKit, attack: Pick<ChainAttack, "session" | "plan">): RotationStep[] {
  if (attack.plan.length <= attack.session.history.length) return [];
  const { replay } = playFrom(kit, rewindSession(attack.session), attack.plan);
  return attack.plan.filter((_, i) => replay.steps[i]!.over);
}

/** After its steps were changed by hand: what was played as the battle has it, then the steps that weren't needed or possible. */
export function planAfter(session: BattleSession, steps: readonly RotationStep[], played: readonly Played[]): RotationStep[] {
  const own = rotationSteps(session), settled = settledPlan(steps, played);
  return settled.plan.map((step, i) => (settled.turns[i] === null ? step : own[settled.turns[i]!]!));
}

/** Without what an earlier run leaves on the enemies; a cheer and a chosen parameter stay. */
export const withoutSetup = ({ cheer, parameter, ...moves }: EnemySetupState): EnemySetupState => ({ ...(cheer ? { cheer } : {}), ...(parameter ? { parameter } : {}), ...aboutMoves(moves) });

/** The attacks of a saved rotation at full investment. `runs` = one attack, or every attack of a chain. */
export async function openAttacks(runs: readonly RotationRunSource[], context: MaxContext, loadedKit?: BattleKit): Promise<{ kit: BattleKit; attacks: ChainAttack[]; found: boolean }> {
  const recipe = await savedRecipe(runs[0]!.saved, context);
  // The last attack is played on what the ones before leave, so they come with it.
  const played: MaxRun[] = [];
  for (let run: MaxRun | null = await playAtMax(runs.at(-1)!, context, loadedKit); run; run = run.before) played.unshift(run);
  return { kit: played[0]!.kit, found: recipe.found, attacks: played.map((run, i): ChainAttack => {
    const { builds } = i ? recipe.next![i - 1]! : recipe, levels = Object.fromEntries(builds.flatMap((b) => (b.at === undefined ? [] : [[b.pairId, b.at]])));
    return {
      session: run.session, plan: settledPlan(run.played, run.steps).plan, tickets: runs[i]!.tickets, teamId: runs[i]!.team?.id ?? null, enemySetup: run.enemySetup, details: run.details,
      rows: run.rows && rowsInBattle(run.rows, run.steps.map((s) => s.turn)), gear: run.ownGear,
      ...(Object.keys(levels).length ? { levels } : {}),
      followsGym: Object.fromEntries(run.gymBuilds.map((pairId) => [pairId, builds.find((b) => b.pairId === pairId) ?? { pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null }])),
    };
  }) };
}

/** Everything that is needed to play the attacks again. `whole` = every step was played, with the builds as they are saved. */
export function recipeOfAttacks(kit: BattleKit, attacks: readonly ChainAttack[], { found, line = null, from, shared }: { found: boolean; line?: string | null; from?: string; shared?: SharedRotation | null }): { recipe: RotationRecipe; whole: boolean } {
  let whole = true;
  const own = attacks.map((attack): NextAttack => {
    const { session, plan, tickets, teamId, enemySetup, gear, levels, followsGym = {} } = attack, rows = viewOf(kit, attack).rows;
    if (plan.length !== session.history.length || Object.keys(followsGym).length) whole = false;
    return { steps: plan, tickets, teamId, enemySetup: enemySetup ?? {}, ...(rows ? { rows } : {}), ...(gear ? { gear } : {}),
      builds: withLevels(session.builds.map((b) => followsGym[b.pair.trackerPairId] ?? { pairId: b.pair.trackerPairId, moveLevel: b.moveLevel, gridCellIds: [...b.selectedGridCellIds], luckySkillId: b.luckySkillId ?? null }), levels) };
  });
  const [{ tickets: _, teamId: __, ...first }, ...next] = own as [NextAttack, ...NextAttack[]];
  return { whole, recipe: { ...first, found, line, ...(from ? { from } : {}), ...(shared ? { shared } : {}), ...(next.length ? { next } : {}) } };
}

/** The rotation as a row to save: a new version of `line`, or one of its own. */
export function recordOfAttacks(kit: BattleKit, attacks: readonly ChainAttack[], { challengeId, slot, circuit, name, found, line, from, shared }: {
  challengeId: string; slot: number; circuit: number; name: string; found: boolean; line: string | null; /** The rotation for the other mode it was made from. */ from?: string; shared: SharedRotation | null;
}): ReturnType<typeof rotationRecord> {
  const [{ session, tickets, teamId, enemySetup, gear }, ...later] = attacks as [ChainAttack, ...ChainAttack[]], into = { line, from, shared };
  const { recipe, whole } = recipeOfAttacks(kit, attacks, { found, ...into });
  const record = rotationRecord({ challengeId, kit, session, name, found, ...into, later, origin: { slot, circuit, teamId, tickets, memberId: null, enemySetup: enemySetup ?? {}, gear } });
  return whole ? { ...record, reference: { ...(record.reference as object), gvgplanner: recipe } } : rebuiltRecord(record, recipe, into);
}
