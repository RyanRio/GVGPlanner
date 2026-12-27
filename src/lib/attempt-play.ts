// How an attempt of the battle plan, or of a chain, is played: with a saved rotation, with moves of its own, or only described by what
// it leaves on the enemies. Attempts in a row are a chain (play-chain.ts). They point to a rotation instead of copying it, so a rotation
// that is improved is better in every battle that uses it. Pure, without the engine.
import type { BattleAttempt } from "./battle-plan";
import { readEnds, type ChainEnds } from "./chain-ends";
import { isChain, type RotationEntry, type RotationRunSource } from "./rotation-list";
import { readAttack, type NextAttack } from "./rotation-replay";

export interface AttemptPlay {
  /** A saved rotation by its line; "<line>#2" is the second attack of one saved with several. */
  rotation?: string;
  /** The version it had when it was picked, to tell when a later one no longer clears. */
  version?: string;
  /** Moves and builds of its own: what was changed here only, or an attack that isn't saved as a rotation. They count instead of the rotation's. */
  own?: NextAttack;
  /** Nobody plays it through: only what it leaves. */
  ends?: ChainEnds;
  /** `ends` holds what was reported for its team, until a rotation for that team is saved (`withSavedMoves`). */
  reported?: true;
  /** What the enemies already have when it starts, on top of what is known, such as after a reported attack that nobody planned. */
  before?: ChainEnds;
  /** Left out: as the rotation has it. */
  cheer?: boolean;
  /** In a rotation with several attacks: its rotation is only an attack of this one, so the list doesn't show it on its own. */
  part?: true;
}
export type PlayKind = "none" | "ends" | "rotation" | "own";
export const playKind = (play: AttemptPlay | undefined): PlayKind => (!play ? "none" : play.ends ? "ends" : play.rotation ? "rotation" : play.own ? "own" : "none");
/** Whether there is an attack to work out. */
export const hasMoves = (attempt: Pick<BattleAttempt, "play">) => ["rotation", "own"].includes(playKind(attempt.play));

export function readPlay(raw: unknown): AttemptPlay | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Record<string, unknown>, ends = readEnds(p.ends), before = readEnds(p.before), own = readAttack(p.own), text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const cheer = typeof p.cheer === "boolean" ? { cheer: p.cheer } : {}, rotation = text(p.rotation), version = text(p.version);
  if (ends) return { ends, ...(p.reported === true ? { reported: true as const } : {}) };
  return rotation || own ? { ...(rotation ? { rotation } : {}), ...(rotation && version ? { version } : {}), ...(own ? { own } : {}), ...(before ? { before } : {}), ...cheer, ...(rotation && p.part === true ? { part: true as const } : {}) } : undefined;
}

export interface RotationOption { key: string; name: string; tickets: 1 | 2 | 3; pairIds: readonly string[]; run: RotationRunSource }
/** Every single attack that can be picked for a leader. */
export const rotationOptions = (entries: readonly RotationEntry[]): RotationOption[] => entries.flatMap((entry) => entry.runs.map((run) => ({
  key: run.key, name: [entry.name, ...(run.label ? [run.label.toLowerCase()] : [])].join(" · "), tickets: run.tickets, pairIds: run.pairIds, run,
}))).sort((a, b) => a.name.localeCompare(b.name));

const samePairs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
/** The pairs an attempt's moves are for; null when there are none. */
export const pairsOf = (play: AttemptPlay | undefined, options: readonly RotationOption[]) => (play?.ends ? null : play?.own?.builds.map((b) => b.pairId) ?? options.find((o) => o.key === play?.rotation)?.pairIds ?? null);

/** An attempt after a change. Moves only work with their own pairs, so another team drops them. */
export function changedAttempt(attempt: BattleAttempt, patch: Partial<BattleAttempt>, options: readonly RotationOption[] = []): BattleAttempt {
  const next = { ...attempt, ...patch };
  if (!patch.team || !attempt.play || "play" in patch) return next;
  const pairs = pairsOf(attempt.play, options);
  if (!pairs || samePairs(pairs, patch.team)) return next;
  const { play: _, ...rest } = next;
  return rest;
}
/** With a rotation its team and tickets come along. */
export const withRotation = (attempt: BattleAttempt, option: RotationOption): BattleAttempt => ({
  ...attempt, tickets: option.tickets, team: [...option.pairIds], play: { rotation: option.key, version: option.run.saved.id, ...(attempt.play?.before ? { before: attempt.play.before } : {}), ...(attempt.play?.cheer ? { cheer: true } : {}) },
});
/** Attacks that only have their reported damage, with the rotation that was saved for their team since. The same list when there is none. */
export function withSavedMoves(attempts: BattleAttempt[], options: readonly RotationOption[]): BattleAttempt[] {
  const next = attempts.map((a) => { const option = a.play?.reported ? options.find((o) => o.tickets === a.tickets && samePairs(o.pairIds, a.team)) : null; return option ? withRotation(a, option) : a; });
  return next.some((a, i) => a !== attempts[i]) ? next : attempts;
}
/** An attack without moves yet, with the gym's builds. */
export const emptyAttack = (pairIds: readonly string[], tickets: number, teamId: string | null): NextAttack => ({
  steps: [], builds: pairIds.map((pairId) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null })), enemySetup: {}, tickets: tickets as NextAttack["tickets"], teamId,
});
/** An attempt that uses each run of a saved rotation, for one that was saved with several attacks. */
export const attemptsOf = (entry: RotationEntry, fresh: () => BattleAttempt): BattleAttempt[] => (isChain(entry) ? entry.runs : entry.runs.slice(0, 1)).map((run) =>
  withRotation({ ...fresh(), notes: entry.name }, { key: run.key, name: "", tickets: run.tickets, pairIds: run.pairIds, run }));

/** "1-2-2" */
export const attemptPattern = (attempts: readonly Pick<BattleAttempt, "tickets">[]) => attempts.map((a) => a.tickets).join("-");
