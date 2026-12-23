import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETUP, attacksOf, effectsInText, idealDamage, setupText } from "./ideal-damage.mjs";

test("texts: what is set counts, what is only mentioned doesn't", () => {
  assert.deepEqual(effectsInText("Turns the field of play's zone into an EX Ground Zone the first time the user enters a battle.").now.fields, [{ kind: "zone", typeId: 9, ex: true }]);
  assert.deepEqual(effectsInText("Turns the field of play's terrain into Grassy Terrain.").now.fields, [{ kind: "terrain", typeId: 5, ex: false }]);
  assert.deepEqual(effectsInText("Powers up moves when the zone is a Ground Zone.").now.fields, []);
  assert.deepEqual(effectsInText("Powers up sync moves when used against a poisoned opponent.").now.statuses, []);
});
test("texts: effects of the user's sync move come later", () => {
  const { now, later } = effectsInText("Turns the field of play's zone into a Dragon Zone the first time the user's sync move is used each battle.");
  assert.deepEqual(now.fields, []);
  assert.equal(later.fields.length, 1);
});
test("texts: rebuffs and Supereffective ↑ Next", () => {
  assert.deepEqual(effectsInText("Lowers the target's Grass Type Rebuff by one rank.").now.rebuffs, { 5: 1 });
  assert.equal(effectsInText("Applies the Supereffective ↑ Next effect to the user.").now.superEffectiveNext, "self");
  assert.equal(effectsInText("Applies the Supereffective ↑ Next effect to all allied sync pairs.").now.superEffectiveNext, "allies");
});
const pair = { id: "x", trackerPairId: "1|1", displayName: "A & B", moves: [{ id: "m", category: "Status", basePower: 0, group: "Regular" }], syncMove: { id: "s", category: "Special", basePower: 200 } };
test("limits and missing attacks are refused before any damage is worked out", () => {
  assert.throws(() => idealDamage({ pairs: [] }, pair, { setup: { syncBuffs: 99 } }), /syncBuffs must be from 0 to 30/);
  assert.throws(() => idealDamage({ pairs: [] }, pair, { setup: { attack: "move" } }), /no attack move/);
  assert.equal(attacksOf(pair, "sync").length, 1);
});
test("the setup is stated in words", () => {
  assert.match(setupText(DEFAULT_SETUP).join("; "), /5 sync buffs, also for later syncs; Sync Move ↑ Next 10; opponent's rebuff −2/);
  assert.match(setupText(DEFAULT_SETUP).join("; "), /Super Powered 3; Superawakening 5/);
  assert.doesNotMatch(setupText({ ...DEFAULT_SETUP, awakening: 0 }).join("; "), /Superawakening/);
});
