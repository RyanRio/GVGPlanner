// The command line tool's help, `kit`, `rotations` and `rotation-show`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { AttackChain } from "../../src/lib/attack-chains-data";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import { COMMANDS, HELP, helpFor, similarCommands } from "./agent-help";
import { skip } from "./engine-test-kit";
import { findPair, kitText, pairFromBattleData } from "./pair-kit";
import { parseRotationFile } from "./rotation-save";
import { findRotation, rotationFile, savedRotations } from "./saved-rotations";
import { starterRotations } from "./starter-rotations";

test("the help lists exactly the commands the tool has", () => {
  const source = readFileSync("scripts/gvg-agent.ts", "utf8");
  const has = new Set([...[...source.matchAll(/^ {4}case "([a-z-]+)":/gm)].map((m) => m[1]!), "kit"]);
  assert.deepEqual([...COMMANDS].sort(), [...has].sort());
});

test("help for one command has its lines and the notes they need", () => {
  const set = helpFor("set")!;
  assert.match(set, /--attempt SPEC/);
  assert.match(set, /^ATTEMPT SPEC/m);
  assert.match(set, /^L = leader slot/m);
  assert.doesNotMatch(set, /--forward/);
  assert.match(helpFor("unprotect")!, /protect\|unprotect/);
  assert.equal(helpFor("members"), HELP.split("\n").find((l) => l.startsWith("  members")));
  assert.equal(helpFor("nope"), null);
});

test("a mistyped command names what may be meant", () => {
  assert.deepEqual(similarCommands("shwo"), ["show"]);
  assert.ok(similarCommands("rotation").includes("rotation-save"));
  assert.deepEqual(similarCommands("xyzzyplugh"), []);
});

test("a pair is found by id or by words of its name", () => {
  const index = [{ trackerPairId: "1|2", displayName: "Red  (1996) & Pikachu" }, { trackerPairId: "1|3", displayName: "Red & Charizard" }];
  assert.equal(findPair(index, "1|3"), index[1]);
  assert.equal(findPair(index, "pikachu red"), index[0]);
  assert.throws(() => findPair(index, "red"), /fits 2 pairs[\s\S]*1\|2/);
  assert.throws(() => findPair(index, "mew"), /No pair/);
});

test("a pair's kit names its moves, the one that replaces another, and grid cells", { skip }, async () => {
  const { pair, texts } = await pairFromBattleData("084|0025|2", path.join("public", "battle-data"));
  const text = kitText(pair, texts, { grid: true });
  assert.match(text, /The Original Thunder \(6179\): Electric special, power 500, 2 gauge, 1 MP/);
  assert.match(text, /Glorious Thunder[\s\S]*Replaces The Original Thunder\./);
  assert.equal(text.split("\nGRID")[1]!.split("\n").length - 1, pair.grid.length);
  assert.doesNotMatch(kitText(pair, texts), /\nGRID/);
});

const opener = starterRotations().find((s) => s.recipe?.shared?.chain === "Electric conga" && s.recipe.shared.run === "first")!;
const sim = (id: string, name: string, extra: Partial<SavedSimulation> = {}): SavedSimulation => ({ ...opener, id, name, leaderSlot: 1, circuit: 6, createdAt: "2027-01-01", recipe: { ...opener.recipe!, line: null, shared: undefined }, ...extra } as SavedSimulation);
const attempt = (id: string) => ({ id: `a-${id}`, memberId: "", purpose: "attack" as const, tickets: 1, day: null, team: [], notes: "", play: { rotation: `saved:${id}`, cheer: id === "two", part: true as const } });
const chain = { id: "c1", challengeId: "x", name: "A 1-1", slot: 1, circuit: 6, attempts: [attempt("one"), attempt("two")], guestName: null, createdBy: null, updatedAt: "2027-01-02" } as AttackChain;

test("rotations: the newest version once, and attacks of a longer one only there", () => {
  const all = savedRotations([sim("new", "Solo, better", { createdAt: "2027-01-03", recipe: { ...opener.recipe!, shared: undefined, line: "saved:old" } }), sim("old", "Solo"), sim("one", "First"), sim("two", "Second")], [chain]);
  assert.deepEqual(all.map((r) => [r.id, r.name, r.attacks.length]), [["old", "Solo, better", 1], ["c1", "A 1-1", 2]]);
  assert.deepEqual(all[1]!.attacks.map((a) => [a.name, a.cheer]), [["First", false], ["Second", true]]);
  assert.equal(findRotation(all, "c1").name, "A 1-1");
  assert.equal(findRotation(all, "solo").id, "old");
  assert.throws(() => findRotation(all, "nope"), /No rotation/);
});

test("rotation-show's file is one that rotation-save reads", () => {
  const [found] = savedRotations([sim("one", "First"), sim("two", "Second")], [chain]);
  const { file } = rotationFile(found!, 1), read = parseRotationFile(JSON.parse(JSON.stringify(file)));
  assert.deepEqual(read.attacks.map((a) => [a.name, a.cheer, a.team.map((b) => b.gridCellIds.length)]), [["First", false, opener.recipe!.builds.map((b) => b.gridCellIds.length)], ["Second", true, opener.recipe!.builds.map((b) => b.gridCellIds.length)]]);
  assert.equal(read.attacks[0]!.moves.length, opener.recipe!.steps.length);
  assert.throws(() => rotationFile({ ...found!, attacks: [{ ...found!.attacks[0]!, attack: null }] }, 1), /no saved moves/);
});
