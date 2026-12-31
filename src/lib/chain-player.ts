// A chain of attacks as one player would play it: the same moves with their own levels and gear and the rotation's grids, each attack on what their
// own one before left. For the rotation window (ChainCheck.tsx), for members and guests alike.
import type { ImportedMember, PairCatalog } from "../types";
import type { ChainAttack, ChainField } from "./attack-chain";
import { leaveOn } from "./chain-ends";
import { prepareTeam, startPreparedSimulation, type BattleKit } from "./battle-engine";
import type { BuildAccess } from "./member-builds-data";
import { missingPairs, playerGear, playerTeam, rotationBattle, rotationOf } from "./rotation-compare";
import { replayRotation } from "./rotation-replay";
import type { TeamTemplate } from "./team-planning";

const pairIdsOf = ({ session }: ChainAttack) => session.builds.map((b) => b.pair.trackerPairId);
/** Whether a member has every pair of every attack. */
export const canPlay = (attacks: readonly ChainAttack[], member: ImportedMember) => attacks.every((a) => !missingPairs({ pairIds: pairIdsOf(a) }, member).length);

export interface PlayedChain {
  attacks: ChainAttack[];
  /** What differs from the plan, in sentences without a period. */
  notes: string[];
  /** Moves of the plan that their levels and builds don't allow. */
  skipped: number;
}

export async function playedBy(member: ImportedMember, attacks: readonly ChainAttack[], { kit, field, leaderType, teams, access, catalog }: {
  kit: BattleKit; field: ChainField; leaderType: string; teams: readonly TeamTemplate[]; access: BuildAccess; catalog: PairCatalog;
}): Promise<PlayedChain> {
  const out: ChainAttack[] = [], notes: string[] = [];
  let lost = 0;
  for (const [i, attack] of attacks.entries()) {
    const { session, plan, tickets, teamId, enemySetup } = attack;
    const rotation = rotationOf(session, (id) => catalog.byId.get(id)?.label ?? id);
    const own = playerTeam(rotation, member, "own", access.builds);
    const prepared = await prepareTeam(own.slots, playerGear(member, teams.find((t) => t.id === teamId) ?? null, own, leaderType, access, catalog), kit);
    const { battle } = rotationBattle(kit, rotation, { ...field, opponentCount: session.context.opponentCount, tickets, after: out.length ? leaveOn(out.at(-1)!.session, attack.ends) : attack.after ?? null }, enemySetup);
    const { session: start, setup: _setup, ...details } = startPreparedSimulation(prepared, battle);
    const replay = replayRotation(kit.engine, start, plan, { delaySync: true });
    out.push({ ...attack, session: replay.session, details, enemySetup: battle.setup });
    const where = attacks.length > 1 ? ` in attack ${i + 1}` : "", skipped = replay.steps.filter((s) => s.status === "skipped" && !s.over).length;
    lost += skipped;
    if (skipped) notes.push(`${skipped} ${skipped === 1 ? "move isn't" : "moves aren't"} possible${where}`);
    notes.push(...prepared.gridProblems.map((p) => p.replace(/\.$/, "")));
  }
  return { attacks: out, notes: [...new Set(notes)], skipped: lost };
}
