import assert from "node:assert/strict";
import test from "node:test";
import { cheerPairGroups, cheerTeamKey, cheerTeamOverview, cheerTeamsAsTemplates, copiesFor, copyTargets, type CheerTeam } from "../../src/lib/cheer-teams";
import type { ImportedMember } from "../../src/types";

const pair = (pairId: string) => ({
  pairId, label: pairId, syncLevel: 5, isEx: true, rawValue: "2|0|5|1|1|0",
  roleCategory: "", roleLabel: "", exRoleCategory: "", exRoleLabel: "", type: "", premiumCategory: "general",
});
const member = (id: string, pairs: string[]): ImportedMember =>
  ({ id, displayName: id.toUpperCase(), pairs: pairs.map(pair), unmatchedKeys: [], premiumCounts: {} }) as unknown as ImportedMember;
const cheer = (memberId: string, pairs: string[], patch: Partial<CheerTeam> = {}): CheerTeam => ({
  id: crypto.randomUUID(), memberId, name: "Ludicolo cheer", notes: "", slots: pairs.map((pairId) => ({ pairId, alternates: [] })), ...patch,
});

const members = [
  member("ann", ["ludi", "zoro", "cinder"]),
  member("bob", ["ludi", "zoro", "cinder", "vap"]),
  member("cat", ["ludi", "zoro"]),
  member("dan", ["other"]),
  member("eve", ["ludi", "zoro", "cinder"]),
];

test("cheerTeamKey ignores slot order", () => {
  assert.equal(cheerTeamKey(cheer("a", ["x", "y"])), cheerTeamKey(cheer("b", ["y", "x"])));
  assert.notEqual(cheerTeamKey(cheer("a", ["x", "y"])), cheerTeamKey(cheer("a", ["x", "z"])));
});

test("copyTargets: owners first, skips the source member and those who already have it", () => {
  const team = cheer("ann", ["ludi", "zoro", "cinder"]);
  const existing = [team, cheer("eve", ["cinder", "ludi", "zoro"], { name: "renamed" })];
  const { targets, canCopy } = copyTargets(team, members, existing);
  assert.deepEqual(canCopy.map((t) => t.member.id), ["bob"]);
  assert.equal(targets.find((t) => t.member.id === "eve")?.alreadyHas, true);
  assert.equal(targets.find((t) => t.member.id === "cat")?.fielding.missing, 1);
  assert.ok(!targets.some((t) => t.member.id === "ann"));
  assert.deepEqual(targets.map((t) => t.member.id), ["bob", "eve", "cat", "dan"]);
});

test("copyTargets honours alternates", () => {
  const team = cheer("ann", ["ludi", "zoro"], { slots: [{ pairId: "ludi", alternates: [] }, { pairId: "cinder", alternates: ["zoro"] }] });
  assert.ok(copyTargets(team, members, [team]).canCopy.some((t) => t.member.id === "cat"));
});

test("copiesFor makes fresh rows and never duplicates", () => {
  const team = cheer("ann", ["ludi", "zoro", "cinder"], { notes: "after setup" });
  let n = 0;
  const copies = copiesFor(team, ["bob", "bob", "ann", "eve"], [team, cheer("eve", ["ludi", "zoro", "cinder"])], () => `id${++n}`);
  assert.deepEqual(copies.map((c) => [c.id, c.memberId, c.name, c.notes]), [["id1", "bob", "Ludicolo cheer", "after setup"]]);
  copies[0].slots[0].alternates.push("x");
  assert.equal(team.slots[0].alternates.length, 0);
});

test("overview groups identical teams across members", () => {
  const rows = [cheer("ann", ["ludi", "zoro"]), cheer("bob", ["zoro", "ludi"]), cheer("bob", ["vap"])];
  const overview = cheerTeamOverview(rows);
  assert.equal(overview.length, 2);
  assert.deepEqual(overview[0].memberIds, ["ann", "bob"]);
});

test("cheerTeamsAsTemplates returns only that member's teams", () => {
  const rows = [cheer("ann", ["ludi"]), cheer("bob", ["vap"])];
  const t = cheerTeamsAsTemplates(rows, "bob");
  assert.equal(t.length, 1);
  assert.equal(t[0].purpose, "cheer");
  assert.match(t[0].name, /^Cheer: /);
});

test("cheerPairGroups: only owned cheer-capable pairs, catalog sections first", () => {
  const m = {
    ...member("zed", ["brk", "deb", "reb", "atkReb", "typesup", "atkSup", "supRole", "exSup", "striker", "unowned-never"]),
  } as ImportedMember;
  m.pairs = m.pairs.map((p) => ({ ...p, roleLabel: p.pairId === "supRole" ? "Support" : "Strike (Physical)", exRoleLabel: p.pairId === "exSup" ? "Support" : "" }));
  const typeCatalog = [
    { usefulType: "Physical break", pairId: "brk", damageCategory: "sub_dps", notes: "" },
    { usefulType: "Support & debuff", pairId: "deb", damageCategory: "sub_dps", notes: "" },
    { usefulType: "Water", pairId: "reb", damageCategory: "rebuff", notes: "" },
    { usefulType: "Fire", pairId: "typesup", damageCategory: "sub_dps", notes: "" },
    { usefulType: "Fire", pairId: "striker", damageCategory: "physical", notes: "" },
    { usefulType: "Grass", pairId: "atkReb", damageCategory: "special", notes: "", extraRoles: ["rebuff"] },
    { usefulType: "Ice", pairId: "atkSup", damageCategory: "physical", notes: "", extraRoles: ["sub_dps"] },
    { usefulType: "Support & debuff", pairId: "notOwned", damageCategory: "sub_dps", notes: "" },
  ] as never;
  const groups = cheerPairGroups(m, typeCatalog);
  assert.deepEqual(groups.map((g) => [g.label, g.pairIds]), [
    ["Breaks", ["brk"]], ["Support & debuff", ["deb"]], ["Rebuff", ["reb", "atkReb"]],
    ["Type support (Pair Catalog)", ["typesup", "atkSup"]], ["Other Support-role pairs", ["supRole", "exSup"]],
  ]);
  const all = cheerPairGroups(m, typeCatalog, true);
  assert.deepEqual(all.at(-1), { label: "Rest of roster", pairIds: ["striker", "unowned-never"] });
});
