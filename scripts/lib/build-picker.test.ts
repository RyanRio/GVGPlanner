import assert from "node:assert/strict";
import { test } from "node:test";
import { ANY_TYPE, buildPairGroups, GENERALISTS, type BuildFilter } from "../../src/lib/build-picker";
import { defaultBuildFor, keepBuildChoices, newBuild, startBuild } from "../../src/lib/battle-builds";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog";
import type { CatalogPair } from "../../src/types";

const pair = (pairId: string, trainerName: string, type: string) => ({
  pairId, trainerName, type, label: `${trainerName} & Mon`, trainerAlt: "", pokemonName: "Mon", pokemonForm: "", roleCategory: "strike", roleLabel: "Strike",
  exRoleCategory: "", exRoleLabel: "", region: "", acquisition: "", premiumCategory: "none",
}) as unknown as CatalogPair;
const catalog = new Map([pair("a", "Ann", "Grass"), pair("b", "Bob", "Grass"), pair("c", "Cid", "Fire"), pair("d", "Dee", "Grass"), pair("e", "Eve", "Water")].map((p) => [p.pairId, p]));
const entry = (usefulType: string, pairId: string): TypePairEntry => ({ usefulType, pairId, damageCategory: "special", notes: "" });
const typeCatalog = [entry("Grass", "c"), entry("Grass", "b"), entry("Physical break", "e")];
const teams = [{ types: ["Grass"], slots: [{ pairId: "b", alternates: ["missing"] }] }, { types: ["Fire"], slots: [{ pairId: "e", alternates: [] }] }];
const groups = (filter: Partial<BuildFilter>, mine: string[] = [], built: string[] = []) =>
  buildPairGroups({ catalog, typeCatalog, teams, filter: { type: ANY_TYPE, query: "", scope: "all", ...filter }, mine: new Set(mine), built: new Set(built) })
    .map((g) => [g.title, g.pairs.map((p) => p.pairId).join("")]);

test("a type shows team pairs, then catalog picks, then the rest of the type, each once", () => {
  assert.deepEqual(groups({ type: "Grass" }), [["On Grass teams", "b"], ["Useful against Grass-weak leaders", "c"], ["Other Grass-type pairs", "ad"]]);
});
test("generalists are grouped by section and any type lists everything", () => {
  assert.deepEqual(groups({ type: GENERALISTS }), [["Physical break", "e"]]);
  assert.deepEqual(groups({}), [["All pairs", "abcde"]]);
});
test("a search ignores the type but keeps the scope", () => {
  assert.deepEqual(groups({ type: "Grass", query: "eve" }), [["Matches in every type", "e"]]);
  assert.deepEqual(groups({ type: "Grass", query: "eve", scope: "built" }), []);
  assert.deepEqual(groups({ type: "Grass", scope: "mine" }, ["a", "e"]), [["Other Grass-type pairs", "a"]]);
});

test("the first build for an owner and pair starts as the default, later ones don't", () => {
  const first = startBuild([], "a", null);
  assert.equal(first.isDefault, true);
  assert.equal(first.name, "Gym build");
  assert.equal(defaultBuildFor([first], "ann", "a"), first);
  assert.equal(startBuild([first], "a", null).isDefault, false);
  assert.equal(startBuild([first], "a", "ann").isDefault, true);
  assert.equal(startBuild([first], "b", null).isDefault, true);
});
test("reloading builds keeps what was picked, drops deleted builds and fills empty slots", () => {
  const gym = startBuild([], "a", null);
  const own = { ...newBuild("b", "ann"), isDefault: true };
  const other = newBuild("b", null, "Other");
  assert.deepEqual(keepBuildChoices(["", other.id, "gone"], ["a", "b", "b"], [], [gym, own, other], "ann"), [gym.id, other.id, own.id]);
  assert.deepEqual(keepBuildChoices([""], ["a"], [gym], [gym, own], "ann"), [""], "roster only was picked on purpose");
});
