// A single attack next to the others of its battle, and in the place of one in a full clear (src/lib/rotation-rivals.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleAttempt } from "../../src/lib/battle-plan";
import { clearResult, compareClears, placeOf, withAttack } from "../../src/lib/rotation-rivals";

const attempt = (id: string, tickets: number, team: string[], play: BattleAttempt["play"] = { rotation: id }) => ({ id, tickets, team, play, memberId: "", purpose: "attack", notes: "", day: null }) as unknown as BattleAttempt;

test("it takes the place of each attack by the same team, one at a time, and leaves the others", () => {
  const before = { defenseRank: -2 } as never, chain = [attempt("a", 1, ["x", "y", "z"], { rotation: "a", before }), attempt("b", 3, ["p", "q", "r"]), attempt("c", 2, ["z", "y", "x"])];
  const ways = withAttack(chain, { tickets: 3, team: ["y", "x", "z"], play: { rotation: "new" } });
  assert.deepEqual(ways.map((w) => w.map((a) => `${a.play!.rotation}${a.tickets}`)), [["new3", "b3", "c2"], ["a1", "b3", "new3"]]);
  assert.equal(ways[0]![0]!.play!.before, before);
  assert.equal(chain[0]!.tickets, 1);
  assert.deepEqual(withAttack(chain, { tickets: 1, team: ["x", "y"], play: {} }), []);
});

test("attacks that aren't needed any more cost nothing, and the better clear is the surer, then the cheaper one", () => {
  const chain = [attempt("a", 1, []), attempt("b", 3, []), attempt("c", 2, [])], step = (id: string, over = false) => ({ id, over }) as never, enemy = (down: boolean, mean: number) => ({ down, left: { mean } }) as never;
  const short = clearResult(chain, { steps: [step("a"), step("b"), step("c", true)], health: [enemy(true, 0)], outcome: { kind: "falls" } as never }), long = clearResult(chain, { steps: chain.map((a) => step(a.id)), health: [], outcome: { kind: "falls" } as never });
  const stands = clearResult([chain[0]!], { steps: [step("a")], health: [enemy(false, 5), enemy(false, 7), enemy(true, 9)], outcome: { kind: "stands" } as never });
  assert.deepEqual([short.pattern, short.tickets, long.pattern, stands.left], ["1-3", 4, "1-3-2", 12]);
  assert.deepEqual([stands, long, short].sort(compareClears), [short, long, stands]);
});

test("equal attacks share a place", () => {
  const list = [{ id: "a", perTicket: 5 }, { id: "b", perTicket: 9 }, { id: "c", perTicket: 5 }];
  assert.deepEqual([placeOf(list, "a").place, placeOf(list, "c").place, placeOf(list, "b").place, placeOf(list, "none").place], [2, 2, 1, 0]);
});
