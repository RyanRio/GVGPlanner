// A preparation draft for the next Gym Battle, from its in-game notice. Pure: no I/O.
// The notice gives weakness types, dates and rules, but not the leaders, HP, or which battle gets which rule. Leaders are named
// by weakness ("Ice-Weak"), stats are assumed from an earlier battle, and rules stay pending. Attaching the datamine
// (import:gvg-local --into auto) matches by weakness and replaces all of it, keeping plans made in the meantime.
import type { BattlePlan } from "../../src/lib/battle-plan";
import { ENGINE_TYPE_IDS } from "../../src/lib/battle-engine-bridge";

export type ChallengeDraft = { name: string; weaknessTypes: string[]; startAt: string; notes: string[];
  /** Datamine file of the earlier battle whose HP, stats and points are assumed. */
  statsFrom: string;
  /** First overall circuit (1-30) where only super-effective attacks deal damage. */
  superEffectiveFrom: number;
  /** First overall circuit where super-effective attacks get +50% power; leave out when the battle has no such bonus. */
  superEffectiveBonusFrom?: number };

/** Read by draftKnownRule (shared/battle-rule.mjs). */
const rules = (draft: ChallengeDraft) => `Rules pending datamine; zero damage when not super effective from circuit ${draft.superEffectiveFrom}`
  + (draft.superEffectiveBonusFrom ? `; ally supereffective power ↑5 from circuit ${draft.superEffectiveBonusFrom}` : "");

export function parseChallengeDraft(raw: unknown): ChallengeDraft {
  const d = (raw ?? {}) as Partial<ChallengeDraft>;
  // The importer finds the draft by this exact name.
  if (!/^Pasio Gym Battle No\. \d+$/.test(d.name ?? "")) throw new Error('name must be "Pasio Gym Battle No. N"');
  const types = d.weaknessTypes ?? [];
  const unknown = types.filter((t) => !(t in ENGINE_TYPE_IDS));
  if (unknown.length) throw new Error(`Unknown type(s): ${unknown.join(", ")}`);
  if (types.length !== 8 || new Set(types).size !== 8) throw new Error("weaknessTypes must be eight different types");
  if (!d.startAt || Number.isNaN(Date.parse(d.startAt))) throw new Error("startAt must be an ISO time");
  if (!Array.isArray(d.notes) || d.notes.some((n) => typeof n !== "string")) throw new Error("notes must be a list of texts");
  if (!d.statsFrom) throw new Error("statsFrom must name the datamine file to take HP from");
  const isCircuit = (n: unknown) => Number.isInteger(n) && Number(n) >= 1 && Number(n) <= 30;
  if (!isCircuit(d.superEffectiveFrom)) throw new Error("superEffectiveFrom must be a circuit number");
  if (d.superEffectiveBonusFrom !== undefined && !isCircuit(d.superEffectiveBonusFrom)) throw new Error("superEffectiveBonusFrom must be a circuit number");
  return { name: d.name!, weaknessTypes: types, startAt: new Date(d.startAt).toISOString(), notes: d.notes, statsFrom: d.statsFrom, superEffectiveFrom: d.superEffectiveFrom!, superEffectiveBonusFrom: d.superEffectiveBonusFrom };
}

/** Arguments for save_gym_challenge (creates a new challenge). */
export function draftSaveArgs(draft: ChallengeDraft, rounds: object[]) {
  if (rounds.length !== 30) throw new Error("Expected stats for 30 circuits");
  return {
    p_challenge_id: null,
    p_name: draft.name,
    p_notes: `[Preparation draft] ${draft.notes.join("\n\n")}`,
    p_leaders: draft.weaknessTypes.map((type, index) => ({
      slot_number: index + 1, leader_name: `${type}-Weak`, boss_type: "", weakness_type: type,
      battle_1_effect: "", battle_2_effect: "", battle_3_effect: "",
      important_pair_ids: [], important_pairs: [], rebuff_pair_ids: [], catalog_selection: null,
    })),
    p_modifier_1: rules(draft), p_modifier_2: rules(draft), p_modifier_3: rules(draft),
    p_setup_pairs: {}, p_round_stats: rounds,
  };
}

/** The new challenge's empty plan with the battle's start time. */
export const draftPlan = (plan: BattlePlan, draft: ChallengeDraft): BattlePlan => ({ ...plan, startAt: draft.startAt });
