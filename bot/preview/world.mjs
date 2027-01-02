// A made-up gym for `npm run preview` and its test: the real handler, commands and pictures, with no Discord, database or member data.
import { readFileSync } from "node:fs";
import { newBuild } from "../../shared/member-builds.mjs";
import { gridEnergyLimit, validateGrid } from "../../shared/sync-grid.mjs";
import { createBattleData } from "../src/battle-data.mjs";
import { withoutForm } from "../src/pairs.mjs";
import { createHandler } from "../src/handler.mjs";

const file = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const DAY = 86_400_000;
export const GUILD = "100000000000000001", CHANNEL = "200000000000000001";
/** Who can be played as; `stranger` isn't linked and `guest` isn't in the gym. */
export const PEOPLE = {
  ann: { user: "300000000000000001", name: "Ann" }, officer: { user: "300000000000000002", name: "Bo", slug: "bo", officer: true },
  guest: { user: "300000000000000008", name: "Gus", guest: true }, stranger: { user: "300000000000000009", name: "Newcomer" },
};
const MEMBERS = ["Ann", "Bo", "Cleo", "Dev", "Eli", "Fay the Unreasonably Long Name", "Gil", "Hana"].map((name, i) => ({ id: name.split(" ")[0].toLowerCase(), name, active: true, userId: `30000000000000000${i + 1}` }));
const LEADERS = [["Falkner", "Electric"], ["Bugsy", "Fire"], ["Whitney", "Fighting"], ["Morty", "Ghost"], ["Chuck", "Psychic"], ["Jasmine", "Ground"], ["Pryce", "Rock"], ["Clair", "Fairy"]];
const HP = [500_500, 3_465_000, 5_544_000, 7_983_360, 10_866_240, 14_192_640, 17_962_560, 22_176_000], POINTS = [10_000, 35_000, 80_000, 100_000, 125_000, 150_000, 175_000, 200_000];
const TEAMS = [["Electric conga", "Electric", ["084|0025|2", "067|0642", "065|0145"]], ["Rika nuke", "Ghost", ["201|0984", "084|0025|2", "234|1019|2"]], ["Off-type setup", "", ["165|0101", "224|1024", "067|0642"]]];

let pairs = null;
/** Pairs from the site's seed: [{ id, label, image, type }]. */
const seedPairs = () => (pairs ??= readPairs());
function readPairs() {
  const rows = file("supabase/seeds/sync_pairs_catalog.sql").split(/\n {2}\(\n/).slice(1);
  return rows.map((row) => row.split("\n").map((l) => l.trim().replace(/,$/, ""))).map((l) => ({ id: l[0], label: l[1], type: l[12], image: l[17] }))
    .map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v ?? "").replace(/^'|'$/g, "").replaceAll("''", "'")])))
    .map((p) => ({ ...p, full: p.label, label: withoutForm(p.label) }));
}
/** The gym's own starter rotations, from their migration. */
const seedRotations = () => JSON.parse(file("supabase/migrations/20261224070000_shared_rotations.sql").split("$rotations$")[1])
  .map((r, i) => ({ id: `50000000-0000-4000-8000-00000000000${i}`, leaderSlot: null, name: r.name, pairIds: r.pairIds, tickets: r.tickets, createdAt: "2026-12-23T00:00:00Z", recipe: r.recipe }));

/** Cells next to the free ones, as many as the energy pays for. */
function anyGrid(pair, moveLevel = 5) {
  let cells = [];
  for (const cell of [...pair.grid].sort((a, b) => Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(a.z)) - Math.max(Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)) || a.cellId - b.cellId)) {
    const next = [...cells, cell.cellId], check = validateGrid(pair, next, moveLevel);
    if (check.valid && check.energy <= gridEnergyLimit(moveLevel)) cells = next;
  }
  return cells;
}

/** `as`: a key of PEOPLE. `stage`: "event" (day 2, C2 open) or "before" (nothing is played yet). */
export function createWorld({ as = "ann", stage = "event", now = Date.now(), battle = createBattleData({}) } = {}) {
  const who = PEOPLE[as], catalog = seedPairs(), rotations = seedRotations(), reports = [];
  const member = who.guest || as === "stranger" ? null : who.slug ?? as;
  const known = Object.fromEntries(TEAMS.flatMap(([, , ids]) => ids).map((id) => [id, catalog.find((p) => p.id === id)?.label ?? id]));
  const started = stage === "event" ? now - 1.3 * DAY : now + 5 * DAY;
  const report = (id, slot, circuit, memberId, over = {}) => reports.push({ id: `60000000-0000-4000-8000-${String(id).padStart(12, "0")}`, revision: 1, attempt_id: `t-${circuit}-${slot}-0`, member_slug: memberId, leader_slot: slot, circuit, purpose: "attack", tickets: 1, event_day: 1,
    team: TEAMS[0][2], status: "completed", cleared: true, hp: { center: 0, left: 0, right: 0 }, notes: "Quick report", rotation_text: null, updated_at: new Date(started + id * 60_000).toISOString(), ...over });
  const cells = [1, 2, 3, 4, 5, 6].flatMap((circuit) => LEADERS.map((_, s) => {
    const mate = MEMBERS[(s + circuit) % MEMBERS.length].id, team = TEAMS[(s + circuit) % 3], slot = s + 1;
    const attempt = (n, over) => ({ id: `t-${circuit}-${slot}-${n}`, memberId: mate, purpose: "attack", tickets: Math.min(3, Math.ceil(circuit / 2)), day: null, team: team[2], notes: "", ...over });
    if (circuit === 1) return { leader_slot: slot, circuit, notes: "", attempts: [attempt(0)] };
    if (circuit === 2 && slot <= 2) return { leader_slot: slot, circuit, notes: slot === 1 ? "Sides first, the center heals" : "", attempts: [
      attempt(0, { memberId: slot === 1 ? "bo" : "ann", purpose: "setup", tickets: 1, team: slot === 1 ? TEAMS[2][2] : [], play: { ends: { defenseRank: -6, specialDefenseRank: -6, rebuffRanks: 3, conditions: ["Paralyzed"] } } }),
      attempt(1, { memberId: slot === 1 ? "ann" : "cleo", tickets: 3, team: TEAMS[0][2], notes: "Electric conga", play: { rotation: "shared:Electric conga:first" } })] };
    return { leader_slot: slot, circuit, notes: "", attempts: circuit > 3 ? [attempt(0, { purpose: "setup", tickets: 1, team: TEAMS[2][2] }), attempt(1, { memberId: MEMBERS[(s + circuit + 3) % MEMBERS.length].id })] : [attempt(0)] };
  }));
  const line = rotations[0]?.recipe?.line;
  for (const c of cells) for (const a of c.attempts) if (a.play?.rotation) a.play.rotation = line ?? `saved:${rotations[0].id}`;
  if (stage === "event") {
    LEADERS.forEach((_, s) => report(s + 1, s + 1, 1, MEMBERS[(s + 1) % MEMBERS.length].id));
    report(20, 1, 2, "bo", { purpose: "setup", cleared: false, hp: { center: 3_118_500, left: 1_732_500, right: 866_250 }, notes: "Def is only −4, he moved twice", team: TEAMS[2][2] });
    report(21, 3, 2, "ann", { tickets: 2, cleared: false, hp: { center: 700_000, left: 0, right: 0 }, attempt_id: "extra", event_day: 2, notes: "Missed one crit" });
  }
  const context = {
    actor: { memberId: who.guest ? "guest-gus" : member, officer: Boolean(who.officer), planPrivate: !member },
    challenge: { id: "70000000-0000-4000-8000-000000000001", name: "Pasio Gym Battle No. 6", circuitCount: 17, modifiers: [], notes: "", teamNames: TEAMS.map((t) => t[0]), pairLabels: known,
      leaders: LEADERS.map(([name, weakness], i) => ({ slot: i + 1, name, weakness })), roundStats: HP.map((hp, i) => ({ roundNumber: i + 1, points: POINTS[i], middleHp: hp, sideHp: hp / 2 })) },
    members: MEMBERS.map(({ id, name, active }) => ({ id, name, active })), links: MEMBERS.filter((m) => m.id !== "hana").map((m) => ({ userId: m.userId, memberId: m.id })),
    guests: [{ id: "guest-gus", name: "Gus", userId: PEOPLE.guest.user }],
    availability: MEMBERS.slice(0, 6).map((m, i) => ({ memberId: m.id, timezone: ["America/New_York", "America/Los_Angeles", "Europe/London", "Asia/Kolkata", "Australia/Sydney", "America/Chicago"][i], note: i ? "" : "happy to stay up late" })),
    scheduleEntries: [["ann", "free", "18:00", "23:30"], ["bo", "busy", "09:00", "17:00"], ["cleo", "free", "07:00", "22:00"]].map(([memberId, kind, from, to], i) => ({ id: `e${i}`, memberId, kind, startTime: from, endTime: to, days: null })),
    workspace: { plan: { start_at: new Date(started).toISOString(), circuit_count: 17 }, cells, reports },
  };
  if (!member) context.workspace = { ...context.workspace, cells: [], reports: [] };
  const rosters = MEMBERS.map((m, i) => ({ id: m.id, name: m.name, active: true, pairs: Object.keys(known).filter((_, k) => (k + i) % 7).map((pairId, k) => ({ pairId, syncLevel: 1 + ((k + i) % 5), isEx: Boolean((k + i) % 3), rawValue: `${(k + i) % 5}|0|5|0|${k % 2}|0` })) }));
  const builds = [];
  const ready = Promise.all(Object.keys(known).map(async (pairId, i) => {
    const kit = await battle.grid(pairId).catch(() => null);
    if (kit) builds.push({ ...newBuild(pairId, i === 1 ? "ann" : null, i === 1 ? "Crit build" : "Default build"), id: `80000000-0000-4000-8000-00000000000${i}`, gridCellIds: anyGrid(kit.pair, i === 1 ? 3 : 5), isDefault: true, updatedAt: "2026-12-20T00:00:00Z" });
  }));
  const teams = TEAMS.map(([name, type, ids], i) => ({ id: `90000000-0000-4000-8000-00000000000${i}`, name, guestName: null, types: type ? [type] : [], purpose: i === 2 ? "setup" : "attack", leaderSlot: null, notes: i ? "" : "Sync with Red first, then Hilbert. Save Blue's trainer move for the last turn.",
    defaultGear: "moves", updatedAt: "2026-12-14T10:11:12.345678+00:00", slots: ids.map((pairId, k) => ({ pairId, alternates: k === 2 && !i ? ["224|1024"] : [] })) }));
  const none = async () => null;
  const backend = {
    context: async () => structuredClone(context), receipt: none, evidence: none, cheerPairs: async () => [], pairCatalog: async () => catalog, rosters: async () => rosters,
    teams: async () => teams, teamLibrary: async () => teams, rotations: async () => rotations, rotationFolders: async () => [], attackChains: async () => [], privateRotations: async () => ({ rotations: [], chains: [] }),
    rotationTitles: async () => rotations.map((r) => ({ ...r, recipe: { line: r.recipe.line, shared: r.recipe.shared }, attacks: 1 })), reportRotationTime: async () => "B Move",
    sharedById: async (id) => { const r = rotations.find((x) => x.id === id); return r ? { kind: "rotation", id, challengeId: null, line: r.recipe.line ?? `saved:${id}` } : null; },
    rotationsByLine: async () => rotations.map((r) => ({ challengeId: null, circuit: 1, teamId: null, guestId: null, guestName: null, ...r })),
    gymBattles: async () => [{ id: context.challenge.id, weaknesses: context.challenge.leaders.map((l) => l.weakness), circuits: [1] }],
    battleSetup: async () => ({ id: context.challenge.id, name: context.challenge.name, notes: "", datamine: null, modifiers: { modifier1: "", modifier2: "", modifier3: "" },
      leaders: context.challenge.leaders.map((l) => ({ slotNumber: l.slot, leaderName: l.name, bossType: "", weaknessType: l.weakness, importantPairs: [], rebuffPairs: [] })),
      roundStats: [{ roundNumber: 1, points: 10_000, middleHp: 20_000_000, middleOffenses: 960, middleDefenses: 83, middleSpeed: 67, sideHp: 10_000_000, sideOffenses: 768, sideDefenses: 83, sideSpeed: 204 }] }),
    buildsFor: async (slug, ids) => { await ready; return builds.filter((b) => ids.includes(b.pairId) && [null, slug].includes(b.memberSlug)); }, buildsForPair: async (id) => { await ready; return builds.filter((b) => b.pairId === id); },
    build: async (id) => builds.find((b) => b.id === id) ?? null, saveBuild: async (_, b) => { const saved = { ...b, id: b.id ?? "80000000-0000-4000-8000-000000000099" }; builds.push(saved); return saved; },
    gearFor: async () => ({ sets: [], choices: [] }), damageHistory: none, purposes: { get: none }, schedulePings: none,
    setAvailability: async (_, __, timezone, note) => ({ timezone: timezone ?? "America/New_York", note }), addScheduleEntry: async (_, memberId, entry) => { context.scheduleEntries.push({ ...entry, id: "e9", memberId }); return "e9"; }, removeScheduleEntry: async (_, id) => { context.scheduleEntries = context.scheduleEntries.filter((e) => e.id !== id); },
    datamine: { get: async () => ({ expected: { at: now + 3 * DAY, note: "", setBy: "1" }, reminder: null, subscribers: [] }) }, datamineSchedule: async () => ({ version: "2.76", items: [{ kind: "event", title: "New Year event", start: now + DAY, end: now + 9 * DAY }] }),
    report: async (_a, _i, _c, id, revision, r) => {
      context.workspace.reports = [...context.workspace.reports.filter((x) => x.id !== id), { id, revision: revision + 1, attempt_id: r.attemptId, member_slug: r.memberId, leader_slot: r.leaderSlot, circuit: r.circuit, purpose: r.purpose, tickets: r.tickets,
        event_day: r.day, team: r.team, status: r.status, cleared: r.cleared, hp: r.hp, notes: r.notes, rotation_text: r.rotationText ?? null, updated_at: new Date().toISOString() }];
      return revision + 1;
    },
    readScreenshot: async () => ({ file: "x.png", extraction: { isResultScreen: true, leaderName: "Falkner", tickets: 3, baseScore: 35_000, score: 30_100, cleared: false, units: [{ hpPercent: 14 }, { hpPercent: 0 }, { hpPercent: 0 }] } }),
  };
  const handler = createHandler({ guildId: GUILD, allowAllChannels: true, channelIds: [] }, backend, undefined, { battle });

  return { context, handler, backend, catalog, ...createHands(handler, who) };
}
const THREAD = "700000000000000001";
/** What someone does in Discord, through a handler. `who` = { user, name }. */
export function createHands(handler, who, { guild = GUILD, channel = CHANNEL } = {}) {
  let form = null, count = 0;
  /** One interaction through the handler; answers everything it sent, the message as it ends up last. `form` is the open modal. */
  async function send(over) {
    const sent = [];
    const answer = async function (p) { sent.push(p); };
    // A message in the channel can get a thread; what is sent there is marked with its id.
    const thread = { id: THREAD, ownerId: "1", parentId: channel, isThread: () => true, send: async (p) => { sent.push({ ...p, thread: THREAD }); } };
    const followUp = async (p) => { sent.push(p); return { startThread: async ({ name }) => { sent.at(-1).threadName = name; return thread; } }; };
    const no = () => false;
    form = null;
    const i = {
      id: String(999_000_000_000_000_000n + BigInt(Date.now()) * 10n + BigInt(count++ % 10)), guildId: guild, channelId: channel, user: { id: who.user, username: who.name }, member: { roles: [], displayName: who.name }, memberPermissions: { bitfield: 0n }, client: { user: { id: "1" }, channels: { fetch: async (id) => (id === THREAD ? thread : null) } },
      isChatInputCommand: no, isAutocomplete: no, isButton: no, isStringSelectMenu: no, isModalSubmit: no, isUserSelectMenu: no, isMessageContextMenuCommand: no,
      async deferReply() { this.deferred = true; }, async deferUpdate() { this.deferred = true; }, async showModal(m) { form = m.toJSON(); }, async respond(p) { sent.push(p); }, editReply: answer, reply: answer, update: answer, followUp, ...over,
    };
    await handler(i);
    return { sent, last: sent.at(-1), form };
  }
  const inputsOf = (f) => (f?.components ?? []).flatMap((r) => r.components ?? [r.component]).filter(Boolean);
  return {
    send,
    /** command("gvg next", { day: 2 }) */
    command: (name, options = {}) => { const [commandName, sub] = name.split(" "), given = Object.entries(options).map(([n, v]) => (v?.url ? { name: n, attachment: v } : { name: n, value: v }));
      return send({ commandName, isChatInputCommand: () => true, options: { getSubcommand: () => sub, data: sub ? [{ options: given }] : given } }); },
    press: (customId, label) => send({ customId, component: { label }, isButton: () => true }),
    pick: (customId, value) => send({ customId, values: [value], isStringSelectMenu: () => true }),
    pickUsers: (customId, values) => send({ customId, values, isUserSelectMenu: () => true }),
    submit: (f, values = {}) => send({ customId: f.custom_id, isModalSubmit: () => true, fields: { getTextInputValue: (id) => values[id] ?? inputsOf(f).find((x) => x.custom_id === id)?.value ?? "", getStringSelectValues: (id) => [].concat(values[id] ?? []), getUploadedFiles: (id) => values[id] ?? null } }),
  };
}
/** The button or menu of a message, by (the start of) its label or placeholder. */
export function find(message, label) {
  const all = (message?.components ?? []).flatMap((r) => (r.toJSON?.() ?? r).components);
  const hit = all.find((c) => (c.label ?? c.placeholder ?? "").startsWith(label));
  if (!hit) throw new Error(`No "${label}" among: ${all.map((c) => c.label ?? c.placeholder).join(", ")}`);
  return hit;
}
