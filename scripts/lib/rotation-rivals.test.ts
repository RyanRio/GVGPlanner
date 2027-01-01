// A single attack next to the others of its battle, and in the place of one in a full clear (src/lib/rotation-rivals.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import type { BattleAttempt } from "../../src/lib/battle-plan";
import { bestTrial, clearResult, compareClears, helps, linkedWith, linksOf, placeOf, trialsOf, type ClearResult } from "../../src/lib/rotation-rivals";

const attempt = (id: string, tickets: number, team: string[], play: BattleAttempt["play"] = { rotation: id }) => ({ id, tickets, team, play, memberId: "", purpose: "attack", notes: "", day: null }) as unknown as BattleAttempt;

test("it takes the place of each attack by the same team, one at a time, and leaves the others", () => {
  const before = { defenseRank: -2 } as never, chain = [attempt("a", 1, ["x", "y", "z"], { rotation: "a", before }), attempt("b", 3, ["p", "q", "r"]), attempt("c", 2, ["z", "y", "x"])];
  const ways = trialsOf(chain, { tickets: 3, team: ["y", "x", "z"], play: { rotation: "new" } }, []).map((t) => t.attempts);
  assert.deepEqual(ways.map((w) => w.map((a) => `${a.play!.rotation}${a.tickets}`)), [["new3", "b3", "c2"], ["a1", "b3", "new3"]]);
  assert.equal(ways[0]![0]!.play!.before, before);
  assert.equal(chain[0]!.tickets, 1);
  assert.deepEqual(trialsOf(chain, { tickets: 1, team: ["x", "y"], play: {} }, []), []);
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

test("another attack may become a saved one of its team with fewer tickets, last and one at a time", () => {
  const chain = [attempt("a", 1, ["x", "y", "z"]), attempt("b", 3, ["p", "q", "r"])], saved = [[2, "r"], [3, "r"], [1, "s"]].map(([tickets, last]) => ({ id: `${tickets}${last}`, name: "", attack: { tickets: tickets as 1, team: ["q", "p", last as string], play: { rotation: `${tickets}${last}` } } }));
  const names = (list: BattleAttempt[]) => list.map((a) => `${a.play!.rotation} ${a.tickets}`), trials = trialsOf(chain, { tickets: 1, team: ["x", "y", "z"], play: { rotation: "new" } }, saved);
  assert.deepEqual(trials.map((t) => [names(t.attempts), t.also && names(t.also.without)]), [[["new 1", "b 3"], null], [["new 1", "2r 2"], ["a 1", "2r 2"]]]);
});

test("a cheaper other attack only counts when this one makes it enough", () => {
  const clear = (kind: ClearResult["kind"], tickets: number): ClearResult => ({ kind, tickets, pattern: "", left: 0 }), plain = { result: clear("falls", 4), without: null }, cheap = clear("falls", 3);
  assert.equal(bestTrial([plain, { result: cheap, without: clear("falls", 3) }]), plain);
  assert.equal(bestTrial([plain, { result: cheap, without: clear("stands", 3) }])!.result, cheap);
  const was = clear("falls", 4);
  assert.deepEqual([clear("falls", 3), clear("maybe", 3), clear("maybe", 4), clear("stands", 3), clear("falls", 4)].map((r) => helps(r, was)), [true, true, false, false, false]);
});

test("a full clear follows the rotation it is linked to in every place, but not where the attack was changed only there", () => {
  const team = ["x", "y", "z"], own = { steps: [] } as never, chain = [attempt("a", 1, team), attempt("b", 3, ["p", "q", "r"]), attempt("a", 1, team), attempt("a", 1, team, { rotation: "a", own })], edited = { tickets: 2 as const, team, play: { own } };
  assert.deepEqual(linkedWith(chain, "a", edited)!.map((a) => a.tickets), [2, 3, 2, 1]);
  assert.equal(linkedWith(chain, "c", edited), null);
  assert.deepEqual(chain.map((a) => a.tickets), [1, 3, 1, 1]);
  // Going from a first run to its next runs: clears of the other run have no link to this one.
  const clears = [{ id: "first", attempts: chain }, { id: "next", attempts: [attempt("c", 1, team)] }];
  assert.deepEqual(linksOf(clears, "c", edited).map((l) => l.clear.id), ["next"]);
  assert.deepEqual(linksOf(clears, null, edited), []);
});
