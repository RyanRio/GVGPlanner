import assert from "node:assert/strict";
import { test } from "node:test";
import { gearMisfits } from "../../shared/gear-sets.mjs";
import { setupEffects, suggestSetupTeams } from "../../src/lib/setup-effects";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair } from "../../src/types";

const catalog = new Map([
  ["a", ["Stat Drop: Defense: An Opponent", "Stat Drop: SpDef: Self", "Rebuff: Fire"]],
  ["b", ["Stat Drop: Defense: All Opponents", "Up Rebuff: Grass", "Interference: Trap"]],
  ["c", ["Rebuff: Weakness"]],
  ["d", []],
].map(([id, tags]) => [id as string, { pairId: id, tags } as unknown as CatalogPair]));
const team = (...ids: string[]) => ({ slots: ids.map((pairId) => ({ pairId, alternates: [] })) });

test("setup effects come from opponent tags, the leader's type and the Pair Catalog", () => {
  const e = setupEffects(team("a", "b", "c"), "Grass", catalog, []);
  assert.deepEqual(e.defense, { pairIds: ["a", "b"], allOpponents: true });
  assert.deepEqual(e.specialDefense.pairIds, [], "lowering its own stat doesn't count");
  assert.deepEqual(e.rebuff.pairIds, ["c"], "another type's rebuff or raising it doesn't count");
  assert.deepEqual(e.affected.pairIds, ["b"]);
  assert.equal(setupEffects(team("a"), "Fire", catalog, []).defense.allOpponents, false);
  assert.deepEqual(setupEffects(team("d"), "Grass", catalog, [{ usefulType: "Grass", pairId: "d", damageCategory: "rebuff", notes: "" }]).rebuff.pairIds, ["d"]);
});

test("setup teams for a rotation: what they leave comes first, then not spoiling its status", () => {
  const pairs = new Map(Object.entries({
    drops: ["Stat Drop: Defense: All Opponents", "Stat Drop: SpDef: All Opponents"], rebuff: ["Rebuff: Poison"], poison: ["Status: Badly Poison", "Status: Poison"], para: ["Status: Paralysis"], burn: ["Status: Burn"], none: [],
  }).map(([pairId, tags]) => [pairId, { pairId, tags } as unknown as CatalogPair]));
  const saved = (name: string, pairIds: string[], purpose = "setup") => ({ ...team(...pairIds), name, purpose }) as unknown as TeamTemplate;
  const teams = [saved("attack", ["drops", "rebuff", "poison"], "attack"), saved("nothing", ["none", "none", "none"]), saved("spoils", ["drops", "rebuff", "poison", "para"]), saved("clean", ["drops", "rebuff", "poison"]), saved("para", ["drops", "rebuff", "para"])];
  const setup = { defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 2, conditions: ["Badly Poisoned"] };
  const found = suggestSetupTeams(teams, setup, "Poison", pairs, []);
  assert.deepEqual(found.map((s) => [s.team.name, s.missing, s.otherStatus]), [["clean", [], []], ["spoils", [], [{ pairId: "para", statuses: ["Paralysis"] }]], ["para", ["Badly Poisoned"], [{ pairId: "para", statuses: ["Paralysis"] }]]]);
  assert.equal(suggestSetupTeams(teams, { ...setup, conditions: ["Paralyzed"] }, "Poison", pairs, [])[0]!.team.name, "para");
  assert.deepEqual(suggestSetupTeams(teams, {}, "Poison", pairs, []), []);
});

test("gear misfits: other-type gear and skill gear without a shared theme", () => {
  const skill = (themeIds: number[]) => ({ kind: "skill" as const, featherId: null, themeIds, stats: [], effectIds: [] });
  const set = { slots: { Bandana: { kind: "type" as const, typeId: 13 }, Bracelet: { kind: "type" as const, typeId: null }, Pin: skill([1, 2]) } };
  assert.deepEqual(gearMisfits(set, [{ typeId: 5, themeIds: [3] }, { typeId: 4, themeIds: [2] }]), [{ slot: "Bandana", reason: "type", typeId: 13 }]);
  assert.deepEqual(gearMisfits(set, [{ typeId: 13, themeIds: [3] }]), [{ slot: "Pin", reason: "theme" }]);
  assert.deepEqual(gearMisfits(set, [{ typeId: 13 }]), [], "themes not known");
});
