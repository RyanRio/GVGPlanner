import assert from "node:assert/strict";
import test from "node:test";
import { mayOpen, PAGE_NAMES, pageFromUrl, pageShown, pageUrl, type AppView } from "../../src/lib/page-link";

test("every page's address opens that page again", () => {
  for (const view of Object.keys(PAGE_NAMES) as AppView[]) assert.equal(pageFromUrl(new URL(pageUrl(view, "https://x.test/?plan=c6")).search), view);
});
test("a page keeps the Gym Battle and leaves an open rotation behind", () => {
  assert.equal(pageUrl("roster", "https://x.test/?plan=c6&tool=rotations&rotation=r1"), "https://x.test/?plan=c6&page=roster");
  assert.equal(pageUrl("battle-plan", "https://x.test/?page=roster"), "https://x.test/");
});
test("links to a tool, and unknown pages", () => {
  assert.equal(pageFromUrl("?tool=gear"), "tools");
  assert.equal(pageFromUrl("?page=nonsense"), "battle-plan");
});
test("only admins open the admin pages, and the shared guest login has no records", () => {
  assert.equal(mayOpen("challenge-admin", "member"), false);
  assert.equal(mayOpen("type-catalog", "admin"), true);
  assert.equal(mayOpen("records", "guest"), false);
});
test("guests start on Builds & Damage while the plan is private, and on the plan once they may see it", () => {
  assert.equal(pageShown("battle-plan", "guest", true), "tools");
  assert.equal(pageShown("damage-log", "member", true), "tools");
  assert.equal(pageShown("teams", "guest", true), "teams");
  assert.equal(pageShown("battle-plan", "guest"), "battle-plan");
  assert.equal(pageShown("challenge-admin", "member"), "battle-plan");
});
