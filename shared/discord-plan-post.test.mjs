import test from "node:test";
import assert from "node:assert/strict";
import { buildPlanPost, chunk } from "./discord-plan-post.mjs";

const leaders = [{ slot: 1, name: "Brock", weakness: "Fighting" }, { slot: 2, name: "Misty", weakness: "Electric" }];
const a = (id, memberId, purpose, tickets, day, notes = "") => ({ id, memberId, purpose, tickets, day, notes });

test("lists only open attempts for the day, grouped by circuit then leader", () => {
  const post = buildPlanPost({
    challengeName: "Pasio Gym Battle No. 5",
    day: 2,
    leaders,
    cells: [
      { leaderSlot: 2, circuit: 4, notes: "Clear sides first", attempts: [a("m1", "rei", "setup", 1, 2), a("m2", "tony", "attack", 2, 2, "NC Dawn lead")] },
      { leaderSlot: 1, circuit: 4, attempts: [a("b1", "squirtle", "setup", 1, 1), a("b2", "simit", "attack", 2, 2)] },
      { leaderSlot: 1, circuit: 3, attempts: [a("c1", "misaki", "attack", 3, 2)] },
      { leaderSlot: 2, circuit: 5, attempts: [a("d1", "adam", "attack", 3, 3)] },
    ],
    reports: [
      { attemptId: "c1", leaderSlot: 1, circuit: 3, status: "completed", cleared: true },
      { attemptId: "m1", leaderSlot: 2, circuit: 4, status: "void", cleared: false },
    ],
    memberLabel: (id) => `@${id}`,
    ruleFor: (slot, circuit) => (circuit === 4 && slot === 1 ? "Physical only" : ""),
  });
  const text = post.chunks.join("\n");
  assert.equal(post.chunks.length, 1);
  assert.match(text, /\*\*Pasio Gym Battle No\. 5 — Day 2 plan\*\*/);
  assert.doesNotMatch(text, /Circuit 3/, "cleared battle is omitted");
  assert.doesNotMatch(text, /adam/, "other days are omitted");
  assert.ok(text.indexOf("**Brock**") < text.indexOf("**Misty**"));
  assert.match(text, /\*\*Brock\*\* \(Fighting weak\) · Physical only\n2\. Attack · @simit · 2t/);
  assert.match(text, /> Clear sides first\n1\. Setup · @rei · 1t\n2\. Attack · @tony · 2t — NC Dawn lead/);
  assert.deepEqual(post.memberIds.sort(), ["rei", "simit", "tony"]);
  assert.equal(post.attemptCount, 3);
  assert.equal(post.tickets, 5);
});

test("empty days say so, and long posts split under the Discord limit", () => {
  const empty = buildPlanPost({ challengeName: "X", day: 7, leaders, cells: [], reports: [], memberLabel: (id) => id });
  assert.match(empty.chunks[0], /No open attempts/);
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i} `.repeat(5));
  const parts = chunk(lines);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1900));
  assert.equal(parts.join("\n"), lines.join("\n"));
});
