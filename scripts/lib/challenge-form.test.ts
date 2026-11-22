import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGymChallengePayload,
  validateChallengeForm,
  type GymChallengeInput,
} from "../../src/lib/challenge-form";

function draft(): GymChallengeInput {
  return {
    id: "",
    name: "",
    notes: "",
    leaders: Array.from({ length: 8 }, (_, index) => ({
      slotNumber: index + 1,
      leaderName: "",
      bossType: "",
      weaknessType: "",
      battle1Effect: "",
      battle2Effect: "",
      battle3Effect: "",
      importantPairs: [],
      rebuffPairs: [],
    })),
    modifiers: { modifier1: "", modifier2: "", modifier3: "" },
    roundStats: [],
    setupPairs: {
      physicalBreakPairs: [],
      specialBreakPairs: [],
      debuffChipPairs: [],
      offTypePairs: [],
    },
  };
}
function complete(): GymChallengeInput {
  const input = draft();
  input.name = "  Test challenge  ";
  input.notes = "  Notes  ";
  input.leaders = input.leaders.map((l) => ({
    ...l,
    leaderName: `Leader ${l.slotNumber}`,
    weaknessType: "Fire",
  }));
  input.modifiers = { modifier1: " A ", modifier2: "B", modifier3: "C" };
  return input;
}
test("empty submit reports every required field before payload construction", () => {
  const input = draft();
  const issues = validateChallengeForm(input);
  assert.equal(issues.length, 20);
  assert.equal(issues[0].field, "challenge-name");
  assert.ok(issues.some((i) => i.field === "leader-weakness-8"));
  assert.ok(issues.some((i) => i.field === "challenge-modifier3"));
  assert.throws(
    () => buildGymChallengePayload(input),
    /Enter a challenge name/,
  );
});
test("partial submit retains values and identifies only remaining missing fields", () => {
  const input = draft();
  input.name = "No. 5";
  input.leaders[0].leaderName = "Fighting battle";
  input.leaders[0].weaknessType = "Fighting";
  const before = structuredClone(input);
  const issues = validateChallengeForm(input);
  assert.equal(issues.length, 17);
  assert.ok(
    !issues.some((i) =>
      ["challenge-name", "leader-name-1", "leader-weakness-1"].includes(
        i.field,
      ),
    ),
  );
  assert.deepEqual(input, before);
});
test("valid submit includes all nine named RPC parameters even when optional data is empty", () => {
  const input = complete();
  const payload = JSON.parse(JSON.stringify(buildGymChallengePayload(input)));
  assert.equal(validateChallengeForm(input).length, 0);
  assert.deepEqual(
    Object.keys(payload).sort(),
    [
      "p_challenge_id",
      "p_name",
      "p_notes",
      "p_leaders",
      "p_modifier_1",
      "p_modifier_2",
      "p_modifier_3",
      "p_setup_pairs",
      "p_round_stats",
    ].sort(),
  );
  assert.equal(payload.p_challenge_id, null);
  assert.equal(payload.p_round_stats, null);
  assert.equal(payload.p_name, "Test challenge");
  assert.equal(payload.p_modifier_1, "A");
  assert.equal(payload.p_leaders.length, 8);
  assert.deepEqual(payload.p_leaders[0].important_pair_ids, []);
  assert.equal(payload.p_leaders[0].catalog_selection, null);
});
test("whitespace and invalid weakness types cannot slip through required-field validation", () => {
  const input = complete();
  input.name = "  ";
  input.modifiers.modifier2 = "\t";
  input.leaders[1].weaknessType = "Not a type";
  assert.deepEqual(
    validateChallengeForm(input).map((i) => i.field),
    ["challenge-name", "leader-weakness-2", "challenge-modifier2"],
  );
});
test("leader slots must be exactly 1–8; duplicate or out-of-range slots are rejected", () => {
  const input = complete();
  input.leaders[7].slotNumber = 1;
  assert.ok(
    validateChallengeForm(input).some((i) => i.field === "challenge-leaders"),
  );
  input.leaders[7].slotNumber = 9;
  assert.throws(
    () => buildGymChallengePayload(input),
    /eight unique leader slots/,
  );
});
