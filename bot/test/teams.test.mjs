import assert from "node:assert/strict";
import test from "node:test";
import {
  changeSlot, createTeamFlow, findTeam, parseTeamCustomId, slotDiff, teamCard, teamChoices, teamCustomId, teamFielders, teamListCard, versionIso, versionOf,
} from "../src/teams.mjs";

const catalog = [
  { id: "001|0025", label: "Red & Pikachu" },
  { id: "010|0384", label: "Lear & Hoopa" },
  { id: "020|0445", label: "Cynthia & Garchomp" },
  { id: "030|0376", label: "Steven & Metagross" },
];
const team = (over = {}) => ({
  id: "7d0c1a52-6c1e-4f43-9a55-0c3e3c1e7a11", name: "Hoopa nuke", types: ["Dark"], purpose: "attack", leaderSlot: null, notes: "Sync 2nd",
  updatedAt: "2026-12-14T10:11:12.345678+00:00",
  slots: [{ pairId: "010|0384", alternates: [] }, { pairId: "020|0445", alternates: ["030|0376"] }],
  ...over,
});
const owns = (...ids) => ids.map((pairId) => ({ pairId, syncLevel: 5, isEx: false, rawValue: "4|0|5|0|0" }));
const rosters = [
  { id: "ann", name: "Ann", active: true, pairs: owns("010|0384", "030|0376") },
  { id: "bob", name: "Bob", active: true, pairs: owns("010|0384") },
  { id: "cat", name: "Cat", active: true, pairs: owns("001|0025") },
  { id: "dan", name: "Dan", active: false, pairs: owns("010|0384", "020|0445") },
];

test("team versions round-trip updated_at to the microsecond; custom ids stay under 100", () => {
  const v = versionOf("2026-12-14T10:11:12.345678+00:00");
  assert.equal(versionIso(v), "2026-12-14T10:11:12.345678Z");
  assert.equal(versionIso(versionOf("2026-12-14T10:11:12+00:00")), "2026-12-14T10:11:12.000000Z");
  const id = teamCustomId("slotm", team().id, 2, v);
  assert.ok(id.length <= 100);
  assert.deepEqual(parseTeamCustomId(id), { action: "slotm", parts: [team().id, "2", v] });
  assert.equal(parseTeamCustomId("gvgb1:x"), null);
});

test("fielders: alternates count, one missing pair is partial, inactive players are left out", () => {
  assert.deepEqual(teamFielders(team(), rosters), { full: ["Ann"], partial: ["Bob (no slot 2)"] });
});

test("slot edits: replace, keep alternates, add, remove; a slot's own pair isn't its alternate", () => {
  const t = team();
  assert.deepEqual(changeSlot(t, 1, { pairId: "030|0376" }), [{ pairId: "010|0384", alternates: [] }, { pairId: "030|0376", alternates: [] }]);
  assert.deepEqual(changeSlot(t, 0, { alternates: ["001|0025"] })[0], { pairId: "010|0384", alternates: ["001|0025"] });
  assert.equal(changeSlot(t, 2, { pairId: "001|0025" }).length, 3);
  assert.deepEqual(changeSlot(t, 0, { pairId: null }), [{ pairId: "020|0445", alternates: ["030|0376"] }]);
  assert.throws(() => changeSlot(team({ slots: [{ pairId: "010|0384", alternates: [] }] }), 0, { pairId: null }), /at least one slot/);
  assert.throws(() => changeSlot(t, 3, { pairId: "001|0025" }), /slots 1–3/);
  assert.deepEqual(slotDiff(t.slots, changeSlot(t, 1, { pairId: "030|0376" }), catalog), ["Slot 2: Cynthia & Garchomp (alternates: Steven & Metagross) → Steven & Metagross"]);
});

test("cards: members see the team and who can field it; officers get edit buttons; the list pages by 25", () => {
  const view = { catalog, fielders: teamFielders(team(), rosters), canEdit: false };
  const member = teamCard(team(), view);
  const text = member.embeds[0].toJSON().description;
  assert.match(text, /\*\*2\.\*\* Cynthia & Garchomp \(alternates: Steven & Metagross\)/);
  assert.match(text, /Can field \(1\): Ann/);
  assert.match(member.content, /Only officers can edit/);
  assert.ok(!JSON.stringify(member.components.map((r) => r.toJSON())).includes("gvgt1:slot:"));
  const officer = teamCard(team(), { ...view, canEdit: true });
  const ids = officer.components.flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
  assert.deepEqual(ids.filter((id) => id.startsWith("gvgt1:slot:")).length, 3); // two slots + Add slot

  const many = Array.from({ length: 30 }, (_, i) => team({ id: `t${i}`, name: `Team ${i}` }));
  const page2 = teamListCard(many, 1);
  assert.equal(page2.components[0].toJSON().components[0].options.length, 5);
  assert.match(page2.content, /page 2 of 2/);
  assert.equal(teamChoices(many, "team 2").length, 12); // Team 2, 12, 20–29
  assert.equal(findTeam(many, "Team 29").id, "t29");
  assert.throws(() => findTeam(many, "eam 1"), /matches 11 teams/);
});

function fakeBackend() {
  const saves = [];
  let current = team();
  return {
    saves,
    pairCatalog: async () => catalog,
    rosters: async () => rosters,
    teamLibrary: async () => [current],
    async saveTeam(actor, id, expected, changes) {
      saves.push({ id, expected, changes });
      current = { ...current, ...changes, updatedAt: "2026-12-14T11:00:00.000001+00:00" };
      return { id, name: current.name, notes: current.notes, slots: current.slots, updatedAt: current.updatedAt };
    },
  };
}
const context = (officer) => ({ actor: { memberId: "ann", officer }, members: [], links: [] });
function interaction(customId, { values, fields, userId = "111111111111111111", id = "999999999999999999" } = {}) {
  return {
    id, customId, values, user: { id: userId }, responses: [], deferred: false,
    fields: fields && { getTextInputValue: (k) => fields[k] ?? "" },
    async deferUpdate() { this.deferred = true; },
    async editReply(p) { this.responses.push(p); },
    async showModal(m) { this.responses.push({ modal: m.toJSON() }); },
  };
}

test("flow: a slash-command slot edit previews first; Save sends the version the officer saw", async () => {
  const backend = fakeBackend();
  const flow = createTeamFlow({ backend });
  const cmd = interaction(undefined);
  await flow.command(cmd, context(true), { team: "Hoopa nuke", slot: 2, pair: "Steven" }, {});
  assert.match(cmd.responses[0].content, /not saved yet\nSlot 2: Cynthia & Garchomp \(alternates: Steven & Metagross\) → Steven & Metagross/);
  assert.equal(backend.saves.length, 0);
  const save = interaction(`gvgt1:save:${cmd.id}`);
  await flow.component(save, { actor: {}, context: async () => context(true) });
  assert.deepEqual(backend.saves[0], { id: team().id, expected: "2026-12-14T10:11:12.345678Z", changes: { slots: [{ pairId: "010|0384", alternates: [] }, { pairId: "030|0376", alternates: [] }] } });
  assert.match(save.responses[0].content, /Saved/);
  // The preview is single-use.
  const again = interaction(`gvgt1:save:${cmd.id}`);
  await flow.component(again, { actor: {}, context: async () => context(true) });
  assert.match(again.responses[0].content, /expired/);
});

test("flow: members can browse but not edit; previews expire; a stale card can't open the editor", async () => {
  const backend = fakeBackend();
  await assert.rejects(createTeamFlow({ backend }).command(interaction(), context(false), { team: "Hoopa nuke", slot: 1, pair: "Red" }, {}), /Only gym officers/);
  let clock = 0;
  const flow = createTeamFlow({ backend, now: () => clock });
  const cmd = interaction();
  await flow.command(cmd, context(true), { team: "Hoopa nuke", slot: 1, alternates: "Red & Pikachu" }, {});
  clock = 16 * 60_000;
  const late = interaction(`gvgt1:save:${cmd.id}`);
  await flow.component(late, { actor: {}, context: async () => context(true) });
  assert.match(late.responses[0].content, /expired/);
  assert.equal(backend.saves.length, 0);
  await assert.rejects(flow.component(interaction(`gvgt1:slot:${team().id}:0:${versionOf("2026-12-13T00:00:00+00:00")}`), { actor: {}, context: async () => context(true) }), /changed since the card was shown/);
});

test("flow: the slot modal resolves typed names, saves, and blank alternates clear them", async () => {
  const backend = fakeBackend();
  const flow = createTeamFlow({ backend });
  const v = versionOf(team().updatedAt);
  const open = interaction(`gvgt1:slot:${team().id}:1:${v}`);
  await flow.component(open, { actor: {}, context: async () => context(true) });
  assert.equal(open.responses[0].modal.components[0].components[0].value, "Cynthia & Garchomp");
  const submit = interaction(`gvgt1:slotm:${team().id}:1:${v}`, { fields: { pair: "cynthia", alternates: "" } });
  await flow.component(submit, { actor: {}, context: async () => context(true) });
  assert.deepEqual(backend.saves[0].changes.slots[1], { pairId: "020|0445", alternates: [] });
  assert.match(submit.responses[0].content, /Saved\. Slot 2/);
});
