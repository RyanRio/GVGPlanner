import assert from "node:assert/strict";
import test from "node:test";
import { commentCounts, flattenPresence, initials, relativeTime, type BattleComment } from "../../src/lib/collab";

const comment = (leaderSlot: number, circuit: number): BattleComment => ({
  id: crypto.randomUUID(), leaderSlot, circuit, authorProfile: "p", authorName: "Ryan", body: "hi", createdAt: new Date().toISOString(),
});

test("comment counts group by leader and circuit", () => {
  const counts = commentCounts([comment(1, 1), comment(1, 1), comment(2, 4)]);
  assert.equal(counts.get("1:1"), 2);
  assert.equal(counts.get("2:4"), 1);
  assert.equal(counts.get("3:1"), undefined);
});

test("presence keeps the latest state per tab and marks self", () => {
  const base = { view: "battle-plan", leaderSlot: 1, circuit: 2, editing: false };
  const viewers = flattenPresence(
    { a: [{ ...base, name: "Old" }, { ...base, name: "Ryan" }], b: [{ ...base, name: "Pab", editing: true }] },
    "a",
  );
  assert.deepEqual(viewers.map((v) => [v.name, v.self, v.editing]), [["Ryan", true, false], ["Pab", false, true]]);
});

test("initials and relative times are compact", () => {
  assert.equal(initials("Neo Champion"), "NC");
  assert.equal(initials("pab"), "PA");
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.equal(relativeTime("2026-12-04T11:59:50Z", now), "just now");
  assert.equal(relativeTime("2026-12-04T11:50:00Z", now), "10m");
  assert.equal(relativeTime("2026-12-04T09:00:00Z", now), "3h");
});
