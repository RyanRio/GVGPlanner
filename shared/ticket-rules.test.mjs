import assert from "node:assert/strict";
import test from "node:test";
import { attackLimit, dayAffording, ticketRules, ticketsReleased } from "./ticket-rules.mjs";

const NO5 = "2026-12-03T06:00:00.000Z";
const NO6 = "2027-02-03T06:00:00.000Z";

test("the release follows the event's start; earlier challenges keep daily income and no limit", () => {
  assert.deepEqual(ticketRules({}, NO5), { release: "daily", attacksPerDay: null, playerAttacksPerDay: {} });
  assert.deepEqual(ticketRules(undefined, NO6), { release: "all", attacksPerDay: 4, playerAttacksPerDay: {} });
  assert.deepEqual(ticketRules(null, null), { release: "all", attacksPerDay: 4, playerAttacksPerDay: {} }, "not dated yet = being set up");
});

test("a saved choice wins over the date", () => {
  assert.deepEqual(ticketRules({ ticketRelease: "daily", attacksPerDay: 6 }, NO6), { release: "daily", attacksPerDay: 6, playerAttacksPerDay: {} });
  assert.deepEqual(ticketRules({ ticketRelease: "all", attacksPerDay: null }, NO5), { release: "all", attacksPerDay: 4, playerAttacksPerDay: {} });
});

test("tickets received by day", () => {
  const days = [0, 1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(days.map((d) => ticketsReleased(d, "daily")), [0, 12, 15, 18, 21, 24, 27, 30]);
  assert.deepEqual(days.map((d) => ticketsReleased(d, "all")), [0, 30, 30, 30, 30, 30, 30, 30]);
  assert.deepEqual([dayAffording(20, "daily"), dayAffording(20, "all"), dayAffording(31, "all")], [4, 1, null]);
});

test("a player's own limit wins over the gym's", () => {
  const rules = ticketRules({ playerAttacksPerDay: { ann: 8 } }, NO6);
  assert.deepEqual([attackLimit(rules, "ann"), attackLimit(rules, "bob"), attackLimit(ticketRules({}, NO5), "bob")], [8, 4, null]);
});
