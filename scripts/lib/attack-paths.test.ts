// One circuit as a tree of attacks (src/lib/attack-paths.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { addedEnds, bestOfTeams, knownPath, nextAttack, pathAttempts, pathOptions, sortNext, stepLuck } from "../../src/lib/attack-paths";
import { luckNote } from "../../src/lib/attack-chain";
import type { RotationOption } from "../../src/lib/attempt-play";
import type { ChainEnds } from "../../src/lib/chain-ends";
import type { PlayedAttempts } from "../../src/lib/play-chain";

const build = (pairId: string, at?: number) => ({ pairId, moveLevel: 5, gridCellIds: [], luckySkillId: null, ...(at ? { at } : {}) });
const option = (key: string, tickets: 1 | 2 | 3, pairIds: string[], actionId = key, at?: number, attack = 0) => {
  const own = { steps: [{ kind: "action", actorId: "x", actionId, targetId: "enemy", selected: [] }], builds: pairIds.map((p) => build(p, at)), enemySetup: {} };
  return { key, name: key, tickets, pairIds, run: { tickets, attack, saved: { id: `v-${key}`, recipe: attack ? { ...own, steps: [], next: [own] } : own } } } as unknown as RotationOption;
};
/** HP left and dealt of the center and the sides; 0 left = down. */
const played = (enemies: [left: number, dealt: number][], { damage = 1e6, leaves = null, chance = 0, odds = 1, open = false }: { damage?: number; leaves?: ChainEnds | null; chance?: number; odds?: number | null; open?: boolean } = {}) => ({
  steps: [{ damage, open, notes: [], luck: [] }], health: enemies.map(([mean, dealt]) => ({ down: mean === 0, maxHp: 100, dealt, left: { mean } })), leaves, outcome: { kind: chance ? "maybe" : "stands", chance, odds, luck: 0 } }) as unknown as PlayedAttempts;
const a = option("a", 1, ["p", "q", "r"]), b = option("b", 2, ["r", "q", "p"]), c = option("c", 1, ["s", "q", "r"]);

test("the same moves and builds are offered once, each with the investment it is made for", () => {
  const list = pathOptions([a, option("again", 1, ["p", "q", "r"], "a"), option("low", 1, ["p", "q", "r"], "a", 3), option("more", 2, ["p", "q", "r"], "a"), option("late", 1, ["p", "q", "r"], "z", 4, 1)], () => 10);
  assert.deepEqual(list.map((o) => [o.option.key, o.column]), [["a", 6], ["low", 3], ["more", 6], ["late", 4]]);
});

test("a path always gives the same attempts, new ones only for a new rotation, and ends where an attack was deleted", () => {
  const byKey = new Map([a, b].map((o) => [o.key, o])), path = ["a", "b", "a"], attempts = pathAttempts(path, byKey);
  assert.deepEqual(attempts, pathAttempts(path, byKey));
  assert.deepEqual(attempts.map((x) => [x.id, x.tickets, x.play!.rotation, x.play!.version]), [["path-0", 1, "a", "v-a"], ["path-1", 2, "b", "v-b"], ["path-2", 1, "a", "v-a"]]);
  assert.equal(new Set([...pathAttempts(path, byKey, true), ...pathAttempts(path, byKey, true)].map((x) => x.id)).size, 6);
  assert.deepEqual([knownPath(["a", "gone", "b"], byKey), knownPath(path, byKey)], [["a"], path]);
});

test("only what is new on the enemies counts as added", () => {
  const before: ChainEnds = { defenseRank: -6, rebuffRanks: 2, conditions: ["Paralyzed"] }, after: ChainEnds = { defenseRank: -6, specialDefenseRank: -4, rebuffRanks: 3, conditions: ["Paralyzed", "Trapped"], breaks: ["special"] };
  assert.deepEqual(addedEnds(before, after), { defenseRank: 0, specialDefenseRank: -4, rebuffRanks: 3, conditions: ["Trapped"], breaks: ["special"] });
  assert.equal(nextAttack(a, played([[90, 10]], { damage: 0, leaves: before }), played([[90, 10]], { leaves: before }), null).useless, true);
  assert.equal(nextAttack(a, played([[90, 10]], { damage: 0, leaves: after }), played([[90, 10]], { leaves: before }), null).useless, false);
  assert.equal(nextAttack(a, played([[90, 10]], { open: true }), null, null).useless, true);
});

test("the gain compares the damage to the center with fresh enemies, as long as it stands", () => {
  const before = played([[70, 30], [50, 50]]), fresh = played([[80, 20], [90, 10]]), gain = (now: PlayedAttempts, was: PlayedAttempts | null = before) => nextAttack(a, now, was, fresh).gain;
  assert.ok(Math.abs(gain(played([[40, 60], [50, 50]]))! - 0.5) < 1e-9);
  assert.deepEqual([gain(played([[0, 120], [50, 50]])), gain(played([[40, 60]]), null)], [null, null]);
});

test("a likelier clear comes first, then the least HP left, or what an order asks for", () => {
  const next = (o: RotationOption, left: number, more = {}, gain: number | null = null) => ({ ...nextAttack(o, played([[left, 0]], more), null, null), gain });
  const list = [next(a, 20, { leaves: { rebuffRanks: 3 } }), next(b, 10, {}, 0.1), next(c, 30, {}, 0.4), next(option("d", 1, ["t"]), 40, { chance: 0.5 })], keys = (order: "left" | "gain" | "rebuff") => sortNext(list, order).map((x) => x.key).join("");
  assert.deepEqual([keys("left"), keys("rebuff"), keys("gain")], ["dbac", "adbc", "cbda"]);
  // a and b are the same team.
  assert.deepEqual(bestOfTeams(sortNext(list, "left"), 5).map((x) => x.key), ["d", "b", "c"]);
  assert.equal(bestOfTeams(list, 1).length, 1);
});

test("a step without luck says nothing about it", () => {
  assert.equal(luckNote(stepLuck(list0)), "");
});
const list0 = played([[1, 1]]).steps[0]!;
