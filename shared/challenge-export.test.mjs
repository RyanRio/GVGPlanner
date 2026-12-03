import assert from "node:assert/strict";
import test from "node:test";
import { buildChallengeExport, CHALLENGE_EXPORT_SCHEMA, DEFAULT_TICKETS } from "./challenge-export.mjs";

const unit = (position, hp) => ({ hp, position, attack: 960, defense: 83, specialAttack: 960, specialDefense: 83, speed: 67,
  weakness: "Fighting", focus: "Physical Moves", passives: [{ name: "Unbending", slot: 1 }], adjustments: [], damageReduction: "" });
const tierLeader = (rules, hp) => ({ slot_number: 1, battleName: "Challenge Brock", rules: rules.map((text) => ({ label: "Theme", text })),
  ruleDescriptions: ["desc"], units: [unit("Center", hp), unit("Left/Right", hp / 2)] });
const challenge = {
  id: "ch1", name: "No. 5", notes: "",
  modifiers: { modifier1: "A", modifier2: "B", modifier3: "C" },
  roundStats: [],
  leaders: [{ slotNumber: 1, leaderName: "Brock", bossType: "Rock", weaknessType: "Fighting", battle1Effect: "Unbending",
    battle2Effect: "", battle3Effect: "", importantPairs: [{ pairId: "p1", label: "P1", damageCategory: "physical", type: "x" }],
    rebuffPairs: [{ pairId: "p2", label: "P2" }] }],
  datamine: {
    tickets: [{ tickets: 1, seconds: 90, syncBuff: 0 }, { tickets: 3, seconds: 270, syncBuff: 5 }],
    tiers: [
      { label: "Circuit 1", points: 10000, leaders: [tierLeader(["No rules"], 500500)] },
      { label: "Extra Battle 1", points: 20000, leaders: [tierLeader(["Zero special damage", "Ally move gauge max -2"], 1000)] },
    ],
  },
};

test("exports one battle per circuit × leader from the datamine tiers", () => {
  const doc = buildChallengeExport({ challenge, circuitCount: 3, setupPairs: [{ pairId: "p3", label: "P3", category: "cheer" }],
    exportedAt: "2026-12-03T00:00:00Z", source: "hosted" });
  assert.equal(doc.schema, CHALLENGE_EXPORT_SCHEMA);
  assert.equal(doc.battles.length, 3);
  assert.deepEqual(doc.battles.map((b) => b.rule), ["No rules", "Zero special damage", "Ally move gauge max -2"]);
  // Circuits past the last tier reuse it (same as the planner's rule lookup).
  assert.equal(doc.battles[2].tierLabel, "Extra Battle 1");
  assert.deepEqual(doc.battles[0].units.map((u) => [u.position, u.hp]), [["center", 500500], ["sides", 250250]]);
  assert.deepEqual(doc.battles[0].units[0].passives, ["Unbending"]);
  assert.equal(doc.battles[0].units[0].damageReduction, null);
  assert.deepEqual(doc.tickets.map((t) => t.tickets), [1, 3]);
  assert.deepEqual(doc.leaders[0].importantPairs, [{ pairId: "p1", label: "P1", damageCategory: "physical" }]);
  assert.deepEqual(doc.setupPairs, [{ pairId: "p3", label: "P3", category: "cheer" }]);
  assert.ok(!JSON.stringify(doc).includes("members"));
});

test("falls back to roundStats, typed modifiers and default tickets without a datamine", () => {
  const doc = buildChallengeExport({
    challenge: { ...challenge, datamine: null, roundStats: [{ roundNumber: 4, points: 5, middleHp: 900, middleOffenses: 1, middleDefenses: 2,
      middleSpeed: 3, sideHp: 450, sideOffenses: 1, sideDefenses: 2, sideSpeed: 3 }] },
    circuitCount: 4, exportedAt: "x", source: "local" });
  assert.deepEqual(doc.tickets, DEFAULT_TICKETS);
  assert.equal(doc.battles[0].rule, "No rules");
  assert.equal(doc.battles[3].rule, "A");
  assert.deepEqual(doc.battles[3].units.map((u) => [u.position, u.hp, u.weakness]), [["center", 900, "Fighting"], ["sides", 450, "Fighting"]]);
  assert.deepEqual(doc.battles[0].units, []);
});

test("a preparation draft has no rules yet", () => {
  const doc = buildChallengeExport({ challenge: { ...challenge, notes: "[Preparation draft] x" }, circuitCount: 1, exportedAt: "x", source: "local" });
  assert.equal(doc.challenge.draft, true);
  assert.equal(doc.battles[0].rule, null);
});
