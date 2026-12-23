import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, parseSettings } from "../../src/lib/settings";

test("stored settings: missing, broken or wrongly typed values take the default", () => {
  assert.deepEqual(parseSettings('{"developerMode":true}'), { developerMode: true });
  for (const text of [null, "", "{", "[]", '{"developerMode":"yes"}', '{"other":1}']) assert.deepEqual(parseSettings(text), DEFAULT_SETTINGS);
});
