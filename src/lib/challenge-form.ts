import type { GymChallenge } from "../types";
import { pokemonTypes } from "./type-pair-catalog";

export type GymChallengeInput = Pick<
  GymChallenge,
  | "id"
  | "name"
  | "notes"
  | "leaders"
  | "modifiers"
  | "roundStats"
  | "setupPairs"
>;
export interface ChallengeIssue {
  field: string;
  message: string;
}
export function validateChallengeForm(
  challenge: Pick<GymChallengeInput, "name" | "leaders" | "modifiers">,
): ChallengeIssue[] {
  const issues: ChallengeIssue[] = [];
  if (!challenge.name.trim())
    issues.push({
      field: "challenge-name",
      message: "Enter a challenge name.",
    });
  if (
    challenge.leaders.length !== 8 ||
    new Set(challenge.leaders.map((l) => l.slotNumber)).size !== 8 ||
    challenge.leaders.some((l) => l.slotNumber < 1 || l.slotNumber > 8)
  ) {
    issues.push({
      field: "challenge-leaders",
      message: "Configure exactly eight unique leader slots (1–8).",
    });
  }
  for (const leader of challenge.leaders) {
    if (!leader.leaderName.trim())
      issues.push({
        field: `leader-name-${leader.slotNumber}`,
        message: `Enter a name for leader ${leader.slotNumber}.`,
      });
    if (!pokemonTypes.includes(leader.weaknessType))
      issues.push({
        field: `leader-weakness-${leader.slotNumber}`,
        message: `Select a weakness type for leader ${leader.slotNumber}.`,
      });
  }
  for (const [index, field] of (
    ["modifier1", "modifier2", "modifier3"] as const
  ).entries()) {
    if (!challenge.modifiers[field].trim())
      issues.push({
        field: `challenge-${field}`,
        message: `Enter modifier ${index + 1}.`,
      });
  }
  return issues;
}
export function buildGymChallengePayload(challenge: GymChallengeInput) {
  const issues = validateChallengeForm(challenge);
  if (issues.length)
    throw new Error(issues.map((issue) => issue.message).join(" "));
  return {
    p_challenge_id: challenge.id || null,
    p_name: challenge.name.trim(),
    p_notes: challenge.notes.trim(),
    p_leaders: challenge.leaders.map((leader) => ({
      slot_number: leader.slotNumber,
      catalog_selection: leader.catalogSelection ?? null,
      leader_name: leader.leaderName.trim(),
      boss_type: leader.bossType.trim(),
      weakness_type: leader.weaknessType,
      battle_1_effect: leader.battle1Effect.trim(),
      battle_2_effect: leader.battle2Effect.trim(),
      battle_3_effect: leader.battle3Effect.trim(),
      important_pair_ids: leader.importantPairs.map((pair) => pair.pairId),
      important_pairs: leader.importantPairs.map((pair) => ({
        pair_id: pair.pairId,
        damage_category: pair.damageCategory ?? "unclassified",
      })),
      rebuff_pair_ids: leader.rebuffPairs.map((pair) => pair.pairId),
    })),
    p_modifier_1: challenge.modifiers.modifier1.trim(),
    p_modifier_2: challenge.modifiers.modifier2.trim(),
    p_modifier_3: challenge.modifiers.modifier3.trim(),
    p_setup_pairs: {
      physical_breaks: challenge.setupPairs.physicalBreakPairs.map(
        (p) => p.pairId,
      ),
      special_breaks: challenge.setupPairs.specialBreakPairs.map(
        (p) => p.pairId,
      ),
      debuffs_chip: challenge.setupPairs.debuffChipPairs.map((p) => p.pairId),
      off_type: challenge.setupPairs.offTypePairs.map((p) => p.pairId),
    },
    p_round_stats: challenge.roundStats.length
      ? challenge.roundStats.map((round) => ({
          round_number: round.roundNumber,
          points: round.points,
          cumulative_points: round.cumulativePoints,
          middle_hp: round.middleHp,
          middle_offenses: round.middleOffenses,
          middle_defenses: round.middleDefenses,
          middle_speed: round.middleSpeed,
          side_hp: round.sideHp,
          side_offenses: round.sideOffenses,
          side_defenses: round.sideDefenses,
          side_speed: round.sideSpeed,
        }))
      : null,
  };
}
