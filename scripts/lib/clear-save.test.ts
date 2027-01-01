// Saving full clears from a file (clear-save.ts), against BattlePlanner's engine.
//   npm.cmd run test:agent
import assert from "node:assert/strict";
import test from "node:test";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import { checkClear, clearSql, parseClears, readRows, type CheckedClear } from "./clear-save";
import { skip, testKit } from "./engine-test-kit";
import { plainSources } from "./rotation-save";
import { rotationGroups, savedRotations } from "./saved-rotations";
import { starterRotations } from "./starter-rotations";

const unit = (position: string, hp: number) => ({ position, hp, attack: 300, defense: 83, specialAttack: 300, specialDefense: 83, speed: 300, weakness: "Electric", focus: null, passives: [], adjustments: [], damageReduction: null });
const GYM = "11111111-1111-1111-1111-111111111111", id = (n: number) => `22222222-2222-2222-2222-22222222222${n}`;
const exportedWith = (hp: number) => ({ schema: "gvgplanner.challenge.v1", challenge: { id: GYM, name: "No. 6", draft: false }, leaders: [{ slot: 1, name: "A", weaknessType: "Electric" }],
  tickets: [{ tickets: 1, seconds: 90, syncBuff: 0 }], battles: [{ circuit: 6, slot: 1, rule: null, units: [unit("center", hp), unit("sides", hp / 2)] }] }) as unknown as ChallengeExport;
const opener = starterRotations().find((s) => s.recipe?.shared?.chain === "Electric conga" && s.recipe.shared.run === "first")!;
const row = (n: number, name: string, extra: object = {}) => ({ id: id(n), challenge_id: GYM, leader_slot: 1, circuit: 6, pair_ids: opener.pairIds, tickets: 1 as const, name, created_at: `2027-01-0${n}`,
  reference: { gvgplanner: JSON.parse(JSON.stringify({ ...opener.recipe!, line: null, shared: undefined, ...extra })) } });
const rows = { rotations: [row(1, "Opener"), row(2, "Opener, better", { line: `saved:${id(1)}` }), row(3, "Second")], clears: [] as Parameters<typeof readRows>[0]["clears"] };
const check = async (file: object, hp: number, saved = rows) => { const kit = await testKit(); return checkClear(kit, parseClears(file)[0]!, { ...plainSources(kit, exportedWith(hp)), ...readRows(saved) }); };
const file = (extra: object = {}) => ({ leader: "Electric", circuit: 6, attacks: ["Opener, better"], ...extra });

test("a file with mistakes is refused, with what to change", () => {
  const bad = (raw: unknown, why: RegExp) => assert.throws(() => parseClears(raw), why);
  bad([], /empty/);
  bad(file({ attack: 1 }), /"attack" isn't known/);
  bad(file({ circuit: "6" }), /whole number/);
  bad([file(), file({ attacks: [] })], /clear 2: attacks/);
  bad(file({ name: "x".repeat(81) }), /longer than 80/);
  assert.equal(parseClears([file(), file()]).length, 2);
});

test("a clear points to the newest version of what is saved and gets a name", { skip }, async () => {
  const one = await check(file({ attacks: ["Opener, better"] }), 1000);
  assert.deepEqual(one.problems, []);
  assert.equal(one.name, "Electric, C6, 5/5, 1");
  assert.deepEqual(one.attempts.map((a) => [a.play, a.team, a.tickets]), [[{ rotation: `saved:${id(1)}`, version: id(2), cheer: false }, [...opener.pairIds], 1]]);
  assert.equal((await check(file({ attacks: [id(1)], name: "Mine" }), 1000)).name, "Mine");
  await assert.rejects(check(file({ attacks: ["Nope"] }), 1000), /No saved rotation "Nope"/);
});

test("a rotation made for 3/5 is played at 3/5, not at full investment", { skip }, async () => {
  const low = (at?: number) => ({ ...rows, rotations: [row(4, "Low", { builds: opener.recipe!.builds.map((b) => ({ ...b, moveLevel: 3, ...(at ? { at } : {}) })) })] }), one = file({ attacks: ["Low"] });
  const left = async (saved: typeof rows) => { const c = await check(one, 1e9, saved); assert.equal(c.name, "Electric, C6, 3/5, 1"); return c.line; };
  assert.equal(await left(low()), await left(low(3)));
  // Enemies that only 5/5 brings down.
  const falls = async (hp: number, at?: number) => !(await check(one, hp, low(at))).problems.length;
  let hp = 1e6;
  while (await falls(hp, 5)) hp *= 1.1;
  assert.equal(await falls(hp / 1.1, 5), true);
  assert.equal(await falls(hp / 1.1), false);
});

test("one that doesn't clear, has an attack too many or is saved already can't be saved", { skip }, async () => {
  const two = file({ attacks: ["Opener, better", "Second"] });
  assert.match((await check(two, 1e12)).problems.join(), /still stands/);
  assert.match((await check(two, 1000)).problems.join(), /Attack 2 isn't needed/);
  const { attempts } = await check(file(), 1000), clears = [{ id: "c", challenge_id: GYM, leader_slot: 1, circuit: 6, name: "Before", attempts }];
  assert.match((await check(file(), 1000, { ...rows, clears })).problems.join(), /saved already as "Before"/);
  const asPart = [{ ...clears[0]!, circuit: 5, attempts: attempts.map((a) => ({ ...a, play: { ...a.play, part: true as const } })) }];
  assert.equal((await check(file(), 1000, { ...rows, clears: asPart })).attempts[0]!.play!.part, true);
});

test("the SQL saves all of them or nothing, and keeps quotes", () => {
  const clear = { name: "Rock's, C6", slot: 1, circuit: 6, attempts: [{ id: "a", play: { rotation: "saved:x", version: id(1) }, notes: "it's" }] } as unknown as CheckedClear;
  const sql = clearSql([clear], { challengeId: GYM, by: id(9) }, () => id(8));
  assert.match(sql, /'Rock''s, C6'/);
  assert.match(sql, /it''s/);
  assert.match(sql, /= 1\n/);
  assert.throws(() => clearSql([clear], { challengeId: "x", by: id(9) }), /isn't an id/);
});

test("the list has the full clears of a leader first, by circuit, then the teams", () => {
  const sim = (n: number, name: string, extra: Partial<SavedSimulation> = {}) => ({ ...opener, id: id(n), name, challengeId: GYM, leaderSlot: 1, recipe: { ...opener.recipe!, line: null, shared: undefined }, ...extra }) as SavedSimulation;
  const clear = (key: string, circuit: number) => ({ id: key, challengeId: GYM, name: key, slot: 1, circuit, guestName: null, createdBy: null, updatedAt: "2027", attempts: [{ id: "a", memberId: "", purpose: "attack" as const, tickets: 1, day: null, team: [], notes: "", play: { rotation: `saved:${id(1)}` } }] });
  const groups = rotationGroups(savedRotations([sim(1, "One"), sim(2, "Two"), sim(3, "Other team", { pairIds: ["1|1", "1|2", "1|3"] })], [clear("late", 9), clear("early", 7)]));
  assert.deepEqual(groups.map((g) => [g.team?.length ?? null, g.rotations.map((r) => r.name).sort()]), [[null, ["early", "late"]], [3, ["One", "Two"]], [3, ["Other team"]]]);
  assert.deepEqual(groups[0]!.rotations.map((r) => r.name), ["early", "late"]);
});
