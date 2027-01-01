// The Damage Challenge as the site plays it: three enemies that never fall, as long as a 2-ticket attack of a Gym Battle but without its
// sync buffs, and never with a setup. It is written as a Gym Battle with one leader per type, so the same engine and windows play it.
// Its rotations are saved like those for every Gym Battle, with `shared.mode` = "dc" (rotation-replay.ts).
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { GEAR_TYPE_NAMES } from "../../shared/gear-sets.mjs";
import { isDamageChallengeRotation, madeFromOf, rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import type { GymChallenge } from "../types";
import { aboutMoves, type EnemySetupState } from "./battle-engine-bridge";
import { rotationsForLeader, type RotationEntry } from "./rotation-list";
import type { SharedRotation } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";
import { coversType, type TeamTemplate } from "./team-planning";

/** In place of a Gym Battle's id, also in links and where a browser keeps unsaved changes. */
export const DAMAGE_CHALLENGE_ID = "damage-challenge";
/** There is only one length. */
export const DC_TICKETS = 2;
/** It has no circuits either. */
export const DC_CIRCUIT = 1;
export const isDamageChallenge = (challenge: Pick<GymChallenge, "id">) => challenge.id === DAMAGE_CHALLENGE_ID;

export const DAMAGE_CHALLENGE: GymChallenge = {
  id: DAMAGE_CHALLENGE_ID, name: "Damage Challenge", notes: "", isCurrent: false, guestsSeePlan: true,
  leaders: GEAR_TYPE_NAMES.map((type, i) => ({ slotNumber: i + 1, leaderName: "Damage Challenge", bossType: "", weaknessType: type, battle1Effect: "", battle2Effect: "", battle3Effect: "", importantPairs: [], rebuffPairs: [] })),
  modifiers: { modifier1: "", modifier2: "", modifier3: "" }, roundStats: [], setupPairs: { physicalBreakPairs: [], specialBreakPairs: [], debuffChipPairs: [], offTypePairs: [] },
  setupDutyMemberIds: [], manualAssignments: {}, createdAt: "", updatedAt: "",
};

/** Seen in the Grass 3v3 stage (BattlePlanner's docs/CONFIGURATION.md) and taken to be the same for every type. */
const STAT = 83;
const unit = (position: "center" | "sides", weakness: string) => ({ position, hp: null, attack: STAT, defense: STAT, specialAttack: STAT, specialDefense: STAT, speed: STAT, weakness, focus: null, passives: [], adjustments: [], damageReduction: "Level 4" });
export const DAMAGE_CHALLENGE_EXPORT = {
  schema: "gvgplanner.challenge.v1", exportedAt: "", source: "local", challenge: { id: DAMAGE_CHALLENGE_ID, name: DAMAGE_CHALLENGE.name, draft: false },
  tickets: [{ tickets: DC_TICKETS, seconds: 180, syncBuff: 0 }],
  leaders: DAMAGE_CHALLENGE.leaders.map((l) => ({ slot: l.slotNumber, name: l.leaderName, bossType: null, weaknessType: l.weaknessType, effects: [], importantPairs: [], rebuffPairs: [] })), setupPairs: [],
  battles: DAMAGE_CHALLENGE.leaders.map((l) => ({ circuit: DC_CIRCUIT, slot: l.slotNumber, tierLabel: null, points: null, battleName: null, rule: "Zero damage when not super effective", ruleDescriptions: [], units: [unit("center", l.weaknessType), unit("sides", l.weaknessType)] })),
} as ChallengeExport;

export const dcSlot = (type: string): number | null => DAMAGE_CHALLENGE.leaders.find((l) => l.weaknessType === type)?.slotNumber ?? null;
export const dcType = (slot: number): string => DAMAGE_CHALLENGE.leaders.find((l) => l.slotNumber === slot)?.weaknessType ?? "";

/** What makes a saved rotation one for the Damage Challenge of this type. */
export const dcShared = (name: string, type: string, note = ""): SharedRotation => ({ chain: name.trim().slice(0, 80) || "Damage Challenge", run: "only", leaderType: type, attackType: type, note, mode: "dc" });

/** A rotation's enemies there: nothing was done to them before, and nobody cheers. What its own moves do to them stays. */
export const dcSetup = ({ breakOver: _, ...setup }: EnemySetupState = {}): EnemySetupState => aboutMoves(setup);

/** The saved rotations of each mode. The Gym Battle's never have the other's among them. */
export function byMode(saved: readonly SavedSimulation[]): { gym: SavedSimulation[]; dc: SavedSimulation[] } {
  const gym: SavedSimulation[] = [], dc: SavedSimulation[] = [];
  for (const versions of rotationVersions(saved).values()) (versions.some(isDamageChallengeRotation) ? dc : gym).push(...versions);
  return { gym, dc };
}

/** Every rotation for the Damage Challenge, each as an entry of its own, whatever its name. */
export const dcEntries = (saved: readonly SavedSimulation[], templates: TeamTemplate[]): RotationEntry[] => [...rotationVersions(saved)].flatMap(([line, versions]) => {
  const slot = dcSlot(sharedOf(versions)?.leaderType ?? "");
  return slot === null ? [] : rotationsForLeader(DAMAGE_CHALLENGE, slot, templates, versions).map((e) => ({ ...e, id: line, name: versions[0]!.name || e.name }));
});

/** The gym's teams as the Damage Challenge has them: one for a leader of some Gym Battle counts for that leader's type. */
export function dcTeams(templates: readonly TeamTemplate[], challenges: readonly GymChallenge[]): TeamTemplate[] {
  return templates.flatMap((t) => {
    if (!t.challengeId) return [t];
    const type = challenges.find((c) => c.id === t.challengeId)?.leaders.find((l) => l.slotNumber === t.leaderSlot)?.weaknessType;
    return type ? [{ ...t, challengeId: null, leaderSlot: null, types: coversType(t, type) ? t.types : [type] }] : [];
  });
}

/** Rotations of the other mode that belong to this one: what it was made from, and what was made from it. */
export function counterparts(line: string, saved: readonly SavedSimulation[]): SavedSimulation[] {
  const lines = rotationVersions(saved), own = lines.get(line);
  if (!own) return [];
  const from = madeFromOf(own), isDc = own.some(isDamageChallengeRotation);
  return [...lines].filter(([other, versions]) => other !== line && (other === from || madeFromOf(versions) === line) && versions.some(isDamageChallengeRotation) !== isDc).map(([, versions]) => versions[0]!);
}
