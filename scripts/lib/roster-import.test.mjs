import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRemoteImportSql,
  catalogFromRows,
  isSyncPairsTrackerExport,
  parseRoster,
  sqlLiteral
} from "./roster-import.mjs";

const catalog = catalogFromRows([
  { id: "10001|1", display_label: "Red & Pikachu", premium_category: null, image_paths: ["red.png", "red_EX.png"] },
  { id: "10002|1", display_label: "Blue & Pidgeot", premium_category: null, image_paths: ["blue.png"] }
]);

test("parseRoster maps sync levels, EX art and unmatched keys", () => {
  const roster = parseRoster("Ash Ketchum", { "10001|1": "4|1", "10002|1": "0|0", "99999|1": "2|0" }, catalog);
  assert.equal(roster.memberSlug, "ash-ketchum");
  assert.deepEqual(roster.importedPairs, [
    { pair_id: "10001|1", sync_level: 5, is_ex: true, raw_value: "4|1" },
    { pair_id: "10002|1", sync_level: 1, is_ex: false, raw_value: "0|0" }
  ]);
  assert.deepEqual(roster.unmatchedKeys, ["99999|1"]);
});

test("isSyncPairsTrackerExport rejects non-exports", () => {
  assert.equal(isSyncPairsTrackerExport({ "10001|1": "4|1" }), true);
  assert.equal(isSyncPairsTrackerExport({}), false);
  assert.equal(isSyncPairsTrackerExport([]), false);
  assert.equal(isSyncPairsTrackerExport({ name: "x|y" }), false);
});

test("sqlLiteral escapes single quotes", () => {
  assert.equal(sqlLiteral("O'Brien"), "'O''Brien'");
});

test("buildRemoteImportSql pins auth, escapes input and stays transactional", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const roster = parseRoster("D'Arcy", { "10001|1": "1|0" }, catalog);
  const sql = buildRemoteImportSql(id, roster, { "10001|1": "1|0" });
  assert.match(sql, /^begin;/);
  assert.match(sql, /commit;$/);
  assert.match(sql, /public\.import_member_roster_internal\(/);
  assert.ok(sql.includes(`'{"sub":"${id}","role":"authenticated"}'`));
  assert.ok(sql.includes("'D''Arcy'"));
  assert.throws(() => buildRemoteImportSql("not-a-uuid'; drop table x; --", roster, {}), /Invalid importer/);
});
