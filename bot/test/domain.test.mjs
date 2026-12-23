import assert from "node:assert/strict";
import test from "node:test";
import { command } from "../src/commands.mjs";
import { parseEnv, safeConfigSummary, configProblems } from "../src/config.mjs";
import {
  correctReport,
  dayFor,
  mapWorkspace,
  pendingAttempts,
  stableUuid,
  scheduledDay,
  ticketBudget,
  workspaceSchedule,
} from "../src/domain.mjs";

const a = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  memberId: "adam",
  purpose: "attack",
  tickets: 3,
  day: 1,
  team: ["pair-id"],
  notes: "attack",
};
const context = {
  actor: { memberId: "adam", officer: false },
  challenge: { id: "challenge" },
  links: [
    { userId: "111111111111111111", memberId: "adam" },
    { userId: "222222222222222222", memberId: "tony" },
  ],
  members: [],
};
const workspace = () =>
  mapWorkspace({
    // No. 5's daily tickets, with no event start.
    plan: { start_at: null, circuit_count: 15, strategy: { ticketRelease: "daily" } },
    cells: [{ leader_slot: 1, circuit: 1, attempts: [a] }],
    reports: [],
  });
const report = (status = "completed") => ({
  id: "report",
  revision: 1,
  attemptId: a.id,
  memberId: "adam",
  leader_slot: 1,
  circuit: 1,
  purpose: "attack",
  tickets: status === "void" || status === "skipped" ? 0 : 2,
  day: 1,
  team: ["pair-id"],
  status,
  cleared: false,
  hp: { center: 10, left: null, right: null },
  notes: "result",
});
test("slash command schema is valid, guild-only, and preserves required-option ordering", () => {
  const json = command.toJSON();
  assert.equal(json.name, "gvg");
  assert.equal(json.dm_permission, false);
  assert.equal(json.options.length, 22);
  assert.deepEqual(json.options.slice(10).map((s) => s.name), ["online", "timezone", "free", "busy", "tentative", "schedule", "purpose", "set_purpose", "build", "team", "gear", "pineapple"]);
  assert.ok(json.options.every((sub) => (sub.options ?? []).length <= 25));
  const plan = json.options.find((sub) => sub.name === "plan");
  assert.deepEqual(plan.options.map((o) => [o.name, Boolean(o.required)]), [["day", false], ["from", false], ["to", false], ["leader", false], ["post", false], ["ping", false], ["ping_online", false], ["leader_pings", false], ["leader_channels", false], ["mine", false], ["channel", false]]);
  const ping = json.options.find((sub) => sub.name === "ping");
  assert.equal(ping.options.length, 1);
  assert.equal(ping.options[0].name, "user");
  assert.equal(ping.options[0].type, 6);
  assert.equal(ping.options[0].required, true);
  for (const sub of json.options) {
    let optional = false;
    for (const option of sub.options ?? []) {
      if (!option.required) optional = true;
      else assert.equal(optional, false, sub.name);
    }
  }
});
test("environment parsing and safe diagnostics never include token/service key values", () => {
  assert.deepEqual(parseEnv('RAMPARDOS_TOKEN="secret"\n# x\nX=1'), {
    RAMPARDOS_TOKEN: "secret",
    X: "1",
  });
  const summary = JSON.stringify(
    safeConfigSummary({ token: "secret-token", serviceKey: "secret-key" }),
  );
  assert.ok(!summary.includes("secret-token"));
  assert.ok(!summary.includes("secret-key"));
  assert.ok(
    configProblems({
      token: "present",
      guildId: "",
      channelIds: [],
      officerRoleIds: [],
      officerUserIds: [],
    }).some((s) => s.includes("CHANNEL_IDS")),
  );
});
test("stable UUIDs make interaction retries deterministic without leaking interaction content", () => {
  assert.equal(stableUuid("interaction"), stableUuid("interaction"));
  assert.notEqual(stableUuid("interaction"), stableUuid("different"));
  assert.match(
    stableUuid("interaction"),
    /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});
test("server-wide configuration permits an empty channel list but still requires a guild", () => {
  const config = {
    token: "present",
    guildId: "111111111111111111",
    channelIds: [],
    allowAllChannels: true,
    officerRoleIds: [],
    officerUserIds: [],
    gymId: "gym",
    reportingProfileId: "profile",
    supabaseUrl: "url",
    serviceKey: "present",
  };
  assert.deepEqual(configProblems(config), []);
  assert.ok(
    configProblems({ ...config, guildId: "" }).some((message) =>
      message.includes("GUILD_ID"),
    ),
  );
  assert.ok(
    configProblems({ ...config, allowAllChannels: false }).some((message) =>
      message.includes("CHANNEL_IDS"),
    ),
  );
});
test("actual spend replaces pending commitments; clears release unused rotations", () => {
  const w = workspace();
  assert.equal(ticketBudget(w, "adam", 1).total, 3);
  w.reports = [report()];
  assert.equal(ticketBudget(w, "adam", 1).total, 2);
  assert.equal(ticketBudget(w, "adam", 1).available, 10);
  w.cells[0].attempts.push({ ...a, id: "second", memberId: "tony" });
  w.reports[0].cleared = true;
  assert.equal(pendingAttempts(w, "tony").length, 0);
  w.reports[0] = { ...report("void"), cleared: false };
  assert.equal(pendingAttempts(w, "adam").length, 1);
});
test("future-day work stays separate from current income; attempts without a day are scheduled automatically", () => {
  const w = workspace();
  w.cells[0].attempts = [
    { ...a, day: 3 },
    { ...a, id: "two", day: null },
  ];
  // "two" has no day: it waits behind the day-3 attempt in the same battle, so it lands on day 3 too.
  assert.equal(scheduledDay(workspaceSchedule(w), { id: "two", day: null }), 3);
  const b = ticketBudget(w, "adam", 1);
  assert.equal(b.scheduled, 0);
  assert.equal(b.unscheduled, 0);
  assert.equal(ticketBudget(w, "adam", 3).scheduled, 6);
  assert.equal(b.available, 12);
  assert.equal(b.total, 6);
  assert.throws(() => dayFor(w), /Choose an event day/);
  assert.equal(dayFor(w, 7), 7);
  assert.throws(() => dayFor(w, 0), /1–7/);
});
test("corrections require reviewed revisions and cannot impersonate another player", () => {
  const w = workspace();
  w.reports = [report()];
  assert.throws(
    () =>
      correctReport(context, w, "111111111111111111", {
        report: "report",
        revision: 0,
      }),
    /revision is now/,
  );
  const corrected = correctReport(context, w, "111111111111111111", {
    report: "report",
    revision: 1,
    status: "void",
  });
  assert.equal(corrected.report.tickets, 0);
  assert.equal(corrected.report.cleared, false);
  assert.throws(
    () =>
      correctReport(context, w, "222222222222222222", {
        report: "report",
        revision: 1,
      }),
    /Only officers/,
  );
});

test("without a saved start, event days count from the datamine's Battle start (UTC)", async () => {
  const { withEventStart } = await import("../src/domain.mjs");
  const ctx = withEventStart({
    challenge: { schedule: [{ phase: "Prep", start: "1/12/2026 06:00:00" }, { phase: "Battle", start: "3/12/2026 06:00:00" }] },
    workspace: { // No. 5's daily tickets, with no event start.
    plan: { start_at: null, circuit_count: 15, strategy: { ticketRelease: "daily" } }, cells: [], reports: [] },
  });
  assert.equal(ctx.workspace.plan.start_at, "2026-12-03T06:00:00.000Z");
  const w = mapWorkspace(ctx.workspace);
  assert.equal(dayFor(w, undefined, Date.parse("2026-12-03T05:59:00Z") + 60000), 1);
  assert.equal(dayFor(w, undefined, Date.parse("2026-12-05T07:00:00Z")), 3);
  // A saved start wins; no schedule leaves it unset.
  const saved = withEventStart({ challenge: { schedule: [{ phase: "Battle", start: "3/12/2026 06:00:00" }] }, workspace: { plan: { start_at: "2026-12-04T06:00:00Z" } } });
  assert.equal(saved.workspace.plan.start_at, "2026-12-04T06:00:00Z");
  assert.equal(withEventStart({ challenge: {}, workspace: { plan: { start_at: null } } }).workspace.plan.start_at, null);
});

test("before the event starts, read-only views use day 1; reporting still refuses", async () => {
  const { viewDay } = await import("../src/domain.mjs");
  const w = mapWorkspace({ plan: { start_at: "2026-12-03T06:00:00Z", circuit_count: 15 }, cells: [], reports: [] });
  const before = Date.parse("2026-12-02T20:00:00Z");
  assert.equal(viewDay(w, undefined, before), 1);
  assert.equal(viewDay(w, 3, before), 3);
  assert.throws(() => dayFor(w, undefined, before), /has not started/);
});
test("a battle with every ticket on day 1: all 30 received, attacks spread by the daily limit", () => {
  const w = workspace();
  w.plan = { ...w.plan, strategy: undefined };
  w.cells[0].attempts = Array.from({ length: 5 }, (_, i) => ({ ...a, id: `n${i}`, day: null }));
  const schedule = workspaceSchedule(w);
  assert.deepEqual(w.cells[0].attempts.map((x) => scheduledDay(schedule, x)), [1, 1, 1, 1, 2]);
  const b = ticketBudget(w, "adam", 1, schedule);
  assert.deepEqual([b.received, b.available, b.scheduled, b.total], [30, 30, 12, 15]);
});
