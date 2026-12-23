import assert from "node:assert/strict";
import { test } from "node:test";
import { gearMisfits } from "../../shared/gear-sets.mjs";
import { setupEffects } from "../../src/lib/setup-effects";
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

test("gear misfits: other-type gear and skill gear without a shared theme", () => {
  const skill = (themeIds: number[]) => ({ kind: "skill" as const, featherId: null, themeIds, stats: [], effectIds: [] });
  const set = { slots: { Bandana: { kind: "type" as const, typeId: 13 }, Bracelet: { kind: "type" as const, typeId: null }, Pin: skill([1, 2]) } };
  assert.deepEqual(gearMisfits(set, [{ typeId: 5, themeIds: [3] }, { typeId: 4, themeIds: [2] }]), [{ slot: "Bandana", reason: "type", typeId: 13 }]);
  assert.deepEqual(gearMisfits(set, [{ typeId: 13, themeIds: [3] }]), [{ slot: "Pin", reason: "theme" }]);
  assert.deepEqual(gearMisfits(set, [{ typeId: 13 }]), [], "themes not known");
});
