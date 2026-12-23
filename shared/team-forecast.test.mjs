import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { loadKit } from "../bot/src/ideal-kit.mjs";
import { findBattlePlannerRoot } from "../scripts/lib/battleplanner-root.mjs";
import { buildAtLevel, damageDealers, forecastTeam, MOVES_PER_SYNC } from "./team-forecast.mjs";

const root = findBattlePlannerRoot();
const skip = root && existsSync(join(root, "data", "normalized", "structured-pairs.json")) ? false : "no BattlePlanner data";

test("roster levels past 5 are superawakening", () => {
  const at = (level, superawakening) => { const b = buildAtLevel({ superawakening, exRoleId: null }, level); return [b.moveLevel, b.superawakeningLevel]; };
  assert.deepEqual([at(3, {}), at(8, {}), at(10, undefined)], [[3, 0], [5, 3], [5, 0]]);
});

test("a team's forecast follows the attacker's level, type and category", { skip }, async () => {
  const kit = await loadKit(root);
  // Rika & Great Tusk, Sabi & Rhyperior, Red (1996): Sabi attacks, physical Ground.
  const pairs = ["201|0984", "247|0464", "084|0025|2"].map((id) => kit.pairs.find((p) => p.trackerPairId === id));
  const at = (levels, battle) => forecastTeam(kit, pairs.map((pair, i) => ({ pair, level: levels[i] })), { weaknessTypeId: 9, ...battle });
  const low = at([3, 1, 5]), high = at([3, 10, 5]);
  assert.deepEqual(high.attackers, ["247|0464"]);
  assert.equal(high.damage, high.sync + MOVES_PER_SYNC * high.move);
  assert.ok(high.damage > low.damage * 1.2, `${low.damage} -> ${high.damage}`);
  // Only Rika's special move is left when physical attacks do nothing.
  const special = at([3, 10, 5], { blocked: "physical" });
  assert.deepEqual(special.attackers, ["201|0984"]);
  assert.ok(special.damage < high.damage / 2);
  assert.equal(at([3, 10, 5], { weaknessTypeId: 12 }), null);
  assert.ok(forecastTeam(kit, [{ pair: pairs[1], level: 10 }], { weaknessTypeId: 9 }).damage > 0);
});

test("a second damage dealer counts, a support with an attack doesn't", { skip }, async () => {
  const kit = await loadKit(root);
  const find = (ids) => ids.map((id) => kit.pairs.find((p) => p.trackerPairId === id));
  const target = { enemy: {}, weaknessTypeId: 13, count: 3 };
  // Arc Suit Brock hits one opponent, Perrin all of them, Paxton supports.
  const rock = find(["002|0095|2", "237|0058", "258|0500"]);
  assert.deepEqual(damageDealers(kit, rock, { target }), [1, 0]);
  assert.deepEqual(damageDealers(kit, find(["237|0058", "258|0500", "111|0815|2"]), { target }), [0]);
  const at = (levels) => forecastTeam(kit, rock.map((pair, i) => ({ pair, level: levels[i] })), { weaknessTypeId: 13 });
  const both = at([5, 5, 5]);
  assert.deepEqual([...both.attackers].sort(), ["002|0095|2", "237|0058"]);
  assert.ok(at([1, 5, 5]).damage < both.damage && at([5, 1, 5]).damage < both.damage);
});
