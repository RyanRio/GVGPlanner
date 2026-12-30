// One attack of a rotation with several, saved as a rotation: as a new one, or as a newer version of the one it is. By itself it is
// played on enemies like those it meets after the attacks before it, so its figures mean something on their own too.
import type { BattleSession } from "@battleplanner/engine";
import { atItsEnd, breaksOn } from "./move-breaks";
import type { EnemySetupState } from "./battle-engine-bridge";
import type { MaxContext } from "./max-rotation";
import { attackRun } from "./play-chain";
import type { NextAttack } from "./rotation-replay";
import { openAttacks, recordOfAttacks } from "./rotation-work";
import type { RotationRunSource } from "./rotation-list";
import { saveSimulation } from "./simulations-data";
import type { TeamTemplate } from "./team-planning";

/** What the enemies already have when it starts, as a rotation says it. */
export function setupBefore(before: BattleSession | null): EnemySetupState {
  const e = before?.enemies.find((x) => !x.fainted) ?? before?.enemies[0];
  if (!before || !e) return {};
  const setup: EnemySetupState = { defenseRank: Math.min(0, e.defenseRank), specialDefenseRank: Math.min(0, e.specialDefenseRank), rebuffRanks: Math.min(3, Math.max(0, -(e.typeRebuffRanks[before.context.weaknessTypeId] ?? 0))) }, breaks = breaksOn(atItsEnd(before), e.id);
  return { ...(setup.defenseRank ? { defenseRank: setup.defenseRank } : {}), ...(setup.specialDefenseRank ? { specialDefenseRank: setup.specialDefenseRank } : {}), ...(setup.rebuffRanks ? { rebuffRanks: setup.rebuffRanks } : {}), ...(e.conditions.length ? { conditions: [...e.conditions] } : {}), ...(breaks.length ? { breaks } : {}) };
}

/** Returns the id of the saved version. `context` is the battle it is played on. */
export async function saveAttack(attack: NextAttack, { name, challengeId, context, team, before, into }: {
  name: string; challengeId: string; context: MaxContext; team: TeamTemplate | null;
  /** The enemies as it meets them; for a new rotation. */ before: BattleSession | null;
  /** The rotation to change. What it needs beforehand stays. */ into: RotationRunSource | null;
}): Promise<string> {
  const { cheer, parameter, breakOver, breakByHand, weatherOff } = attack.enemySetup, had = into?.saved.recipe?.enemySetup;
  const { parameter: _, breakOver: _over, breakByHand: _hand, weatherOff: _weather, ...kept } = had ?? { ...setupBefore(before), ...(cheer ? { cheer } : {}) };
  const enemySetup: EnemySetupState = { ...kept, ...(parameter ? { parameter } : {}), ...(breakOver ? { breakOver } : {}), ...(breakByHand?.length ? { breakByHand } : {}), ...(weatherOff ? { weatherOff } : {}) }, shared = into?.shared ?? null;
  const { kit, attacks } = await openAttacks([attackRun({ recipe: { ...attack, enemySetup }, shared, team }, context.circuit)], context);
  return saveSimulation(recordOfAttacks(kit, attacks, { challengeId, slot: context.slot, circuit: context.circuit, name, found: into?.saved.recipe?.found ?? false, line: into?.key ?? null, shared }));
}
