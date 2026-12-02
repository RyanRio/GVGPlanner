import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultSelection,
  legacyCandidates,
  refreshCatalogSelection,
  selectCatalogPairs,
  updateManualPicks,
} from "../../src/lib/type-pair-catalog";
import type { TypePairEntry } from "../../src/lib/type-pair-catalog";
import type {
  CatalogPair,
  GymChallenge,
  GymChallengeLeader,
} from "../../src/types";
import { buildLeaderMemberRows } from "../../src/lib/recommendations";
import type { ImportedMember } from "../../src/types";

const pair = (id: string): CatalogPair => ({
  pairId: id,
  label: id,
  trainerName: "",
  trainerAlt: "",
  pokemonName: "",
  pokemonForm: "",
  roleCategory: "tech",
  roleLabel: "Tech",
  exRoleCategory: "",
  exRoleLabel: "",
  type: "Normal",
  region: "",
  acquisition: "",
  premiumCategory: "general",
});
const catalog = new Map(
  ["physical", "special", "mixed", "sub", "legacy", "manual"].map((id) => [
    id,
    pair(id),
  ]),
);
const entry = (
  id: string,
  damageCategory: TypePairEntry["damageCategory"],
  usefulType = "Fire",
): TypePairEntry => ({ pairId: id, damageCategory, usefulType, notes: "" });
const entries = [
  entry("physical", "physical"),
  entry("special", "special"),
  entry("mixed", "both"),
  entry("sub", "sub_dps"),
  entry("legacy", "unclassified"),
  entry("physical", "special", "Water"),
];
const leader = (): GymChallengeLeader => ({
  slotNumber: 1,
  leaderName: "Test",
  weaknessType: "Fire",
  bossType: "Grass",
  battle1Effect: "",
  battle2Effect: "",
  battle3Effect: "",
  importantPairs: [],
  rebuffPairs: [],
});

test("usefulness matches selected types independently of native type and includes mixed attackers", () => {
  const selection = {
    ...defaultSelection("Fire"),
    damage: "physical" as const,
    includeSubDps: false,
  };
  assert.deepEqual(
    selectCatalogPairs(entries, catalog, selection).map((p) => p.pairId),
    ["mixed", "physical"],
  );
  assert.deepEqual(
    selectCatalogPairs(entries, catalog, {
      ...selection,
      damage: "special",
      includeSubDps: true,
    }).map((p) => p.pairId),
    ["mixed", "special", "sub"],
  );
  assert.deepEqual(
    selectCatalogPairs(entries, catalog, { ...selection, types: [] }),
    [],
  );
});
test("multi-type matches merge categories once and respect exclusions and missing metadata", () => {
  const result = selectCatalogPairs(
    [...entries, entry("missing", "physical")],
    catalog,
    {
      ...defaultSelection("Fire"),
      types: ["Fire", "Water"],
      excludedPairIds: ["mixed"],
    },
  );
  assert.equal(result.filter((p) => p.pairId === "physical").length, 1);
  assert.equal(
    result.find((p) => p.pairId === "physical")?.damageCategory,
    "both",
  );
  assert.ok(
    !result.some((p) => ["mixed", "legacy", "missing"].includes(p.pairId)),
  );
});
test("snapshots change only on refresh; repeated refreshes preserve manual additions, removals and classifications", () => {
  const selection = defaultSelection("Fire");
  const firstCandidates = selectCatalogPairs(entries, catalog, selection);
  const first = refreshCatalogSelection(
    {
      ...leader(),
      importantPairs: [{ ...pair("manual"), damageCategory: "special" }],
    },
    firstCandidates,
    selection,
  );
  assert.equal(leader().importantPairs.length, 0);
  const edited = {
    ...first,
    importantPairs: first.importantPairs
      .filter((p) => p.pairId !== "mixed")
      .map((p) =>
        p.pairId === "physical"
          ? { ...p, damageCategory: "sub_dps" as const }
          : p,
      ),
  };
  const nextCandidates = selectCatalogPairs(
    [entry("physical", "special"), entry("mixed", "both")],
    catalog,
    selection,
  );
  const next = refreshCatalogSelection(
    edited,
    nextCandidates,
    edited.catalogSelection!,
  );
  assert.deepEqual(
    next.importantPairs.map((p) => p.pairId),
    ["manual", "physical"],
  );
  assert.equal(
    next.importantPairs.find((p) => p.pairId === "physical")?.damageCategory,
    "sub_dps",
  );
  assert.ok(next.catalogSelection!.excludedPairIds.includes("mixed"));
  const third = refreshCatalogSelection(next, [], next.catalogSelection!);
  assert.deepEqual(
    third.importantPairs.map((p) => p.pairId),
    ["manual", "physical"],
  );
});
test("a manual pair also present in the catalog stays manual across repeated refreshes", () => {
  const selection = defaultSelection("Fire");
  const first = refreshCatalogSelection(
    {
      ...leader(),
      importantPairs: [{ ...pair("physical"), damageCategory: "physical" }],
    },
    selectCatalogPairs(entries, catalog, selection),
    selection,
  );
  const second = refreshCatalogSelection(first, [], first.catalogSelection!);
  assert.deepEqual(
    second.importantPairs.map((p) => p.pairId),
    ["physical"],
  );
});
test("catalog category changes and removals update generated picks", () => {
  const selection = defaultSelection("Fire");
  const first = refreshCatalogSelection(
    leader(),
    selectCatalogPairs(entries, catalog, selection),
    selection,
  );
  const next = refreshCatalogSelection(
    first,
    selectCatalogPairs([entry("physical", "special")], catalog, selection),
    first.catalogSelection!,
  );
  assert.deepEqual(
    next.importantPairs.map((p) => [p.pairId, p.damageCategory]),
    [["physical", "special"]],
  );
});
test("legacy import groups by weakness and flags disagreements without mutating challenges", () => {
  const a = {
    ...leader(),
    importantPairs: [
      { ...pair("physical"), damageCategory: "physical" as const },
    ],
  };
  const b = {
    ...leader(),
    importantPairs: [
      { ...pair("physical"), damageCategory: "sub_dps" as const },
      pair("legacy"),
    ],
  };
  const challenges = [
    { name: "One", leaders: [a] },
    { name: "Two", leaders: [b] },
  ] as GymChallenge[];
  const candidates = legacyCandidates(challenges);
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].usefulType, "Fire");
  assert.equal(candidates[0].conflicts, true);
  assert.equal(candidates[0].sources.length, 2);
  assert.equal(candidates[1].damageCategory, "unclassified");
  assert.equal(b.importantPairs[0].damageCategory, "sub_dps");
});

test("recommendations respect catalog picks instead of reintroducing excluded fallback strikers", () => {
  const member: ImportedMember = {
    id: "owner",
    displayName: "Owner",
    pairs: [
      {
        ...pair("unselected"),
        type: "Fire",
        premiumCategory: "master_fair",
        roleCategory: "strike",
        syncLevel: 5,
        isEx: true,
        rawValue: "5 EX",
      },
    ],
    unmatchedKeys: [],
    premiumCounts: {} as ImportedMember["premiumCounts"],
  };
  assert.ok(buildLeaderMemberRows(leader(), [member])[0].score > 0);
  const rows = buildLeaderMemberRows(
    { ...leader(), catalogSelection: defaultSelection("Fire") },
    [member],
  );
  assert.equal(rows[0].score, 0);
  assert.deepEqual(rows[0].fallbackPairs, []);
});

test("removing a generated pick records an exclusion that can be explicitly selected again", () => {
  const selection = defaultSelection("Fire");
  const candidates = selectCatalogPairs(
    [entry("mixed", "both")],
    catalog,
    selection,
  );
  const generated = refreshCatalogSelection(leader(), candidates, selection);
  const removed = updateManualPicks(generated, []);
  assert.deepEqual(removed.catalogSelection!.excludedPairIds, ["mixed"]);
  assert.deepEqual(removed.catalogSelection!.baseline, []);
  const reselected = { ...removed.catalogSelection!, excludedPairIds: [] };
  const next = refreshCatalogSelection(removed, candidates, reselected);
  assert.deepEqual(
    next.importantPairs.map((p) => p.pairId),
    ["mixed"],
  );
});

test("pairs sharing a display label get their type (or id) appended", async () => {
  const { disambiguateLabels } = await import("../../src/lib/gvg-data");
  const byId = new Map([
    ["157|0892", { pairId: "157|0892", label: "Victor (Academy) & Urshifu Other Form", type: "Dark" }],
    ["157|0892|2", { pairId: "157|0892|2", label: "Victor (Academy) & Urshifu Other Form", type: "Water" }],
    ["a", { pairId: "a", label: "Same", type: "Fire" }],
    ["b", { pairId: "b", label: "Same", type: "Fire" }],
    ["u", { pairId: "u", label: "Unique", type: "Fire" }],
  ]);
  disambiguateLabels(byId);
  assert.equal(byId.get("157|0892|2")!.label, "Victor (Academy) & Urshifu Other Form (Water)");
  assert.equal(byId.get("157|0892")!.label, "Victor (Academy) & Urshifu Other Form (Dark)");
  assert.equal(byId.get("a")!.label, "Same (Fire, a)");
  assert.equal(byId.get("u")!.label, "Unique");
});
