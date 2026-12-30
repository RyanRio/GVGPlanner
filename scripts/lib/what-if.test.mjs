import test from 'node:test';
import assert from 'node:assert/strict';
import { otherLevels, whatIf } from '../rehearsal/what-if.mjs';

const battle = (circuit, rule) => ({ circuit, slot: 1, rule, units: [{ position: 'center', hp: 1000, passives: ['Unbending'], adjustments: ['x'], damageReduction: 'y', focus: 'z' }] });
const exported = { battles: [battle(3, 'No rules'), battle(4, 'Zero damage when unaffected'), battle(7, 'Zero damage when unaffected; zero damage when not super effective')] };

test('HP and the supereffective bonus change from C7 on', () => {
  const { battles } = whatIf(exported, 'hp,bonus');
  assert.deepEqual(battles.map((b) => b.units[0].hp), [1000, 1000, 1250]);
  assert.deepEqual(battles.map((b) => b.rule), ['No rules', 'Zero damage when unaffected', 'Zero damage when unaffected; zero damage when not super effective; ally supereffective power ↑5']);
});
test('no physical damage replaces the rule of the leader but keeps the supereffective one', () => {
  assert.deepEqual(whatIf(exported, 'special').battles.map((b) => b.rule), ['No rules', 'Zero physical damage', 'Zero physical damage; zero damage when not super effective']);
});
test('bosses without passives, nothing changed without a name, and a wrong name is refused', () => {
  assert.deepEqual(whatIf(exported, 'plain').battles[0].units[0], { position: 'center', hp: 1000, passives: [], adjustments: [], damageReduction: null, focus: null });
  assert.deepEqual(whatIf(exported, ''), exported);
  assert.throws(() => whatIf(exported, 'hq'), /Unknown change "hq"/);
});
test('levels are capped except for the first players, and a pair can be given to everyone', () => {
  const make = (pairId, level) => ({ pairId, level }), member = (...levels) => ({ pairs: levels.map((level, i) => ({ pairId: `00${i}|1|2`, level })) });
  const levels = (o) => otherLevels([member(5, 2), member(5, 2), member(4)], o, make).map((m) => m.pairs.map((p) => p.level));
  assert.deepEqual(levels({ cap: '3:1' }), [[5, 2], [3, 2], [3]]);
  assert.deepEqual(levels({ give: '001|1|2:3' }), [[5, 3], [5, 3], [4, 3]]);
  assert.deepEqual(levels({ cap: '3:0', give: '000|1|2:4' }), [[4, 2], [4, 2], [4]]);
  assert.deepEqual(levels({}), [[5, 2], [5, 2], [4]]);
});
