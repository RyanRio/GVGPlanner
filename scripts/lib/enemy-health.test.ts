// Health left through a rotation and enemies that go down (src/lib/enemy-health.ts), on made-up battles.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleSession, SessionTurn } from "@battleplanner/engine";
import { allDown, faintPick, healthOf, isGamble, settleByAverage, settleTurn, startHealth, withFaintPick } from "../../src/lib/enemy-health";

const enemies = (hp: (number | undefined)[]) => hp.map((maxHp, i) => ({ id: `e${i}`, label: `E${i}`, maxHp, conditions: [], typeRebuffRanks: {} }));
const battle = (hp: (number | undefined)[]) => ({ enemies: enemies(hp), initialEnemies: enemies(hp), target: "e0", battle: { opponentsOnField: hp.length }, context: {}, history: [] }) as unknown as BattleSession;
const even = (low: number, high: number) => Array.from({ length: 11 }, (_, i) => ({ roll: i, damage: low + ((high - low) * i) / 10 }));
/** One more action, by the rule. */
function hit(s: BattleSession, hits: Record<string, [number, number]>, picks: string[] = []) {
  const turn = { perEnemy: Object.entries(hits).map(([targetId, range]) => ({ targetId, range, rolls: even(...range) })), before: s.battle, after: s.battle, enemiesBefore: s.enemies, enemiesAfter: s.enemies, selectedOutcomeIds: picks } as unknown as SessionTurn;
  return settleTurn({ ...s, history: [...s.history, turn] }, healthOf(s).at(-1)?.health ?? startHealth(s));
}
const near = (a: number, b: number, within = 1) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);

test("the range of rolls carries on from hit to hit", () => {
  const { session } = hit(hit(battle([1000]), { e0: [90, 110] }).session, { e0: [180, 220] });
  const { left, down } = healthOf(session).at(-1)!.health[0]!;
  assert.deepEqual([down, left!.low, left!.high], [false, 670, 730]);
  near(left!.mean, 700);
});

test("an enemy that is certain to be down leaves the field and the next one becomes the target", () => {
  const { session, calls } = hit(battle([1000, 5000]), { e0: [1000, 1200] });
  assert.deepEqual(calls.map((c) => [c.enemyId, c.chance, c.down, c.certain]), [["e0", 1, true, true]]);
  assert.deepEqual([session.enemies[0]!.fainted, session.target, session.battle.opponentsOnField], [true, "e1", 1]);
  assert.equal(session.history[0]!.enemiesAfter[0]!.fainted, true);
  assert.equal(allDown(session), false);
  assert.equal(allDown(hit(session, { e1: [6000, 6000] }).session), true);
});

test("when rolls decide, the likelier way counts until someone chooses", () => {
  // 4 of the 11 rolls reach 1000.
  const range: [number, number] = [930, 1030];
  const open = hit(battle([1000, 9e6]), { e0: range });
  near(open.calls[0]!.chance, 4 / 11, 0.01);
  assert.deepEqual([open.calls[0]!.down, open.calls[0]!.picked, open.session.enemies[0]!.fainted], [false, false, undefined]);
  const down = hit(battle([1000, 9e6]), { e0: range }, [faintPick("e0", true)]);
  assert.deepEqual([down.calls[0]!.picked, down.session.enemies[0]!.fainted, down.health[0]!.left], [true, true, { mean: 0, low: 0, high: 0 }]);
});

test("an enemy counted on to survive keeps only the rolls it survives", () => {
  const { session, health } = hit(battle([1000, 9e6]), { e0: [930, 1030] }, [faintPick("e0", false)]);
  // 930 to 990, so 10 to 70 left.
  near(health[0]!.left!.mean, 40);
  assert.deepEqual([health[0]!.left!.low, health[0]!.left!.high], [1, 70]);
  // The next chance is given that it survived: 4 of the 7 have 40 or less left.
  near(hit(session, { e0: [40, 40] }).calls[0]!.chance, 4 / 7, 0.02);
});

test("a choice is ignored where the rolls leave none, and a new one replaces it", () => {
  assert.equal(hit(battle([1000]), { e0: [2000, 2000] }, [faintPick("e0", false)]).session.enemies[0]!.fainted, true);
  assert.equal(hit(battle([1000]), { e0: [10, 20] }, [faintPick("e0", true)]).session.enemies[0]!.fainted, undefined);
  assert.deepEqual(withFaintPick(["a", "faint:e0:up", "faint:e1:up"], "e0", true), ["a", "faint:e1:up", "faint:e0:down"]);
});

test("without a known HP nothing goes down by itself", () => {
  const { session, health, calls } = hit(battle([undefined]), { e0: [5000, 7000] });
  assert.deepEqual([session.enemies[0]!.fainted, health[0]!.left, health[0]!.dealt, calls.length], [undefined, null, 6000, 0]);
  assert.equal(settleByAverage(battle([undefined]), [1e9]).enemies[0]!.fainted, undefined);
});

test("the search's rule goes by averages", () => {
  const s = settleByAverage(battle([1000, 1000]), [1000, 999]);
  assert.deepEqual([s.enemies.map((e) => Boolean(e.fainted)), s.target, s.battle.opponentsOnField], [[true, false], "e1", 1]);
});

test("one hit counts at most 9,999,999", () => {
  near(hit(battle([20_000_000]), { e0: [12_000_000, 13_000_000] }).health[0]!.left!.mean, 10_000_001, 20_000);
});

test("once every enemy left may be down there is nothing to decide, and the chance grows with each hit", () => {
  const one = hit(battle([1000, 1000]), { e0: [930, 1030], e1: [930, 1030] });
  assert.deepEqual(one.calls.map((c) => [c.open, c.down, isGamble(c)]), [[true, false, false], [true, false, false]]);
  near(one.health[0]!.gone, 4 / 11, 0.01);
  assert.equal(one.health[0]!.left!.low, 0);
  const two = hit(one.session, { e0: [40, 40] });
  near(two.health[0]!.gone, 8 / 11, 0.02);
  const three = hit(two.session, { e0: [200, 200], e1: [200, 200] });
  assert.equal(allDown(three.session), true);
  assert.deepEqual(healthOf(three.session).at(-1)!.health.map((e) => e.down), [true, true]);
});
