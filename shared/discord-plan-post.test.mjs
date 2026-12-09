import test from "node:test";
import assert from "node:assert/strict";
import { buildPlanPost, chunk } from "./discord-plan-post.mjs";
import { roundParameter, shortRuleLabel } from "./battle-rule.mjs";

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

test("a circuit range limits the post; without a day it shows every day", () => {
  const at = (id, memberId, day) => ({ id, memberId, purpose: "attack", tickets: 1, day, notes: "" });
  const cells = [
    { leaderSlot: 1, circuit: 1, attempts: [at("a", "wally", 1)] },
    { leaderSlot: 2, circuit: 3, attempts: [at("b", "sid", 1), at("c", "penguin", 2)] },
    { leaderSlot: 1, circuit: 4, attempts: [at("d", "pab", 1)] },
  ];
  const base = { challengeName: "No. 5", leaders: [{ slot: 1, name: "Brock" }, { slot: 2, name: "Misty" }], cells, reports: [], memberLabel: (id) => id };
  const early = buildPlanPost({ ...base, day: null, circuits: { from: 1, to: 3 } });
  const text = early.chunks.join("\n");
  assert.match(text, /^\*\*No\. 5 — C1–C3 plan\*\*/);
  assert.match(text, /Attack · wally · 1t · day 1/);
  assert.match(text, /Attack · penguin · 1t · day 2/);
  assert.doesNotMatch(text, /pab/);
  assert.equal(early.attemptCount, 3);
  const day1 = buildPlanPost({ ...base, day: 1, circuits: { from: 3, to: 3 } });
  assert.match(day1.chunks[0], /— Day 1 · C3 plan/);
  assert.equal(day1.attemptCount, 1);
  const open = buildPlanPost({ ...base, day: 1, circuits: { from: 4 } });
  assert.match(open.chunks[0], /— Day 1 · C4\+ plan/);
  assert.deepEqual(open.memberIds, ["pab"]);
  const none = buildPlanPost({ ...base, day: null, circuits: { from: 10, to: 12 } });
  assert.match(none.chunks.join("\n"), /No open attempts are scheduled in C10–C12/);
});

test("dayOf: a day post includes attempts scheduled automatically for that day", async () => {
  const { buildPlanPost } = await import("./discord-plan-post.mjs");
  const cells = [{ leaderSlot: 1, circuit: 4, attempts: [{ id: "x", memberId: "ann", purpose: "attack", tickets: 2, day: null }] }];
  const base = { challengeName: "GVG", leaders: [{ slot: 1, name: "Brock" }], cells, reports: [], memberLabel: (id) => id };
  assert.equal(buildPlanPost({ ...base, day: 2 }).attemptCount, 0);
  assert.equal(buildPlanPost({ ...base, day: 2, dayOf: () => 2 }).attemptCount, 1);
  assert.match(buildPlanPost({ ...base, day: null, dayOf: () => 2 }).chunks[0], /2t · day 2/);
});

test("teams show as pairs; a note that only repeats a team name is dropped", () => {
  const cells = [{ leaderSlot: 1, circuit: 5, attempts: [
    { id: "x", memberId: "ann", purpose: "attack", tickets: 3, day: 1, team: ["a", "b", "c"], notes: "Water nuke" },
    { id: "y", memberId: "bo", purpose: "attack", tickets: 3, day: 1, team: ["a"], notes: "Use Dawn lead" },
    { id: "z", memberId: "cy", purpose: "setup", tickets: 1, day: 1, team: [], notes: "Water nuke" },
  ] }];
  const text = buildPlanPost({
    challengeName: "GVG", day: 1, leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }], cells, reports: [], memberLabel: (id) => id,
    pairLabel: (id) => id.toUpperCase(), teamNames: ["water nuke"],
  }).chunks[0];
  assert.match(text, /1\. Attack · ann · 3t · A \/ B \/ C$/m);
  assert.match(text, /2\. Attack · bo · 3t · A — Use Dawn lead/);
  assert.match(text, /3\. Setup · cy · 1t — Water nuke/, "kept when there are no pairs to show");
});

test("short rule labels", () => {
  assert.equal(shortRuleLabel("Zero special damage"), "Physical only");
  assert.equal(shortRuleLabel("Zero physical damage"), "Special only");
  assert.equal(shortRuleLabel("No rules"), "");
  assert.equal(shortRuleLabel("Zero damage when not super effective"), "Zero damage when not super effective");
  const mods = ["Zero special damage", "Zero physical damage", "X"];
  assert.equal(roundParameter(null, mods, 2, 1), "No rules");
  assert.equal(roundParameter(null, mods, 4, 1), "Zero special damage");
  assert.equal(roundParameter(null, mods, 4, 2), "Zero physical damage");
});

test("stalled battles (runs reported, not cleared, nothing left planned) show on any post but not in one player's view", () => {
  const at = (id, memberId, day) => ({ id, memberId, purpose: "attack", tickets: 1, day, team: [], notes: "" });
  const cells = [
    { leaderSlot: 5, circuit: 5, attempts: [at("k1", "vortex", 1)] },
    { leaderSlot: 1, circuit: 5, attempts: [at("b1", "pab", 2)] },
  ];
  const reports = [{ attemptId: "k1", leaderSlot: 5, circuit: 5, status: "completed", cleared: false }];
  const base = { challengeName: "No. 5", leaders: [{ slot: 1, name: "Brock" }, { slot: 5, name: "Koga", weakness: "Poison" }], cells, reports, memberLabel: (id) => id };
  const post = buildPlanPost({ ...base, day: 2, circuits: { from: 5, to: 5 } });
  const text = post.chunks.join("\n");
  assert.match(text, /\*\*Koga\*\* \(Poison weak\)\n⚠️ _Not cleared — 1 run reported, no attempts left planned\. Needs another attack\._/);
  assert.match(text, /1 attempt · 1 tickets\. 1 battle needs another attack\./);
  assert.equal(post.stalledCount, 1);
  assert.equal(post.attemptCount, 1);
  const mine = buildPlanPost({ ...base, day: 2, memberIds: ["pab"] });
  assert.doesNotMatch(mine.chunks.join("\n"), /Koga/);
  const cleared = buildPlanPost({ ...base, day: 2, reports: [...reports, { attemptId: "x", leaderSlot: 5, circuit: 5, status: "completed", cleared: true }] });
  assert.doesNotMatch(cleared.chunks.join("\n"), /Koga/);
});

test("teamNotes: the saved team's notes go on a line under the attempt, unless the attempt note already says it", () => {
  const cells = [{ leaderSlot: 1, circuit: 3, attempts: [
    { id: "x1", memberId: "pab", purpose: "attack", tickets: 2, day: 1, team: ["p1"], notes: "Rika team" },
    { id: "x2", memberId: "rei", purpose: "setup", tickets: 1, day: 1, team: ["p2"], notes: "burn first" },
    { id: "x3", memberId: "sid", purpose: "attack", tickets: 2, day: 1, team: ["p3"], notes: "" },
  ] }];
  const notes = { x1: "Sabi syncs first, Rika moves after", x2: "Burn first", x3: "" };
  const base = { challengeName: "No. 5", day: 1, leaders, cells, reports: [], memberLabel: (id) => id, teamNames: ["Rika team"] };
  const text = buildPlanPost({ ...base, teamNotes: (att) => notes[att.id] }).chunks.join("\n");
  assert.match(text, /1\. Attack · pab · 2t · p1\n   ↳ _Sabi syncs first, Rika moves after_\n2\. Setup/);
  assert.match(text, /2\. Setup · rei · 1t · p2 — burn first\n3\. Attack/, "a note already in the attempt isn't repeated");
  assert.doesNotMatch(buildPlanPost(base).chunks.join("\n"), /↳/, "no team notes without teamNotes");
});
