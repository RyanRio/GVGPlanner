// Other grids, lucky skills or gear for an attack that is open in the rotation window. The attack is started again with them and its
// moves are played, and so are the attacks after it. The pairs keep the levels they have there.
import { gearTypeId, teamGearChoice, type GearChoice } from "../../shared/gear-sets.mjs";
import type { PairCatalog } from "../types";
import { damageOfAttack, relink, type ChainAttack, type ChainField } from "./attack-chain";
import { hasGear, NO_GEAR } from "./battle-builds";
import { startPreparedSimulation, type BattleKit, type EnginePair, type GearedBuild } from "./battle-engine";
import { allDown, healthAtEnd } from "./enemy-health";
import type { MaxRun } from "./max-rotation";
import type { BuildAccess } from "./member-builds-data";
import type { RotationDraft } from "./rotation-builds";
import { rotationBattle, rotationOf } from "./rotation-compare";
import { replayRotation } from "./rotation-replay";
import type { TeamTemplate } from "./team-planning";

/** What changing the builds needs to know of a battle. */
export type BuildsRun = Pick<MaxRun, "kit" | "session" | "total" | "health" | "ownGear" | "defaultGear" | "attackTypeId" | "gymBuilds"> & { steps: { status: string; over?: boolean }[] };
export interface AttackGearContext { teams: readonly TeamTemplate[]; access: BuildAccess; catalog: PairCatalog; /** What the rotation attacks. */ leaderType: string }

function defaultGearOf({ session, teamId }: ChainAttack, { teams, access, catalog, leaderType }: AttackGearContext): GearChoice {
  return teamGearChoice({
    team: teams.find((t) => t.id === teamId) ?? { id: "", slots: session.builds.map((b) => ({ pairId: b.pair.trackerPairId })) }, sets: access.gearSets ?? [], choices: access.teamGear ?? [], memberSlug: null,
    manualNumbers: session.builds.some((b) => !b.resolvedGear && hasGear({ ...NO_GEAR, ...b.gear })), leaderTypeId: gearTypeId(leaderType), pairTypeId: (id) => gearTypeId(catalog.byId.get(id)?.type),
  });
}

export const buildsRun = (kit: BattleKit, attack: ChainAttack, context: AttackGearContext): BuildsRun => {
  const { session, plan } = attack;
  // Moves after the last enemy fell aren't missing.
  const missing = allDown(session) ? 0 : Math.max(0, plan.length - session.history.length);
  return { kit, session, total: damageOfAttack(session), health: healthAtEnd(session), ownGear: attack.gear ?? null, defaultGear: defaultGearOf(attack, context), attackTypeId: gearTypeId(context.leaderType), gymBuilds: Object.keys(attack.followsGym ?? {}),
    steps: [...session.history.map(() => ({ status: "played" })), ...Array.from({ length: missing }, () => ({ status: "skipped" }))] };
};

/** The attacks with the draft in the one at `at`. Moves that don't work with it stay in the plan. */
export async function withBuilds(kit: BattleKit, attacks: readonly ChainAttack[], at: number, draft: RotationDraft, field: ChainField, context: AttackGearContext): Promise<ChainAttack[]> {
  const attack = attacks[at]!, { session } = attack;
  let builds = session.builds.map((b) => {
    const own = draft.builds[b.pair.trackerPairId];
    return own ? { ...b, selectedGridCellIds: [...own.gridCellIds], luckySkillId: own.luckySkillId } : b;
  });
  let gear = attack.gear ?? null;
  if (draft.gear !== undefined) {
    gear = draft.gear;
    const choice = defaultGearOf(attack, context), slots = gear?.slots ?? (choice.kind === "set" ? choice.set.slots : null);
    const catalog = slots && await kit.gearCatalog();
    if (slots && !catalog) throw new Error("This battle data has no gear catalog.");
    builds = builds.map(({ resolvedGear: _, ...b }) => (slots && catalog ? { ...b, resolvedGear: kit.engine.resolvePairGear(catalog, slots, b.pair as unknown as EnginePair, { attackTypeId: gearTypeId(context.leaderType) }) } : b));
  }
  const followsGym = Object.fromEntries(Object.entries(attack.followsGym ?? {}).filter(([pairId]) => !draft.builds[pairId]));
  const changed: ChainAttack = { ...attack, gear, followsGym, details: attack.details && { ...attack.details, gridProblems: [] }, session: { ...session, builds: builds as typeof session.builds } };
  const list = attacks.map((a, i) => (i === at ? changed : a));
  if (at > 0) return relink(kit, list, at - 1, field).attacks;
  const labels = builds.map((b) => b.pair.displayName), { opponentCount } = session.context, { tickets } = attack;
  // Rotations from before the setup was saved: worked out from their start, as for the comparison.
  const { battle } = rotationBattle(kit, rotationOf(session, (id) => id), { ...field, opponentCount, tickets, after: attack.after }, attack.enemySetup);
  const { session: start } = startPreparedSimulation({ kit, builds: builds as unknown as GearedBuild[], labels, assumptions: [], gridProblems: [] }, battle);
  list[0] = { ...changed, enemySetup: battle.setup, session: replayRotation(kit.engine, start, attack.plan, { delaySync: true }).session };
  return relink(kit, list, 0, field).attacks;
}
