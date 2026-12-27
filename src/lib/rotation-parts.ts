// Rotations with several attacks (gym_attack_chains) and the rotations they are made of. An attack can be in any number of them, in the
// battle plan and in the list on its own. One that is only a part of another rotation (`play.part`) is listed under that one. Pure.
import { partLines } from "../../shared/rotation-folders.mjs";
import type { AttackChain } from "./attack-chains-data";
import { readPlay } from "./attempt-play";
import type { BattleAttempt } from "./battle-plan";

export { partLines };
type Attempts = Pick<BattleAttempt, "play">;
/** The line of the rotation it is played with, whichever attack of it. */
const lineIn = (a: Attempts) => readPlay(a.play)?.rotation?.replace(/#\d+$/, "") ?? null;
/** The rotations with an attack that is this one; those where it was changed only there are left out unless asked for. */
export const chainsWith = <T extends Pick<AttackChain, "id" | "attempts">>(chains: readonly T[], line: string, { changedToo = false } = {}): T[] =>
  chains.filter((c) => c.attempts.some((a) => lineIn(a) === line && (changedToo || !readPlay(a.play)?.own)));

/** Where else a change to a rotation would show, from inside the one with id `inside`; empty when it is only there. */
export function otherUses(line: string, { chains, inside, inPlan }: { chains: readonly AttackChain[]; inside: string | null; inPlan: readonly string[] }): string[] {
  return [...chainsWith(chains, line).filter((c) => c.id !== inside).map((c) => `"${c.name}"`), ...(inPlan.length ? [`the battle plan (${inPlan.join(", ")})`] : []), ...(partLines(chains).has(line) ? [] : ["the list, as a rotation of its own"])];
}

/** The rotations that only this one uses, so they go when it is deleted. */
export const partsOnlyIn = (chain: AttackChain, chains: readonly AttackChain[], inPlan: (line: string) => boolean): string[] => {
  const others = chains.filter((c) => c.id !== chain.id);
  return [...partLines([chain])].filter((line) => !inPlan(line) && !chainsWith(others, line, { changedToo: true }).length);
};
