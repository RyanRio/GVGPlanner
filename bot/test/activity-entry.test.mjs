import assert from "node:assert/strict";
import test from "node:test";
import { GRID_EDITOR_ENTRY_POINT, launchGridEditor, registerGridEditorEntryPoint } from "../src/activity-entry.mjs";

const Routes = { applicationCommands: (app) => `/applications/${app}/commands`, applicationCommand: (app, id) => `/applications/${app}/commands/${id}` };

test("entry point command launches the activity from Discord", () => {
  assert.equal(GRID_EDITOR_ENTRY_POINT.type, 4);
  assert.equal(GRID_EDITOR_ENTRY_POINT.handler, 2);
  assert.match(GRID_EDITOR_ENTRY_POINT.name, /^[a-z0-9_-]{1,32}$/);
});

test("registration edits the existing entry point instead of adding a second", async () => {
  const calls = [];
  const rest = (existing) => ({
    get: async (route) => { calls.push(["get", route]); return existing; },
    patch: async (route, { body }) => { calls.push(["patch", route]); return body; },
    post: async (route, { body }) => { calls.push(["post", route]); return body; },
  });
  await registerGridEditorEntryPoint(rest([{ id: "9", type: 1, name: "gvg" }, { id: "7", type: 4, name: "launch" }]), "1", Routes);
  assert.deepEqual(calls.at(-1), ["patch", "/applications/1/commands/7"]);
  await registerGridEditorEntryPoint(rest([{ id: "9", type: 1, name: "gvg" }]), "1", Routes);
  assert.deepEqual(calls.at(-1), ["post", "/applications/1/commands"]);
});

test("buttons launch the activity through discord.js", async () => {
  let launched = false;
  await launchGridEditor({ launchActivity: async () => { launched = true; } });
  assert.ok(launched);
  await assert.rejects(launchGridEditor({}), /launch activities/);
});
