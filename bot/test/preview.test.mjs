// Every answer in preview/scenes.mjs, run through the real handler and checked against Discord's limits; and what is new on those cards.
import test from "node:test";
import assert from "node:assert/strict";
import { problems } from "../preview/discord.mjs";
import { SCENES } from "../preview/scenes.mjs";
import { createWorld, find } from "../preview/world.mjs";
import { createBattleData } from "../src/battle-data.mjs";
import { memberMessage, NOT_WORKING } from "../src/errors.mjs";
import { gridProblems } from "../src/grid-card.mjs";
import { shortPair, withoutForm } from "../src/pairs.mjs";
import { readTimes } from "../src/schedule-card.mjs";
import { said as textOf } from "./said.mjs";

const battle = createBattleData({});
const quiet = async (run) => { const { warn, error } = console; console.warn = console.error = () => {}; try { return await run(); } finally { Object.assign(console, { warn, error }); } };
const world = (as, stage) => createWorld({ as, stage, battle });

test("every previewed answer is within Discord's limits, and none shows a technical error", () => quiet(async () => {
  await Promise.all(Object.entries(SCENES).map(async ([title, scene]) => {
    const { last, sent, form } = await scene.run(world(scene.as, scene.stage));
    assert.ok(last || form, `${title} answers`);
    for (const m of sent) {
      assert.deepEqual(problems(m), [], title);
      assert.doesNotMatch(textOf(m), /undefined|\[object|NaN|isn't working right now/, title);
    }
  }));
}));

test("/help names only what this person can use", () => quiet(async () => {
  const [ann, officer, guest, stranger] = await Promise.all(["ann", "officer", "guest", "stranger"].map(async (as) => (await world(as).command("help")).last));
  assert.match(textOf(ann), /You are \*\*Ann\*\*/);
  assert.ok(find(ann, "My jobs") && find(ann, "Today's plan"));
  assert.doesNotMatch(textOf(ann), /Officers/);
  assert.match(textOf(officer), /Officers/);
  for (const m of [guest, stranger]) { assert.equal(m.components.length, 0); assert.doesNotMatch(textOf(m), /gvg plan|gvg next/); }
  assert.match(textOf(guest), /You are \*\*Gus\*\*, a guest/);
  assert.match(textOf(stranger), /Ask an officer to link you/);
}));

test("the plan's pages go forth and back, and start with the same circuits", () => quiet(async () => {
  const w = world("ann"), first = (await w.command("gvg plan", { from: 1, to: 17 })).last, next = find(first, "Next");
  assert.ok(find(first, "Previous").disabled);
  const second = (await w.press(next.custom_id)).last;
  assert.notEqual(textOf(second), textOf(first));
  assert.equal(textOf((await w.press(find(second, "Previous").custom_id)).last), textOf(first));
  // Somebody outside the gym can't page through it either.
  assert.match(textOf((await world("guest").press(next.custom_id)).last), /private to gym members/);
}));

test("a schedule is added to and cleared with buttons, for the presser", () => quiet(async () => {
  const w = world("ann"), card = (await w.command("gvg schedule")).last;
  const added = (await w.submit((await w.press(find(card, "I'm busy").custom_id)).form, { days: "weekdays", times: "9am-5pm", note: "work" })).last;
  assert.match(textOf(added), /Added for \*\*Ann\*\*: Busy · weekdays · 9 AM–5 PM[\s\S]*2\. Busy · weekdays · 9 AM–5 PM — work/);
  const removed = (await w.pick(find(added, "Remove a time").custom_id, "e9")).last;
  assert.doesNotMatch(textOf(removed), /2\. Busy/);
  // Another player's card has no buttons: they would change the presser's own times.
  assert.equal((await w.command("gvg schedule", { player: "300000000000000002" })).last.components?.length ?? 0, 0);
}));

test("the times form: a list, a date, or both that can't go together", () => {
  const fields = (v) => ({ getTextInputValue: (id) => v[id] ?? "", getStringSelectValues: () => (v.days ? [v.days] : []) });
  assert.deepEqual(readTimes(fields({ days: "today", times: "6pm-11pm" }), "free"), { kind: "free", date: "today", days: undefined, from: "6pm-11pm", allDay: false, note: undefined });
  assert.deepEqual(readTimes(fields({ date: "2/4-2/6" }), "busy"), { kind: "busy", date: "2/4-2/6", days: undefined, from: undefined, allDay: true, note: undefined });
  assert.throws(() => readTimes(fields({ days: "today", date: "2/4" }), "free"), /not both/);
  assert.throws(() => readTimes(fields({ times: "6pm" }), "free"), /Say which days/);
});

test("errors: a member's own mistake is told as it is, the host's problems are not, and officers see both", () => {
  assert.equal(memberMessage(new Error("Couldn't read the time \"late\". Try 7am.")), "Couldn't read the time \"late\". Try 7am.");
  const host = new Error("No BattlePlanner checkout on the bot host (/x).");
  assert.equal(memberMessage(host), NOT_WORKING);
  assert.match(memberMessage(host, { officer: true }), /For officers: No BattlePlanner checkout/);
  assert.match(memberMessage(Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" })), /took too long/);
});

test("pair names: without the form in the game data, and the trainer alone where that is clear", () => {
  assert.equal(withoutForm("Red & Charizard Mega Evolution"), "Red & Charizard");
  const catalog = [{ id: "a", label: "Red (1996) & Pikachu" }, { id: "b", label: "Rika & Great Tusk" }, { id: "c", label: "Rika & Clodsire" }];
  assert.deepEqual(catalog.map((p) => shortPair(catalog, p.id, p.label)), ["Red (1996)", "Rika & Great Tusk", "Rika & Clodsire"]);
});

test("a grid's problems are counted, not listed by cell number", () => {
  assert.equal(gridProblems(["Grid cell 1 requires move level 2.", "Grid cell 2 requires move level 3.", "Grid cell 9 is disconnected from the center.", "Grid uses 70 energy; limit is 60."]),
    "2 cells need a higher move level, 1 cell isn't connected to the center, Grid uses 70 energy; limit is 60");
});
