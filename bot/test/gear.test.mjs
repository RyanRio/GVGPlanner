import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  applySlotOptions, buildGearLines, createGearFlow, effectChoices, gearCard, gearCustomId, gearListCard, parseGearCustomId, resolveEffects,
  resolveThemes, statsFromModal, teamChoiceCard, teamGearLines, teamPickCard, themeChoices,
} from "../src/gear.mjs";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { gearChoiceFor, newGearSet, parseGearStats } from "../../shared/gear-sets.mjs";
import { newBuild } from "../../shared/member-builds.mjs";

// BattlePlanner's gear code and catalog: the checkout the planner uses (BATTLEPLANNER_ROOT, vendor/, or ../BattlePlanner).
const repo = fileURLToPath(new URL("../../", import.meta.url));
const bp = findBattlePlannerRoot(repo);
const hasGear = bp && existsSync(join(bp, "src", "engine", "gear.ts")) && existsSync(join(bp, "data", "gear", "gear-catalog.json"));
const skip = hasGear ? false : "this BattlePlanner checkout has no gear model (set BATTLEPLANNER_ROOT=../BattlePlanner)";
let tools = null;
if (hasGear) {
  const [domain, engine] = await Promise.all([import(pathToFileURL(join(bp, "src", "domain", "gear.ts")).href), import(pathToFileURL(join(bp, "src", "engine", "gear.ts")).href)]);
  const catalog = domain.loadGearCatalog(JSON.parse(readFileSync(join(bp, "data", "gear", "gear-catalog.json"), "utf8")));
  const pairs = { "010|0384": { typeId: 2, teamSkills: [{ themeId: 20010002 }, { themeId: 20020001 }] }, "020|0445": { typeId: 15, teamSkills: [{ themeId: 20010015 }] } };
  tools = { ...engine, catalog, pairRef: (id) => pairs[id] ?? null };
}

const UUID = "0b3c8e1a-1111-4222-8333-944445555666";
const TEAM = "1b3c8e1a-1111-4222-8333-944445555666";
const fire = (over = {}) => ({
  ...newGearSet("ann", "Fire"), id: UUID, isDefault: true,
  slots: { Bandana: { kind: "type", typeId: null }, Bracelet: { kind: "skill", featherId: null, themeIds: [20010002], stats: [{ stat: "attack", value: 80 }], effectIds: [30010103] }, Pin: null },
  ...over,
});
const team = { id: TEAM, name: "Fire nuke", types: ["Fire"], purpose: "attack", slots: [{ pairId: "010|0384", alternates: [] }, { pairId: "020|0445", alternates: [] }] };
const context = (actor = { memberId: "ann", officer: false }) => ({ actor, members: [{ id: "ann", name: "Ann", active: true }, { id: "bob", name: "Bob", active: true }] });

test("custom ids round-trip and fit Discord's 100 characters", () => {
  assert.deepEqual(parseGearCustomId(gearCustomId("tch", UUID, TEAM)), { action: "tch", parts: [UUID, TEAM] });
  assert.ok(gearCustomId("tch", UUID, TEAM).length <= 100);
  assert.equal(parseGearCustomId("gvgb1:x"), null);
});

test("stats text and the stats modal", () => {
  assert.deepEqual(parseGearStats("Atk 80, sp.atk 20; HP 10"), [{ stat: "attack", value: 80 }, { stat: "specialAttack", value: 20 }, { stat: "hp", value: 10 }]);
  assert.throws(() => parseGearStats("Luck 5"), /write a stat and its value/);
  const slots = statsFromModal(fire(), { Bandana: "", Bracelet: "Atk 75, Def 10", Pin: "" });
  assert.deepEqual(slots.Bracelet.stats, [{ stat: "attack", value: 75 }, { stat: "defense", value: 10 }]);
  assert.throws(() => statsFromModal(fire(), { Bandana: "Sp. Atk 60" }), /isn't skill gear/);
});

test("gear choice per team: the team's own choice, else the default set, else manual numbers", () => {
  const a = fire();
  const b = fire({ id: "b", name: "Other", isDefault: false });
  assert.equal(gearChoiceFor({ sets: [a, b], choices: [], memberSlug: "ann", teamId: TEAM }).set.id, UUID);
  assert.equal(gearChoiceFor({ sets: [a, b], choices: [{ memberSlug: "ann", teamId: TEAM, gearSetId: "b" }], memberSlug: "ann", teamId: TEAM }).set.id, "b");
  assert.deepEqual(gearChoiceFor({ sets: [a, b], choices: [{ memberSlug: "ann", teamId: TEAM, gearSetId: null }], memberSlug: "ann", teamId: TEAM }), { kind: "manual", via: "team" });
  assert.deepEqual(gearChoiceFor({ sets: [b], choices: [], memberSlug: "ann", teamId: TEAM }), { kind: "manual", via: "none" });
});

test("slash options edit one slot: type gear, skill gear by names, clearing", { skip }, () => {
  const set = fire();
  assert.deepEqual(applySlotOptions(set, { slot: "Pin", type: "Water" }, tools.catalog).slots.Pin, { kind: "type", typeId: 3 });
  assert.deepEqual(applySlotOptions(set, { slot: "Pin", kind: "type" }, tools.catalog).slots.Pin, { kind: "type", typeId: null });
  const skill = applySlotOptions(set, { slot: "Pin", themes: "Fire, Kanto", stats: "HP 70, Atk 20", effects: "30010103" }, tools.catalog).slots.Pin;
  assert.deepEqual(skill.themeIds, [20010002, 20020001]);
  assert.deepEqual(skill.effectIds, [30010103]);
  // The same effect can roll twice on a piece.
  assert.deepEqual(applySlotOptions(set, { slot: "Bracelet", effects: "30010103, 30010103" }, tools.catalog).slots.Bracelet.effectIds, [30010103, 30010103]);
  assert.ok(effectChoices(tools.catalog, "30010103, physical moves").some((c) => c.value === "30010103, 30010103"));
  assert.deepEqual(applySlotOptions(set, { slot: "Bracelet", effects: "-" }, tools.catalog).slots.Bracelet.effectIds, []);
  assert.equal(applySlotOptions(set, { slot: "Bracelet", kind: "empty" }, tools.catalog).slots.Bracelet, null);
  assert.throws(() => applySlotOptions(set, { themes: "Fire" }, tools.catalog), /slot:/);
  assert.throws(() => applySlotOptions(set, { slot: "Pin", kind: "type", themes: "Fire" }, tools.catalog), /skill gear/);
  assert.throws(() => resolveThemes(tools.catalog, "Atlantis"), /No skill gear theme/);
  assert.deepEqual(resolveEffects(tools.catalog, "Physical Moves ↑ 3%"), [30010103]);
});

test("autocomplete keeps earlier entries and stays within 25 choices / 100 characters", { skip }, () => {
  const themes = themeChoices(tools.catalog, "Fire, kan");
  assert.ok(themes.some((c) => c.value === "Fire, Kanto"));
  const effects = effectChoices(tools.catalog, "30010103, burn");
  assert.ok(effects.length > 0 && effects.length <= 25);
  assert.ok(effects.every((c) => c.value.startsWith("30010103, ") && c.value.length <= 100 && c.name.length <= 100));
  assert.ok(effectChoices(tools.catalog, "").length === 25);
});

test("build and team cards show the gear set's computed totals per pair and the manual numbers", { skip }, () => {
  const set = fire();
  const lines = buildGearLines({ tools, sets: [set], choices: [], pairId: "010|0384", build: { ...newBuild("010|0384", "ann"), gear: { attack: 40, specialAttack: 0, moveDamagePercent: 0, syncDamagePercent: 0 } } });
  assert.match(lines[0], /Gear set \(default\) "Fire": Atk \+80 · Sp\. Atk \+0 · moves \+3% physical/);
  assert.match(lines.at(-1), /Manual gear numbers .*Atk \+40/);
  const team2 = teamGearLines({ tools, sets: [set], choices: [], memberSlug: "ann", memberName: "Ann", team, catalog: [{ id: "010|0384", label: "Lear & Hoopa" }, { id: "020|0445", label: "Cynthia & Garchomp" }] });
  assert.match(team2[0], /gear set "Fire" \(default set\)/);
  // Lear (Fire): Fire Bandana of the team's type = full 60; Garchomp (Dragon): half, and no Fire theme for the Bracelet.
  assert.match(team2[1], /Lear & Hoopa: Atk \+80 · Sp\. Atk \+60/);
  assert.match(team2[2], /Cynthia & Garchomp: Atk \+0 · Sp\. Atk \+30$/);
});

test("team card without own gear shows the gym's default for the team", { skip }, () => {
  const lines = (over) => teamGearLines({ tools, sets: [], choices: [], memberSlug: "ann", memberName: "Ann", team: { ...team, ...over }, catalog: [] });
  assert.match(lines({})[0], /Fire: moves ↑ 30% \(Sun\)" \(the gym's default/);
  assert.match(lines({})[1], /Atk \+100 · Sp\. Atk \+100 · moves/);
  assert.match(lines({ defaultGear: "sync" })[1], /syncs/);
});

test("cards: per-slot type selects stay within 25 options; team pick and choice", { skip }, () => {
  const view = { set: fire(), sets: [fire()], choices: [{ memberSlug: "ann", teamId: TEAM, gearSetId: UUID }], teams: [team], memberSlug: "ann", memberName: "Ann",
    isMe: true, canEdit: true, catalog: tools.catalog, problems: [] };
  const card = gearCard(view);
  const rows = card.components.map((r) => r.toJSON());
  assert.equal(rows.length, 5);
  assert.ok(rows.slice(0, 3).every((r) => r.components[0].options.length <= 25));
  assert.match(card.embeds[0].toJSON().description, /Bracelet: skill — Fire · Atk 80 · Physical Moves ↑ 3%[\s\S]*Chosen for: Fire nuke/);
  assert.equal(teamPickCard(view).components[0].toJSON().components[0].options[0].value, TEAM);
  assert.deepEqual(teamChoiceCard(view, team).components[0].toJSON().components[0].options.map((o) => o.value), ["set", "default", "manual"]);
  assert.match(gearListCard({ ...view, sets: [] }).content, /no gear sets yet/);
});

/** Fake backend + interaction for the command flow. */
function fakes({ sets = [], choices = [] } = {}) {
  const calls = [];
  const backend = {
    gearFor: async (slug) => ({ sets: sets.filter((s) => s.memberSlug === slug), choices: choices.filter((c) => c.memberSlug === slug) }),
    gearSet: async (id) => sets.find((s) => s.id === id) ?? null,
    teamLibrary: async () => [team],
    saveGearSet: async (actor, set) => {
      calls.push(["save", set]);
      const i = sets.findIndex((s) => s.id === set.id);
      if (i >= 0) sets[i] = set; else sets.push(set);
      return set;
    },
    setDefaultGearSet: async (actor, id, d) => { calls.push(["default", id, d]); const s = sets.find((x) => x.id === id); s.isDefault = d; return s; },
    setTeamGear: async (...args) => { calls.push(["team", ...args.slice(1)]); return {}; },
    deleteGearSet: async () => true,
  };
  const interaction = { responses: [], editReply: async (r) => { interaction.responses.push(r); } };
  return { backend, interaction, calls, battle: { gear: async () => { if (!tools) throw new Error("no gear"); return tools; } } };
}

test("/gvg gear: list, create with a skill piece, use for a team; members can't edit others", { skip }, async () => {
  const f = fakes();
  const flow = createGearFlow({ backend: f.backend, battle: f.battle });
  await flow.command(f.interaction, context(), {}, {});
  assert.match(f.interaction.responses[0].content, /no gear sets yet/);
  await flow.command(f.interaction, context(), { new: "Fire", slot: "Bracelet", themes: "Fire", stats: "Atk 80", effects: "30010103", team: TEAM }, {});
  const saved = f.calls.find((c) => c[0] === "save")[1];
  assert.equal(saved.isDefault, true);
  assert.deepEqual(saved.slots.Bracelet.themeIds, [20010002]);
  assert.deepEqual(f.calls.find((c) => c[0] === "team").slice(1), ["ann", TEAM, "set", saved.id]);
  assert.match(f.interaction.responses.at(-1).content, /Created \*\*Fire\*\*.*Used for \*\*Fire nuke\*\*/);
  await assert.rejects(flow.command(f.interaction, context(), { set: "Fire", slot: "Bracelet", stats: "Atk 85" }, {}), /multiple of 5 from 40 to 80/);
  await assert.rejects(flow.command(f.interaction, context(), { member: "bob", set: "x", slot: "Pin", kind: "empty" }, {}), /Only gym officers/);
});
