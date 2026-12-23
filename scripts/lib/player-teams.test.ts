import assert from "node:assert/strict";
import test from "node:test";
import { groupByType, playerTeam, playerTeams } from "../../src/lib/player-teams";
import type { TeamTemplate } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge, ImportedMember } from "../../src/types";

const scouts: Record<string, string> = { variety: "Variety Scout", other: "Variety Scout", mf: "Master Fair Scout", arc: "Arc Suit Fair Scout", exf: "EX Fair Scout", lodge: "Trainer Lodge Exchange" };
const catalog = new Map(Object.entries(scouts).map(([pairId, acquisition]) => [pairId, { pairId, label: pairId, acquisition } as CatalogPair]));
const challenge = {
  id: "ch", name: "No. 6",
  leaders: [{ slotNumber: 1, leaderName: "Brock", weaknessType: "Grass" }, { slotNumber: 2, leaderName: "Misty", weaknessType: "Ice" }],
} as unknown as GymChallenge;
const member = (levels: Record<string, number>) => ({
  id: "m", displayName: "M", pairs: Object.entries(levels).map(([pairId, level]) => ({ pairId, syncLevel: Math.min(5, level), isEx: false, rawValue: `${level - 1}|0|0|000|0|0` })),
}) as unknown as ImportedMember;
const team = (slots: (string | string[])[], patch: Partial<TeamTemplate> = {}): TeamTemplate => ({
  id: slots.join(), name: slots.join("+"), types: ["Grass"], challengeId: null, leaderSlot: null, purpose: "attack", estimates: {}, notes: "",
  slots: slots.map((s) => { const [pairId, ...alternates] = [s].flat(); return { pairId: pairId!, alternates }; }), ...patch,
});
const tierOf = (id: string, level: number) => playerTeam(team([id]), member({ [id]: level }), catalog).tier;

test("a pair's tier depends on what its scout type needs, not on EX", () => {
  assert.deepEqual([1, 2, 3, 5].map((l) => tierOf("variety", l)), ["low", "low", "max", "max"]);
  assert.deepEqual([1, 3].map((l) => tierOf("lodge", l)), ["low", "max"]);
  for (const fair of ["mf", "arc"]) assert.deepEqual([1, 2, 3, 4, 5].map((l) => tierOf(fair, l)), ["low", "partial", "ready", "ready", "max"]);
  assert.deepEqual([4, 5, 9, 10].map((l) => tierOf("exf", l)), ["low", "partial", "partial", "max"]);
});

test("a team is as built as its least built pair, and has no tier while a pair is missing", () => {
  const roster = member({ variety: 3, mf: 3, exf: 5 });
  assert.equal(playerTeam(team(["variety", "mf"]), roster, catalog).tier, "ready");
  assert.equal(playerTeam(team(["variety", "mf", "exf"]), roster, catalog).tier, "partial");
  assert.deepEqual(playerTeam(team(["variety", "mf", "exf"]), roster, catalog).pairs.map((p) => p!.wantedLevel), [3, 3, 10]);
  const short = playerTeam(team(["variety", "arc"]), roster, catalog);
  assert.deepEqual([short.tier, short.missing, short.pairs.map((p) => p?.pairId ?? null)], [null, 1, ["variety", null]]);
});

test("the better built alternate counts, ties keep the team's order, and a pair fills one place only", () => {
  const ids = (slots: (string | string[])[], levels: Record<string, number>) => playerTeam(team(slots), member(levels), catalog).pairs.map((p) => p?.pairId ?? null);
  assert.deepEqual(ids([["variety", "other"]], { variety: 1, other: 3 }), ["other"]);
  assert.deepEqual(ids([["variety", "other"]], { variety: 3, other: 5 }), ["variety"]);
  assert.deepEqual(ids([["variety", "mf"], "variety"], { variety: 3, mf: 1 }), ["mf", "variety"]);
});

test("teams are listed best built first, by the challenge's types, then all types, then other types", () => {
  const roster = member({ variety: 3, other: 1, mf: 3, arc: 5 });
  const teams = playerTeams([
    team(["other"]), team(["mf"]), team(["variety"], { types: ["Grass", "Water"] }), team(["arc"], { types: [] }), team(["mf", "exf"]), team(["exf"]),
    team(["arc", "mf"], { types: [], challengeId: "ch", leaderSlot: 2 }), team(["arc", "variety"], { challengeId: "earlier", leaderSlot: 1 }),
  ], roster, catalog, challenge);
  assert.deepEqual(groupByType(teams, challenge).map((g) => [g.key, g.teams.map((t) => t.team.name)]), [
    ["Grass", ["variety", "mf", "other", "mf+exf"]], ["Ice", ["arc+mf"]], ["all", ["arc"]], ["Water", ["variety"]],
  ]);
  assert.deepEqual(groupByType([], challenge).map((g) => g.key), ["Grass", "Ice"]);
});
