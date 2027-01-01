// Attack paths (AttackPaths.tsx): on one circuit, what every saved attack does after the attacks picked so far. Each one is played as a
// chain (chain-results.ts), a level at a time. Pure, without the engine.
import { stageOutcome } from "./attack-chain";
import { withRotation, type RotationOption } from "./attempt-play";
import { newAttempt, type BattleAttempt } from "./battle-plan";
import type { ChainEnds } from "./chain-ends";
import type { EnemyHealth } from "./enemy-health";
import type { PlayedAttempts, PlayedStep } from "./play-chain";
import { columnOf, levelsOf } from "./rotation-variants";

/** A saved attack; `column` = the investment it is made for (columnOf). */
export interface PathOption { option: RotationOption; column: number }
/** Every attack with its investment, the same moves and builds only once. `most` = a pair's highest level. */
export function pathOptions(options: readonly RotationOption[], most: (pairId: string) => number): PathOption[] {
  const seen = new Set<string>();
  return options.flatMap((option): PathOption[] => {
    const { saved, attack } = option.run, recipe = attack ? saved.recipe?.next?.[attack - 1] : saved.recipe;
    if (recipe) {
      const { steps, builds, enemySetup, gear } = recipe, key = JSON.stringify([option.tickets, steps.map((s) => (s.kind === "action" ? [s.actorId, s.actionId, s.targetId, s.selected] : s)), builds, enemySetup, gear]);
      if (seen.has(key)) return [];
      seen.add(key);
    }
    return [{ option, column: columnOf(recipe ? levelsOf([recipe]) : new Map(option.pairIds.map((id) => [id, null])), most) }];
  });
}

/** The attacks of a path, by their keys. With `fresh` ids for a new rotation; otherwise the same path always has the same ones, so its answer is found again. */
export const pathAttempts = (path: readonly string[], options: ReadonlyMap<string, RotationOption>, fresh = false): BattleAttempt[] =>
  path.flatMap((key, i) => { const option = options.get(key), attempt = newAttempt(); return option ? [withRotation(fresh ? attempt : { ...attempt, id: `path-${i}` }, option)] : []; });
/** As far as its attacks still exist. */
export const knownPath = (path: readonly string[], options: ReadonlyMap<string, RotationOption>) => { const gone = path.findIndex((key) => !options.has(key)); return gone < 0 ? path : path.slice(0, gone); };

const hpLeft = (health: readonly EnemyHealth[]) => health.reduce((sum, e) => sum + (e.down ? 0 : e.left?.mean ?? 0), 0);

/** What an attack adds to what was on the enemies already, without HP. */
export function addedEnds(before: ChainEnds | null, after: ChainEnds | null): ChainEnds {
  const lower = (key: "defenseRank" | "specialDefenseRank") => ((after?.[key] ?? 0) < (before?.[key] ?? 0) ? after![key]! : 0), fresh = <T>(now: readonly T[] = [], then: readonly T[] = []) => now.filter((x) => !then.includes(x));
  return { defenseRank: lower("defenseRank"), specialDefenseRank: lower("specialDefenseRank"), rebuffRanks: (after?.rebuffRanks ?? 0) > (before?.rebuffRanks ?? 0) ? after!.rebuffRanks! : 0,
    conditions: fresh(after?.conditions, before?.conditions), breaks: fresh(after?.breaks, before?.breaks) };
}
const addsNothing = ({ defenseRank, specialDefenseRank, rebuffRanks, conditions = [], breaks = [] }: ChainEnds) => !defenseRank && !specialDefenseRank && !rebuffRanks && !conditions.length && !breaks.length;

export interface NextAttack {
  key: string; option: RotationOption;
  step: PlayedStep; health: EnemyHealth[]; outcome: PlayedAttempts["outcome"];
  left: number;
  adds: ChainEnds;
  /** Its damage to the center next to what it does to fresh enemies, 0.4 = 40% more; null where that says nothing. */
  gain: number | null;
  /** No damage, and nothing for the attacks after it. */
  useless: boolean;
}
/** `before` = the path without it, null at the start; `fresh` = the attack alone. */
export function nextAttack(option: RotationOption, played: PlayedAttempts, before: PlayedAttempts | null, fresh: PlayedAttempts | null): NextAttack {
  const step = played.steps.at(-1)!, { health, outcome } = played, center = health[0], was = before?.health[0], alone = fresh?.health[0], adds = addedEnds(before?.leaves ?? null, played.leaves);
  // Once the center is down, the rest of an attack goes elsewhere.
  const gain = center && was && alone && !center.down && !was.down && !alone.down && alone.dealt > 0 ? (center.dealt - was.dealt) / alone.dealt - 1 : null;
  return { key: option.key, option, step, health, outcome, left: hpLeft(health), adds, gain, useless: step.open || ((step.damage ?? 0) < 1 && addsNothing(adds)) };
}

export type PathOrder = "left" | "gain" | "rebuff";
/** How likely the stage falls, lucky effects included. */
const chanceOf = ({ outcome: { chance, odds } }: NextAttack) => chance * (odds ?? 0.5);
/** Best first. */
export function sortNext(list: readonly NextAttack[], order: PathOrder): NextAttack[] {
  const byLeft = (a: NextAttack, b: NextAttack) => chanceOf(b) - chanceOf(a) || a.left - b.left || (b.step.damage ?? 0) - (a.step.damage ?? 0) || (a.step.luck?.length ?? 0) - (b.step.luck?.length ?? 0) || a.option.name.localeCompare(b.option.name);
  const own = { left: () => 0, gain: (x: NextAttack) => x.gain ?? -Infinity, rebuff: (x: NextAttack) => x.adds.rebuffRanks ?? 0 }[order];
  return [...list].sort((a, b) => (own(a) === own(b) ? 0 : own(b) > own(a) ? 1 : -1) || byLeft(a, b));
}
/** The best one of each team, at most `n`: variants of one team would fill the list. */
export function bestOfTeams(list: readonly NextAttack[], n: number): NextAttack[] {
  const teams = new Set<string>();
  return list.filter(({ option: { pairIds } }) => { const team = [...pairIds].sort().join(); return !teams.has(team) && Boolean(teams.add(team)); }).slice(0, n);
}
/** What one step counts on by chance, as an outcome for luckNote. */
export const stepLuck = (step: PlayedStep) => ({ ...stageOutcome([], step.luck ?? []), kind: "falls" as const });
