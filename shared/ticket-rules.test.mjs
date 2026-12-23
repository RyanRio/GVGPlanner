import assert from "node:assert/strict";
import test from "node:test";
import { dayAffording, ticketRules, ticketsReleased } from "./ticket-rules.mjs";

const NO5 = "2026-12-03T06:00:00.000Z";
const NO6 = "2027-02-03T06:00:00.000Z";

test("the release follows the event's start; earlier challenges keep daily income and no limit", () => {
  assert.deepEqual(ticketRules({}, NO5), { release: "daily", attacksPerDay: null });
  assert.deepEqual(ticketRules(undefined, NO6), { release: "all", attacksPerDay: 4 });
  assert.deepEqual(ticketRules(null, null), { release: "all", attacksPerDay: 4 }, "not dated yet = being set up");
});

test("a saved choice wins over the date", () => {
  assert.deepEqual(ticketRules({ ticketRelease: "daily", attacksPerDay: 6 }, NO6), { release: "daily", attacksPerDay: 6 });
  assert.deepEqual(ticketRules({ ticketRelease: "all", attacksPerDay: null }, NO5), { release: "all", attacksPerDay: 4 });
});

test("tickets received by day", () => {
  const days = [0, 1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(days.map((d) => ticketsReleased(d, "daily")), [0, 12, 15, 18, 21, 24, 27, 30]);
  assert.deepEqual(days.map((d) => ticketsReleased(d, "all")), [0, 30, 30, 30, 30, 30, 30, 30]);
  assert.deepEqual([dayAffording(20, "daily"), dayAffording(20, "all"), dayAffording(31, "all")], [4, 1, null]);
});
