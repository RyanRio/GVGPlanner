import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { draftKnownRule } from "../../shared/battle-rule.mjs";
import { draftSaveArgs, parseChallengeDraft } from "./challenge-draft.ts";

const no6 = JSON.parse(readFileSync(new URL("../data/no6-draft.json", import.meta.url), "utf8"));

const rounds = Array.from({ length: 30 }, (_, i) => ({ round_number: i + 1 }));

test("No. 6 draft: notice types, leaders named by weakness, assumed stats, rules pending", () => {
  const args = draftSaveArgs(parseChallengeDraft(no6), rounds);
  assert.deepEqual(args.p_leaders.map((l) => l.weakness_type), ["Grass", "Ice", "Fighting", "Poison", "Flying", "Rock", "Steel", "Fairy"]);
  assert.equal(args.p_leaders[1].leader_name, "Ice-Weak");
  assert.ok(args.p_leaders.every((l) => l.boss_type === ""));
  assert.match(args.p_notes, /^\[Preparation draft\]/);
  assert.equal(args.p_round_stats, rounds);
  assert.match(args.p_notes, /assumed/i);
  assert.throws(() => draftSaveArgs(parseChallengeDraft(no6), []), /30 circuits/);
  assert.match(args.p_modifier_1, /pending/);
  assert.equal(draftKnownRule([args.p_modifier_1], no6.superEffectiveFrom - 1), "");
  assert.match(draftKnownRule([args.p_modifier_1], no6.superEffectiveFrom), /not super effective/);
});

test("rejects drafts the importer could not match", () => {
  assert.throws(() => parseChallengeDraft({ ...no6, name: "No. 6" }), /name must be/);
  assert.throws(() => parseChallengeDraft({ ...no6, weaknessTypes: [...no6.weaknessTypes.slice(1), "Ice"] }), /eight different/);
  assert.throws(() => parseChallengeDraft({ ...no6, weaknessTypes: [...no6.weaknessTypes.slice(1), "Fary"] }), /Unknown type/);
});
