// A rotation as text: lines per enemy attack, an empty line before a sync move, and the Moves Up Next each hit uses.
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { rotationText, shortMove, shortNames } from "../../src/lib/rotation-text";
import { skip, testKit } from "./engine-test-kit";
import { starterRotations } from "./starter-rotations";

const NAMES: Record<string, string> = { "084|0025|2": "Red (1996)", "067|0642": "Hilbert", "065|0145": "Blue (Champion)", "165|0101": "Ball Guy (Sygna Suit)", "234|1019|2": "Kieran (Arc Suit)" };
const context = (hp: number) => {
  const unit = (position: string) => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300, weakness: "Grass", focus: null, passives: [], adjustments: [], damageReduction: null });
  return { battles: [{ circuit: 9, slot: 1, rule: null, units: [unit("center"), unit("sides")] }], slot: 1, circuit: 9, leaderType: "Grass", cheer: false, ticketTable: [{ tickets: 1, seconds: 90, syncBuff: 0 }],
    catalog: { byId: new Map() }, access: { builds: [], memberIds: new Map(), mySlug: null, gearSets: [], teamGear: [], gearError: "" } } as unknown as MaxContext;
};
const play = async (chain: string, { hp = 1e8, rows }: { hp?: number; rows?: number[] } = {}) => {
  const [run] = rotationsForLeader({ id: "c", leaders: [{ slotNumber: 1, leaderName: "A", weaknessType: "Grass" }] } as never, 1, [], starterRotations()).find((e) => e.name === chain)!.runs;
  const saved = { ...run!.saved, recipe: { ...run!.saved.recipe!, ...(rows ? { rows } : {}) } };
  return playAtMax({ ...run!, saved }, context(hp), await testKit());
};
const text = (run: Parameters<typeof rotationText>[0]) => rotationText(run, (id) => NAMES[id] ?? id);

const OPENER = `Blue Discharge, Red TM (I Better)

Blue sync, Hilbert Wildbolt (1 SMUN), Red Original (2 SMUN), Blue TM (Glory)

Red sync, Hilbert TM (Path on Red), Blue TM (Glory), Red Glorious (9 SMUN)`;

test("names lose what tells versions apart, unless the team has two", () => {
  assert.deepEqual(shortNames(["Red (Sygna Suit (Thunderbolt))", "Hilbert", "Red  (1996)"]), ["Red (Sygna Suit (Thunderbolt))", "Hilbert", "Red (1996)"]);
  assert.deepEqual(shortNames(["Kieran (Arc Suit)", "Hilbert"]), ["Kieran", "Hilbert"]);
});

test("moves by their first word, with more where the pair has another like it", () => {
  assert.equal(shortMove("The Original Thunder", ["The Original Thunder", "Glorious Thunder"]), "Original");
  assert.equal(shortMove("A Path to Victory!", []), "Path");
  assert.equal(shortMove("Let's Go!", []), "Let's");
  assert.equal(shortMove("Ready!", []), "Ready");
  assert.equal(shortMove("X Sp. Atk", []), "X Sp. Atk");
  assert.equal(shortMove("... ... ...!", []), "... ... ...!");
  assert.equal(shortMove("Almighty Syrup Bomb", ["Almighty Energy Ball", "Almighty Syrup Bomb"]), "Almighty Syrup");
  assert.equal(shortMove("Discharge", ["Discharge Burst", "Discharge"]), "Discharge");
});

test("the electric opener as players write it", { skip }, async () => {
  assert.equal(text(await play("Electric conga")), OPENER);
});

test("the text is whole where the enemies fall early", { skip }, async () => {
  const run = await play("Electric conga", { hp: 1000 });
  assert.ok(run.steps.some((s) => s.over));
  assert.equal(text(run), OPENER);
});

test("a sync in the middle of a row set by hand gets its empty line too", { skip }, async () => {
  const lines = text(await play("Electric conga", { rows: [2, 7] })).split("\n");
  assert.deepEqual(lines.map((l) => l.split(" ").slice(0, 2).join(" ")), ["Blue Discharge,", "", "Blue sync,", "", "Red sync", "Hilbert TM"]);
});

test("a third line in a sync's stretch follows a single break", { skip }, async () => {
  const grass = text(await play("Grass conga")), lines = grass.split("\n");
  assert.match(grass, /Kieran Almighty Syrup, .*Kieran Almighty Energy/s);
  assert.match(grass, /Ball Guy TM on self/, "a pair with one trainer move");
  assert.ok(lines.some((l, i) => i > 0 && l && lines[i - 1]));
  assert.ok(lines.every((l, i) => !/ sync/.test(l) || (/^\w+( \w+)? sync/.test(l) && (i === 0 || !lines[i - 1]))));
});
