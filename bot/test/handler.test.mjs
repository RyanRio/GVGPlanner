import { said } from "./said.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../src/handler.mjs";
const config = {
  guildId: "111111111111111111",
  channelIds: ["222222222222222222"],
};
const interaction = () => ({
  commandName: "gvg",
  id: "555555555555555555",
  guildId: config.guildId,
  channelId: config.channelIds[0],
  user: { id: "333333333333333333" },
  member: { roles: [] },
  memberPermissions: { bitfield: 0n },
  options: { data: [{ options: [] }], getSubcommand: () => "status" },
  isChatInputCommand: () => true,
  isAutocomplete: () => false,
  deferred: false,
  replied: false,
  responses: [],
  async deferReply(payload) {
    this.deferred = true;
    this.responses.push({ defer: payload });
  },
  async editReply(payload) {
    this.responses.push(payload);
  },
  async reply(payload) {
    this.replied = true;
    this.responses.push(payload);
  },
  async followUp(payload) {
    this.responses.push({ followUp: payload });
  },
});
test("unapproved guild/channel never reaches the backend", async () => {
  let calls = 0;
  const handler = createHandler(config, {
    context: () => {
      calls++;
    },
  });
  const i = interaction();
  i.channelId = "other";
  await handler(i);
  assert.equal(calls, 0);
  assert.match(said(i.responses[0]), /approved gym/);
});
test("acknowledgements are private and never allow mentions", async () => {
  const handler = createHandler(config, {
    context: async () => ({
      actor: { memberId: null, officer: false },
      challenge: { name: "Challenge" },
      members: [],
    }),
  });
  const i = interaction();
  await handler(i);
  assert.equal(i.responses[0].defer.flags, 64);
  assert.deepEqual(i.responses[1].allowedMentions, { parse: [] });
});
test("backend failure cannot produce a false successful report acknowledgement", async () => {
  const handler = createHandler(config, {
    context: async () => {
      throw new Error("Backend unavailable");
    },
  });
  const i = interaction();
  await handler(i);
  assert.match(said(i.responses[1]), /isn't working right now/);
  assert.ok(!i.responses[1].content.includes("Saved"));
});
test("a redelivered interaction replays its durable receipt without rebuilding or writing", async () => {
  let writes = 0;
  const handler = createHandler(config, {
    context: async () => ({
      actor: { memberId: "adam", officer: false },
      challenge: { name: "Challenge" },
      members: [],
    }),
    receipt: async () => ({ reportId: "old-report", revision: 1 }),
    report: () => {
      writes++;
    },
  });
  const i = interaction();
  i.options.getSubcommand = () => "correct";
  await handler(i);
  assert.equal(writes, 0);
  assert.match(said(i.responses[1]), /already saved/);
  assert.match(said(i.responses[1]), /old-report/);
});

function pingInteraction(userId = "444444444444444444") {
  const i = interaction();
  i.options.getSubcommand = () => "ping";
  i.options.data = [{ options: [{ name: "user", value: userId }] }];
  return i;
}
test("ping sends the exact bonk publicly, mentioning only the selected user", async () => {
  const handler = createHandler(config, {
    context: async () => ({ actor: { officer: false } }),
  });
  const i = pingInteraction();
  await handler(i);
  assert.equal(i.responses[0].defer.flags, 64);
  assert.equal(i.responses[1].content, "Sending bonk…");
  assert.deepEqual(i.responses[1].allowedMentions, { parse: [] });
  assert.deepEqual(i.responses[2].followUp, {
    content: "<@444444444444444444> *head smash* stop slacking",
    flags: 0,
    allowedMentions: { parse: [], users: ["444444444444444444"] },
  });
  assert.equal(i.responses[3].content, "Bonk sent.");
});
test("ping respects the channel allowlist and backend authorization", async () => {
  let calls = 0;
  const handler = createHandler(config, {
    context: async () => {
      calls++;
      throw new Error("Integration disabled");
    },
  });
  const wrongChannel = pingInteraction();
  wrongChannel.channelId = "other";
  await handler(wrongChannel);
  assert.equal(calls, 0);
  const denied = pingInteraction();
  await handler(denied);
  assert.equal(calls, 1);
  assert.ok(!denied.responses.some((r) => r.followUp));
  assert.match(said(denied.responses.at(-1)), /Integration disabled/);
});
test("ping rejects missing or mention-injection targets without posting", async () => {
  const handler = createHandler(config, {
    context: async () => ({ actor: {} }),
  });
  for (const target of [
    undefined,
    "@everyone",
    "444444444444444444><@&123456789012345678",
  ]) {
    const i = pingInteraction();
    i.options.data[0].options[0].value = target;
    await handler(i);
    assert.ok(!i.responses.some((r) => r.followUp));
    assert.match(said(i.responses.at(-1)), /Choose a Discord user/);
  }
});
test("failed public ping is not acknowledged as sent", async () => {
  const handler = createHandler(config, {
    context: async () => ({ actor: {} }),
  });
  const i = pingInteraction();
  i.followUp = async () => {
    throw new Error("Missing permission to post");
  };
  await handler(i);
  assert.match(said(i.responses.at(-1)), /Missing permission/);
  assert.ok(!i.responses.some((r) => r.content === "Bonk sent."));
});
test("server-wide mode accepts other channels and threads in the configured guild", async () => {
  let calls = 0;
  const handler = createHandler(
    { ...config, allowAllChannels: true, channelIds: [] },
    {
      context: async () => {
        calls++;
        return { actor: {} };
      },
    },
  );
  for (const channelId of ["666666666666666666", "777777777777777777"]) {
    const i = pingInteraction();
    i.channelId = channelId;
    await handler(i);
    assert.equal(i.responses.filter((r) => r.followUp).length, 1);
  }
  assert.equal(calls, 2);
});
test("server-wide mode still rejects DMs, other servers and missing channels", async () => {
  let calls = 0;
  const handler = createHandler(
    { ...config, allowAllChannels: true },
    {
      context: async () => {
        calls++;
      },
    },
  );
  for (const patch of [
    { guildId: null },
    { guildId: "888888888888888888" },
    { channelId: null },
  ]) {
    const i = pingInteraction();
    Object.assign(i, patch);
    await handler(i);
    assert.ok(!i.responses.some((r) => r.followUp));
  }
  assert.equal(calls, 0);
});

function planInteraction(options = []) {
  const i = interaction();
  i.options.getSubcommand = () => "plan";
  i.options.data = [{ options }];
  return i;
}
const planContext = (officer) => ({
  actor: { memberId: "pab", officer },
  challenge: { id: "c", name: "No. 5", leaders: [{ slot: 1, name: "Brock", weakness: "Fighting" }] },
  members: [{ id: "pab", name: "Pab" }, { id: "rei", name: "Rei" }],
  links: [{ userId: "444444444444444444", memberId: "pab" }],
  workspace: {
    plan: { start_at: null, circuit_count: 15 },
    cells: [{ leader_slot: 1, circuit: 4, notes: "", attempts: [
      { id: "a1", memberId: "pab", purpose: "attack", tickets: 2, day: 2, team: [], notes: "" },
      { id: "a2", memberId: "rei", purpose: "setup", tickets: 1, day: 2, team: [], notes: "" },
    ] }],
    reports: [],
  },
});
test("plan previews privately by default without mentions", async () => {
  const handler = createHandler(config, { context: async () => planContext(false) });
  const i = planInteraction([{ name: "day", value: 2 }]);
  await handler(i);
  assert.ok(!i.responses.some((r) => r.followUp));
  assert.match(said(i.responses[1]), /Day 2 plan/);
  assert.match(said(i.responses[1]), /Attack · \*\*Pab \(you\)\*\* · 2t/);
  assert.deepEqual(i.responses[1].allowedMentions, { parse: [] });
});
test("a private plan isn't shown to someone who isn't in the gym", async () => {
  const context = planContext(false);
  const handler = createHandler(config, { context: async () => ({ ...context, actor: { memberId: null, officer: false, planPrivate: true }, workspace: { ...context.workspace, cells: [] } }) });
  const i = planInteraction([{ name: "day", value: 2 }]);
  await handler(i);
  assert.match(said(i.responses.at(-1)), /private to gym members/);
});
test("plan leader: only that leader's battles, by name", async () => {
  const context = planContext(true);
  context.challenge.leaders.push({ slot: 2, name: "Misty", weakness: "Electric" });
  context.workspace.cells.push({ leader_slot: 2, circuit: 4, notes: "", attempts: [
    { id: "b1", memberId: "rei", purpose: "attack", tickets: 3, day: 2, team: [], notes: "" },
  ] });
  const handler = createHandler(config, { context: async () => context });
  const all = planInteraction([{ name: "day", value: 2 }]);
  await handler(all);
  assert.match(said(all.responses[1]), /Misty/);
  const i = planInteraction([{ name: "day", value: 2 }, { name: "leader", value: "misty" }, { name: "post", value: true }]);
  await handler(i);
  const posted = i.responses.filter((r) => r.followUp).map((r) => said(r.followUp)).join(" ");
  assert.match(posted, /Misty/);
  assert.doesNotMatch(posted, /Brock/);
  assert.match(said(i.responses.at(-1)), /Posted the Misty day 2 plan \(1 attempts, 3 tickets\)/);
  const bad = planInteraction([{ name: "day", value: 2 }, { name: "leader", value: "Nobody" }]);
  await handler(bad);
  assert.match(said(bad.responses.at(-1)), /No leader "Nobody"/);
});
test("plan shows the battle rule and team pairs instead of the team name", async () => {
  const context = planContext(false);
  context.challenge = {
    ...context.challenge,
    notes: "",
    datamine: null,
    modifiers: ["Zero special damage", "Zero physical damage", "Zero damage when not super effective"],
    pairLabels: { "p1": "Lear & Hoopa", "p2": "Cynthia & Garchomp" },
    teamNames: ["Hoopa nuke"],
  };
  context.workspace.cells[0].attempts[0] = { ...context.workspace.cells[0].attempts[0], team: ["p1", "p2"], notes: "Hoopa nuke" };
  context.workspace.cells[0].attempts[1] = { ...context.workspace.cells[0].attempts[1], notes: "lead with sync" };
  const handler = createHandler(config, { context: async () => context });
  const i = planInteraction([{ name: "day", value: 2 }]);
  await handler(i);
  const text = said(i.responses[1]);
  assert.match(text, /\*\*Brock\*\* \(Fighting weak\) · Physical only/);
  assert.match(text, /1\. Attack · \*\*Pab \(you\)\*\* · 2t · Lear & Hoopa \/ Cynthia & Garchomp$/m);
  assert.match(text, /2\. Setup · Rei · 1t — lead with sync/);
  assert.doesNotMatch(text, /Hoopa nuke/);
});
test("only officers can post publicly", async () => {
  const handler = createHandler(config, { context: async () => planContext(false) });
  const i = planInteraction([{ name: "day", value: 2 }, { name: "post", value: true }]);
  await handler(i);
  assert.ok(!i.responses.some((r) => r.followUp));
  assert.match(said(i.responses.at(-1)), /Only gym officers/);
});
test("officer post pings only linked assignees and reports unlinked ones", async () => {
  const handler = createHandler(config, { context: async () => planContext(true) });
  const i = planInteraction([{ name: "day", value: 2 }, { name: "post", value: true }, { name: "ping", value: true }]);
  await handler(i);
  const posts = i.responses.filter((r) => r.followUp).map((r) => r.followUp);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].flags, 0);
  assert.match(said(posts[0]), /Attack · <@444444444444444444> · 2t/);
  assert.match(said(posts[0]), /Setup · Rei · 1t/);
  assert.deepEqual(posts[0].allowedMentions, { parse: [], users: ["444444444444444444"] });
  assert.match(said(i.responses.at(-1)), /pinging 1 linked player/);
  assert.match(said(i.responses.at(-1)), /Not linked, so not pinged: Rei/);
});
test("plan for a circuit range needs no day and shows every day", async () => {
  const handler = createHandler(config, { context: async () => planContext(false) });
  const i = planInteraction([{ name: "from", value: 1 }, { name: "to", value: 4 }]);
  await handler(i);
  assert.match(said(i.responses[1]), /No\. 5 — C1–C4 plan/);
  assert.match(said(i.responses[1]), /Attack · \*\*Pab \(you\)\*\* · 2t · day 2/);
  const none = planInteraction([{ name: "from", value: 5 }, { name: "to", value: 6 }]);
  await handler(none);
  assert.match(said(none.responses[1]), /No open attempts are scheduled in C5–C6/);
  const bad = planInteraction([{ name: "from", value: 3 }, { name: "to", value: 1 }]);
  await handler(bad);
  assert.match(said(bad.responses.at(-1)), /`to` must be at least `from`/);
});
test("officer can post a circuit range for one day", async () => {
  const handler = createHandler(config, { context: async () => planContext(true) });
  const i = planInteraction([{ name: "day", value: 2 }, { name: "from", value: 4 }, { name: "post", value: true }]);
  await handler(i);
  const posts = i.responses.filter((r) => r.followUp).map((r) => r.followUp);
  assert.match(said(posts[0]), /— Day 2 · C4 plan/);
  assert.match(said(i.responses.at(-1)), /Posted the day 2 C4 plan/);
});

test("plan mine:true shows only your attempts, privately", async () => {
  const mineContext = (officer) => ({ ...planContext(officer), links: [{ userId: "333333333333333333", memberId: "rei" }] });
  const i = planInteraction([{ name: "day", value: 2 }, { name: "mine", value: true }]);
  await createHandler(config, { context: async () => mineContext(false) })(i);
  const text = said(i.responses.at(-1));
  assert.match(text, /Day 2 plan for Rei$/m);
  assert.match(text, /Setup · Rei · 1t/);
  assert.ok(!/Pab/.test(text));
  assert.ok(!i.responses.some((r) => r.followUp));
  const posted = planInteraction([{ name: "day", value: 2 }, { name: "mine", value: true }, { name: "post", value: true }]);
  await createHandler(config, { context: async () => mineContext(true) })(posted);
  assert.match(said(posted.responses.at(-1)), /private view/);
  assert.ok(!posted.responses.some((r) => r.followUp));
});
test("plan and tickets follow availability; an attempt with no suitable day is named in the preview", async () => {
  const context = planContext(true);
  const start = new Date(Date.now() + 86400000);
  const iso = (days) => new Date(start.getTime() + days * 86400000).toISOString();
  context.workspace.plan.start_at = start.toISOString();
  context.workspace.cells[0].circuit = 1;
  context.workspace.cells[0].attempts = context.workspace.cells[0].attempts.map((a) => ({ ...a, day: null }));
  context.availability = [{ memberId: "pab", timezone: "UTC", note: null }, { memberId: "rei", timezone: "UTC", note: null }];
  const busy = (memberId, until) => ({ memberId, kind: "busy", days: null, startDate: null, endDate: null, startTime: null, endTime: null, startAt: iso(0), endAt: iso(until), note: null });
  const handler = createHandler(config, { context: async () => context });
  // Pab is away for event days 1–2: nothing on day 1, the attack is on day 3.
  context.scheduleEntries = [busy("pab", 2)];
  const day3 = planInteraction([{ name: "day", value: 3 }]);
  await handler(day3);
  assert.match(said(day3.responses[1]), /Attack · \*\*Pab \(you\)\*\* · 2t/);
  assert.doesNotMatch(said(day3.responses[1]), /No available day/);
  const day1 = planInteraction([{ name: "day", value: 1 }]);
  await handler(day1);
  assert.doesNotMatch(said(day1.responses[1]), /Attack · Pab/);
  // Away for the whole event.
  context.scheduleEntries = [busy("pab", 7)];
  const none = planInteraction([{ name: "day", value: 1 }]);
  await handler(none);
  assert.match(said(none.responses[1]), /No available day for: Pab \(Brock C1\)/);
});

const USER = "444444444444444444";
/** Runs /gvg link or unlink with these options; answers the reply and what reached the database. */
async function linkWith(sub, options, { officer = true, found = { username: "ann", globalName: "Ann" } } = {}) {
  const calls = [];
  const handler = createHandler(config, {
    context: async () => ({ actor: { memberId: null, officer }, challenge: null, members: [{ id: "ryan", name: "Ryan", active: true }], guests: [], links: [] }),
    link: async (_actor, userId, memberId) => { calls.push(["link", userId, memberId]); },
    linkGuest: async (_actor, userId, name) => { calls.push(["guest", userId, name]); return name; },
  });
  const i = interaction();
  i.options = { data: [{ options: Object.entries(options).map(([name, value]) => ({ name, value })) }], getSubcommand: () => sub };
  i.client = { users: { fetch: async () => { if (!found) throw new Error("Unknown User"); return found; } } };
  await handler(i);
  return { reply: said(i.responses.at(-1)), calls };
}
test("link: a member as before, and a guest from this server or by user ID", async () => {
  assert.deepEqual((await linkWith("link", { user: USER, member: "ryan" })).calls, [["link", USER, "ryan"]]);
  assert.deepEqual((await linkWith("link", { user_id: ` ${USER} `, member: "ryan" })).calls, [["link", USER, "ryan"]]);
  const guest = await linkWith("link", { user_id: USER, guest: true });
  assert.deepEqual(guest.calls, [["guest", USER, "Ann"]]);
  assert.match(guest.reply, /Linked \*\*Ann\*\* as a guest/);
  assert.deepEqual((await linkWith("link", { user: USER, guest: true }, { found: { username: "ann", globalName: null } })).calls, [["guest", USER, "ann"]]);
  assert.deepEqual((await linkWith("unlink", { user_id: USER })).calls, [["link", USER, null]]);
});
test("link: refuses what isn't clear, and anyone but officers", async () => {
  for (const [options, expected, more] of [
    [{ guest: true }, /either `user` or `user_id`/], [{ user: USER, user_id: USER, guest: true }, /either `user` or `user_id`/],
    [{ user_id: "ann", guest: true }, /17 to 20 digits/], [{ user: USER }, /roster `member` they are/],
    [{ user: USER, member: "ryan", guest: true }, /roster `member` they are/], [{ user_id: USER, guest: true }, /no user with the ID/, { found: null }],
    [{ user: USER, guest: true }, /bot can't be a guest/, { found: { username: "b", bot: true } }], [{ user: USER, guest: true }, /Only gym officers/, { officer: false }],
  ]) {
    const { reply, calls } = await linkWith("link", options, more);
    assert.match(reply, expected);
    assert.deepEqual(calls, []);
  }
});
