import assert from "node:assert/strict";
import test from "node:test";
import { command } from "../src/commands.mjs";
import { parseEnv, safeConfigSummary, configProblems } from "../src/config.mjs";
import {
  buildReport,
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
    plan: { start_at: null, circuit_count: 15 },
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
  assert.equal(json.options.length, 11);
  const plan = json.options.find((sub) => sub.name === "plan");
  assert.deepEqual(plan.options.map((o) => [o.name, Boolean(o.required)]), [["day", false], ["from", false], ["to", false], ["post", false], ["ping", false]]);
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
test("planned reports preserve assignment identity and safely complete in-progress work", () => {
  const w = workspace();
  let submission = buildReport({
    context,
    workspace: w,
    actorUserId: "111111111111111111",
    interactionId: "interaction",
    command: "start",
    options: { attemptId: a.id, day: 1 },
  });
  assert.equal(submission.report.status, "in_progress");
  assert.equal(submission.report.tickets, 3);
  assert.deepEqual(submission.report.team, ["pair-id"]);
  w.reports = [report("in_progress")];
  submission = buildReport({
    context,
    workspace: w,
    actorUserId: "111111111111111111",
    interactionId: "next-interaction",
    command: "report",
    options: { attemptId: a.id, day: 1, tickets: 1, cleared: true },
  });
  assert.equal(submission.id, "report");
  assert.equal(submission.revision, 1);
  assert.equal(submission.report.tickets, 1);
  assert.deepEqual(submission.report.hp, { center: 0, left: 0, right: 0 });
});
test("member impersonation and ambiguous assignments are rejected before any write", () => {
  const w = workspace();
  assert.throws(
    () =>
      buildReport({
        context,
        workspace: w,
        actorUserId: "111111111111111111",
        interactionId: "x",
        command: "report",
        options: { player: "222222222222222222", day: 1 },
      }),
    /Only officers/,
  );
  w.cells[0].attempts.push({ ...a, id: "second" });
  assert.throws(
    () =>
      buildReport({
        context,
        workspace: w,
        actorUserId: "111111111111111111",
        interactionId: "x",
        command: "report",
        options: { day: 1 },
      }),
    /Several attempts/,
  );
});
test("unplanned attempts require battle specificity and stable interaction IDs", () => {
  assert.throws(
    () =>
      buildReport({
        context,
        workspace: workspace(),
        actorUserId: "111111111111111111",
        interactionId: "x",
        command: "report",
        options: { day: 1, unplanned: true, tickets: 2 },
      }),
    /both leader and circuit/,
  );
  const args = {
    context,
    workspace: workspace(),
    actorUserId: "111111111111111111",
    interactionId: "x",
    command: "report",
    options: { day: 1, unplanned: true, leader: 2, circuit: 4, tickets: 2 },
  };
  assert.deepEqual(buildReport(args), buildReport(args));
  assert.equal(buildReport(args).report.leaderSlot, 2);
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
