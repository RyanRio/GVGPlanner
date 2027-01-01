import assert from "node:assert/strict";
import { test } from "node:test";
import type { BattleSession, SessionAction } from "@battleplanner/engine";
import { chancesOf, moveSlots, movesOf, moveState, sessionAt, usesLeft } from "../../src/lib/battle-screen";

const action = (id: string, more: Partial<SessionAction> = {}): SessionAction => ({ id, actorPairId: "a", label: `Move ${id}`, kind: "move", ...more });
const session = (actions: SessionAction[], inBattleMoves: unknown[] = []) => ({
  actions, battle: {}, history: [], builds: [{ pair: { id: "a", moves: [1, 2, 3, 4].map((id) => ({ id })), inBattleMoves } }],
}) as unknown as BattleSession;
const names = (s: BattleSession, has: (a: SessionAction) => boolean = () => true) => {
  const { moves, sync } = moveSlots(s, "a", (_, a) => has(a));
  return [moves.map((m) => m?.actions.map((a) => a.id).join("+") ?? null), sync?.actions[0]!.id ?? null];
};

test("moves keep the game's places, and one aimed at an ally is one button", () => {
  assert.deepEqual(names(session([action("9", { kind: "sync" }), action("1"), action("2@x"), action("2@y"), action("3"), action("4"), action("1", { actorPairId: "b" })])), [["1", "2@x+2@y", "3", "4"], "9"]);
});

test("a move from the battle takes the place of the one it replaces, and an added one comes fifth", () => {
  const s = session([action("1"), action("2"), action("3"), action("4"), action("7"), action("8")], [{ move: { id: 7 }, replaces: 3 }, { move: { id: 8 }, replaces: null }]);
  assert.deepEqual(names(s), [["1", "2", "7", "4", "8"], null]);
  // Before the form that brings them, the place stays with the first move.
  assert.deepEqual(names(s, (a) => !["7", "8"].includes(a.id)), [["1", "2", "3", "4"], null]);
});

test("as a list, the moves are in the same places, with the sync move last", () => {
  const s = session([action("9", { kind: "sync" }), action("1"), action("2@x"), action("2@y"), action("3"), action("4"), action("7")], [{ move: { id: 7 }, replaces: 3 }]);
  assert.deepEqual(movesOf(s, "a", () => true).map((a) => a.id), ["1", "2@x", "2@y", "7", "4", "9"]);
});

test("max moves have a place of their own, before the sync move, and share one use", () => {
  const s = session([action("9", { kind: "sync" }), action("1"), action("2"), action("3"), action("4"), action("50", { kind: "max" }), action("51@x", { kind: "max" }), action("51@y", { kind: "max" })]);
  const { moves, max } = moveSlots(s, "a", () => true);
  assert.equal(moves.length, 4);
  assert.deepEqual(max.map((m) => m.actions.map((a) => a.id)), [["50"], ["51@x", "51@y"]]);
  assert.deepEqual(movesOf(s, "a", () => true).slice(-4).map((a) => a.id), ["50", "51@x", "51@y", "9"]);
  const left = (maxMoveUsed?: true) => usesLeft({ battle: { pairStates: { a: { ...(maxMoveUsed ? { maxMoveUsed } : {}) } } } } as never, max[1]!.actions[0]!);
  assert.deepEqual([left(), left(true)], [[1, 1], [0, 1]]);
});

test("while an MP trick is possible, half a use more is shown", () => {
  const limited = action("3", { maximumUses: 2 }), left = (uses: number, pair?: string) => usesLeft({ battle: { pairStates: { a: { remainingUses: { 3: uses } } }, ...(pair ? { mpTrick: { moves: { [pair]: ["3"] }, acted: [] } } : {}) } } as never, limited);
  assert.deepEqual([left(0), left(0, "a"), left(1, "a"), left(0, "b")], [[0, 2], [0.5, 2], [1.5, 2], [0, 2]]);
});

test("an earlier moment is the battle with its later steps taken back", () => {
  const s = { history: [1, 2, 3] } as unknown as BattleSession;
  const undo = (x: BattleSession) => ({ ...x, history: x.history.slice(0, -1) });
  assert.equal(sessionAt({ undo }, s, 1).history.length, 1);
  assert.equal(sessionAt({ undo }, s, 3), s);
});

test("what a step does by chance can be switched, and of one random pick only one happens", () => {
  const outcomes = [{ id: "sure", label: "x", optional: false }, { id: "mp", label: "Proc (30%): MP +1", optional: true }, { id: "g1", label: "One", optional: true, group: "g" }, { id: "g2", label: "Two", optional: true, group: "g" }];
  const played = action("1"), s = { ...session([played]), enemies: [], history: [{ action: played, targetId: null, selectedOutcomeIds: ["sure", "g1"] }] } as unknown as BattleSession;
  const engine = { undo: (x: BattleSession) => ({ ...x, history: [] }), previewAction: () => ({ outcomes }), resolveVariableGaugeAction: (a: SessionAction) => a } as never;
  assert.deepEqual(chancesOf(engine, s, 0).map(({ text, on, next }) => [text, on, next]), [["30% chance: MP +1", false, ["sure", "g1", "mp"]], ["One", true, ["sure"]], ["Two", false, ["sure", "g2"]]]);
  assert.deepEqual(chancesOf(engine, s, -1), []);
});

test("a move that isn't possible says why, and whether it is used up", () => {
  const state = (text: string) => moveState({ previewAction: () => { throw new Error(text); }, resolveVariableGaugeAction: (a: SessionAction) => a } as never, session([]), action("1"));
  assert.deepEqual(state("Move 1 has no uses remaining."), { ready: false, why: "Move 1 has no uses remaining.", spent: true });
  assert.equal((state("Move 1 requires the user to act first.") as { spent: boolean }).spent, false);
});
