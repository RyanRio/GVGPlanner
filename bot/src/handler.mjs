import {
  correctReport,
  viewDay,
  mapWorkspace,
  memberName,
  pendingAttempts,
  resolveMember,
  scheduledDay,
  ticketBudget,
  truncate,
  workspaceSchedule,
} from "./domain.mjs";
import { HELP_COMMAND, interactionOptions, RUN_MENU_NAME } from "./commands.mjs";
import { cheerChoices, createDraftStore, draftRun, draftTentative, finalizeRun, leaderChoices, openCircuit, openLeadersFor, quickExtraction, resolveLeaderSlot, setCheerPairs } from "./run.mjs";
import { hpFromPercent, unitMaxHp } from "../../shared/run-result.mjs";
import { describeUnfit } from "../../shared/attempt-schedule.mjs";
import { EVENT_TICKETS } from "../../shared/ticket-rules.mjs";
import { categoryNameFor, channelName, describeSync, ensurePlanChannel, syncLeaderChannels } from "./channels.mjs";
import { buildPlanPost } from "../../shared/discord-plan-post.mjs";
import { draftKnownRule, roundParameter, shortRuleLabel } from "../../shared/battle-rule.mjs";
import {
  buildEntry,
  describeEntry,
  formatClock,
  formatLocal,
  memberStatus,
  normalizeTimeZone,
  timeZoneChoices,
  zonedParts,
} from "../../shared/availability.mjs";
import { availabilityOf, entriesOf, entryChoices, formatOnline, formatSchedule, timeZoneOf } from "./availability.mjs";
import { eventDayEnd, planPings } from "./pings.mjs";
import { memberListChoices, resolveMembers } from "./purpose.mjs";
import { createBattleData } from "./battle-data.mjs";
import { createBuildFlow } from "./builds.mjs";
import { createJobsFlow, jobButtons, JOBS_PREFIX, jobsButton, reportButtons, startButtons, teamNoteFor } from "./jobs.mjs";
import { hpPercents, jobState, playedBuilds, rotationNames, whatToDo } from "./battle-state.mjs";
import { card, COLORS, planMessages, textCard } from "./embeds.mjs";
import { applyDetails, detailsModal, fixModal, movesModal, readHpModal, removeCard, REPORT_ACTIONS, reportCard, RUN_PREFIX, runCard, runsCard, teamCard } from "./run-cards.mjs";
import { askTeam, loadRunTeams, NO_TEAM, OTHER_TEAM, readTeam, readTeamModal, rotationsAgainst, teamModal, teamOf, teamOptions } from "./run-team.mjs";
import { createTeamFlow } from "./teams.mjs";
import { createGearFlow } from "./gear.mjs";
import { createDatamineFlow, DATAMINE_COMMAND } from "./datamine.mjs";
import { COMPARE_COMMAND, createCompareFlow } from "./compare.mjs";
import { createRotationFlow, ROTATION_COMMAND, ROTATION_PREFIX } from "./rotations.mjs";
import { createScheduleFlow, SCHEDULE_PREFIX, scheduleButtons } from "./schedule-card.mjs";
import { memberMessage } from "./errors.mjs";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { pairChoices, pairListChoices, shortPair } from "./pairs.mjs";
import { createFun, FUN_COMMANDS, PINEAPPLE_MESSAGE, postPublicly, SUMMON_PREFIX } from "./fun.mjs";
import { samuelReply } from "./samuel.mjs";

export const AVAILABILITY_COMMANDS = ["online", "timezone", "free", "busy", "tentative", "schedule"];

export function actorArguments(interaction) {
  return {
    p_guild_id: interaction.guildId,
    p_channel_id: interaction.channelId,
    p_actor_id: interaction.user.id,
    p_role_ids: Array.isArray(interaction.member?.roles)
      ? interaction.member.roles
      : [...(interaction.member?.roles?.cache?.keys() ?? [])],
    p_permissions: interaction.memberPermissions?.bitfield?.toString() ?? "0",
  };
}
const playerName = memberName;
/** Short rule for a battle ("Physical only"), or "" when unknown or there is no rule. */
const battleRuleText = (challenge, circuit, slot) => {
  if (String(challenge?.notes ?? "").startsWith("[Preparation draft]")) return shortRuleLabel(draftKnownRule(challenge?.modifiers ?? [], circuit));
  try {
    return shortRuleLabel(roundParameter(challenge?.datamine ?? null, challenge?.modifiers ?? [], circuit, slot));
  } catch {
    return "";
  }
};
const leaderName = (context, slot) =>
  context.challenge?.leaders?.find((l) => l.slot === slot)?.name ??
  `Leader ${slot}`;
function requireGuildChannel(interaction, config) {
  if (
    interaction.guildId !== config.guildId ||
    !interaction.channelId ||
    (!config.allowAllChannels &&
      !config.channelIds.includes(interaction.channelId))
  )
    throw new Error("Use /gvg in an approved gym reporting channel.");
}
/** Card components of /gvg build, /gvg team, /gvg gear, /gvg next and /rotation: `gvgb<version>:`, `gvgt…`, `gvgg…`, `gvgj…`, `gvgr…` custom ids. */
const CARD_ID = /^gvg[abtgjr]\d+:/;
const isComponent = (i) => Boolean(i.isButton?.() || i.isStringSelectMenu?.() || i.isUserSelectMenu?.() || i.isModalSubmit?.());

export function createHandler(config, backend, drafts = createDraftStore(), { battle = createBattleData(config), fun = createFun() } = {}) {
  const gear = createGearFlow({ backend, battle });
  const builds = createBuildFlow({ backend, battle, gear, gridActivity: Boolean(config.gridActivity) });
  const teams = createTeamFlow({ backend, gear, battle });
  const datamine = createDatamineFlow({ backend, config });
  const compare = createCompareFlow(backend);
  const rotations = createRotationFlow(backend, { battle });
  const jobs = createJobsFlow({ backend, battle, builds, show: showJobs, showRuns, moves: showMoves, jobGrid, report: reportJob, menu: {
    ask: (interaction, context) => { needPlan(context); return askForRun(interaction, context, mapWorkspace(context.workspace), resolveMember(context, interaction.user.id)); },
    plan: (interaction, context) => showPlan(interaction, context, {}),
    page: (interaction, context, [day, from, to, leader, mine, at]) => showPlan(interaction, context, { day: day ? Number(day) : undefined, from: from ? Number(from) : undefined, to: to ? Number(to) : undefined, leader: leader || undefined, mine: mine === "1" }, Number(at)),
    online: async (interaction, context) => interaction.editReply(textCard(await availabilityReply("online", interaction, context, {}, null))),
    rotations: (interaction, context) => rotations.command(interaction, context, actorArguments(interaction)),
    shot: (interaction, context, { url, note }) => startRun(interaction, context, { imageUrl: url, options: note ? { notes: note } : {} }),
  } });
  const schedules = createScheduleFlow({ reply: availabilityReply });
  const needPlan = (context) => { if (!context.challenge || !context.workspace) throw new Error("No Gym Battle is set up yet. An officer chooses it on the site."); };

  /** A click/select/modal on a build or team card. Each one reloads what it shows; errors go privately to the clicker. */
  async function cardComponent(interaction) {
    const flow = interaction.customId.startsWith("gvgb1:") ? builds : interaction.customId.startsWith("gvgt1:") ? teams
      : interaction.customId.startsWith("gvgg1:") ? gear
        : interaction.customId.startsWith(JOBS_PREFIX) ? jobs
          : interaction.customId.startsWith(ROTATION_PREFIX) ? rotations : interaction.customId.startsWith(SCHEDULE_PREFIX) ? schedules : null;
    let officer = false;
    try {
      if (!flow) throw new Error("This card is from an older version of the bot. Run the command again.");
      requireGuildChannel(interaction, config);
      const actor = actorArguments(interaction);
      let context = null;
      await flow.component(interaction, { actor, context: async ({ fresh = false } = {}) => { if (fresh) context = null; context ??= await backend.context(actor); officer = Boolean(context.actor?.officer); return context; } });
    } catch (error) {
      if (error?.code === 10062 || error?.code === 40060) {
        console.warn(`Card ${interaction.customId} by ${interaction.user?.id ?? "?"}: interaction expired or already answered.`);
        return;
      }
      const content = truncate(memberMessage(error, { officer }));
      console.warn(`Card ${interaction.customId} by ${interaction.user?.id ?? "?"} failed: ${error?.message ?? error}`);
      try {
        if (interaction.deferred || interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      } catch {}
    }
  }

  /** /gvg link and /gvg unlink: who is meant comes as a user of this server or as an ID, which also reaches people outside it. */
  async function linkReply(sub, interaction, context, options, actor) {
    const given = String(options.user_id ?? "").trim();
    if (Boolean(options.user) === Boolean(given)) throw new Error("Choose either `user` or `user_id`.");
    if (given && !/^[0-9]{17,20}$/.test(given)) throw new Error("`user_id` is the number Discord copies with Copy User ID (17 to 20 digits).");
    const userId = options.user ?? given;
    if (sub === "unlink") {
      await backend.link(actor, userId, null);
      return `Unlinked Discord user ${userId}.`;
    }
    if (Boolean(options.member) === Boolean(options.guest)) throw new Error("Choose the roster `member` they are, or `guest:True` for someone who isn't in the gym.");
    if (options.member) {
      await backend.link(actor, userId, options.member);
      return `Linked Discord user ${userId} to **${playerName(context, options.member)}**.`;
    }
    const user = await interaction.client.users.fetch(userId).catch(() => null);
    if (!user) throw new Error(`Discord has no user with the ID ${userId}.`);
    if (user.bot) throw new Error("A bot can't be a guest.");
    const name = await backend.linkGuest(actor, userId, user.globalName ?? user.username);
    return `Linked **${name}** as a guest. They can now use **Sign in with Discord** on the planner to see it and to make their own builds, gear, teams and rotations.`;
  }

  /** "**Ann · day 1**" and what is left of the tickets. */
  function ticketsText(context, workspace, schedule, memberId, day) {
    const budget = ticketBudget(workspace, memberId, day, schedule);
    const planned = pendingAttempts(workspace, memberId).reduce((sum, { attempt }) => sum + attempt.tickets, 0);
    const lines = [`**${playerName(context, memberId)} · day ${day}**`,
      `🎟️ **${budget.available < 0 ? `${budget.spent} tickets reported, ${budget.received} received` : `${budget.available} of ${budget.received} tickets left`}** · ${planned ? `${planned} planned for open jobs` : "none planned"}`];
    if (budget.available - budget.scheduled < 0) lines.push(`⚠ The jobs up to day ${day} need ${budget.scheduled - budget.available} more tickets than that.`);
    if (budget.total > EVENT_TICKETS) lines.push(`⚠ The plan uses ${budget.total} tickets for the whole event, more than the 30 there are.`);
    return lines.join("\n");
  }

  /** /help and /gvg status: who you are here, and which command does what. Only what this person can use is named. */
  function startCard(context, channelId, userId) {
    const { officer } = context.actor, guest = context.guests?.find((g) => g.userId === userId);
    // A linked guest has a profile of their own, so a memberId alone doesn't make someone a player.
    const memberId = guest ? null : context.actor.memberId;
    const rotationsAndDamage = ["`/rotation` the gym's rotations, move by move; with a `link` from the site, its timeline and grids", "`/compare` how much damage pairs can do"];
    const body = memberId ? [`You are **${playerName(context, memberId)}**${officer ? ", an officer" : ""}. The buttons do the same as the commands.`, "",
      "**Play**", "`/gvg next` your jobs: whose turn it is, what to play, and your builds", "`/gvg run` report a run, from a screenshot or typed", "`/gvg plan` everyone's jobs today", "",
      "**Prepare**", rotationsAndDamage[0], "`/gvg build` `/gvg team` `/gvg gear` your builds, the gym's teams, your gear", rotationsAndDamage[1], "",
      "**When you can play**", "`/gvg schedule` your times, with buttons to add some", "`/gvg online` who's on now",
      ...(officer ? ["", "**Officers**", "`/gvg plan post:True` post the plan (`ping`, `leader_pings`, `ping_online`)", "`/gvg channels` a channel per leader", "`/gvg link` connect a Discord account to a player or guest"] : [])]
      : guest ? [`You are **${guest.name}**, a guest. The gym's plan and reports are only for its members.`, "", ...rotationsAndDamage, "`/datamine when` the next datamine", "", "On the site you can sign in with Discord and make your own builds, teams and rotations."]
        : ["You aren't linked to a player yet, so I don't know which jobs are yours. **Ask an officer to link you**; they use `/gvg link`.", "", "Until then:", ...rotationsAndDamage, "`/datamine when` the next datamine"];
    const answers = jobsButton(config, channelId).length > 0;
    return { content: "", embeds: [card({ title: context.challenge?.name ?? "No Gym Battle chosen yet", body: body.join("\n") })], components: memberId && context.challenge && answers ? startButtons() : [], allowedMentions: { parse: [] } };
  }

  /** Names of the rotations the plan uses, or null when they can't be read; nothing is asked when it uses none. */
  const playNames = async (context, workspace) => { const titles = await playTitles(context, workspace); return titles && rotationNames(titles); };
  async function playTitles(context, workspace) {
    if (!backend.rotationTitles || !workspace.cells.some((c) => c.attempts.some((a) => a.play?.rotation))) return null;
    return backend.rotationTitles(context.challenge.id).catch((error) => { console.warn(`Rotation names unavailable: ${error?.message ?? error}`); return null; });
  }

  /** Which part of the plan is meant: a circuit range without a day is every day (e.g. the C1–C3 opening lineup). */
  function planScope(workspace, options) {
    const ranged = options.from != null || options.to != null, from = options.from ?? 1, to = options.to ?? (options.from != null ? options.from : undefined);
    if (to !== undefined && to < from) throw new Error("`to` must be at least `from`.");
    return { day: ranged && options.day == null ? null : viewDay(workspace, options.day), ranged, from, to };
  }
  /** Writes a part of the plan as text (shared/discord-plan-post.mjs). Teams are their trainers, which fits on a phone. */
  async function planWriter(context, workspace, schedule, { day, ranged, from, to }) {
    const names = await playNames(context, workspace), catalog = await Promise.resolve().then(() => backend.pairCatalog()).catch(() => []);
    return ({ memberLabel, memberIds, leaderSlots, teamNotes }) => buildPlanPost({
      challengeName: context.challenge.name,
      day,
      circuits: ranged ? { from, to } : undefined,
      leaders: (context.challenge.leaders ?? []).map((l) => ({ slot: l.slot, name: l.name, weakness: l.weakness })),
      cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, notes: c.notes, attempts: c.attempts })),
      reports: workspace.reports.map((r) => ({ attemptId: r.attemptId, leaderSlot: r.leader_slot, circuit: r.circuit, status: r.status, cleared: r.cleared })),
      dayOf: (a) => scheduledDay(schedule, a),
      ruleFor: (slot, circuit) => battleRuleText(context.challenge, circuit, slot),
      pairLabel: (id) => shortPair(catalog, id, catalog.find((p) => p.id === id)?.label ?? context.challenge.pairLabels?.[id] ?? id),
      teamNames: context.challenge.teamNames ?? [],
      teamNotes,
      playOf: (a, cell) => whatToDo(context, cell.leaderSlot, a, names),
      memberIds,
      leaderSlots,
      memberLabel,
    });
  }
  /** The plan, only for whoever asked, a page at a time. */
  async function showPlan(interaction, context, options, page = 0) {
    needPlan(context);
    if (context.actor.planPrivate) throw new Error("The plan is private to gym members. If you are one, ask an officer to link you with /gvg link.");
    const workspace = mapWorkspace(context.workspace), schedule = workspaceSchedule(workspace, Date.now(), availabilityOf(context)), scope = planScope(workspace, options), { memberId: me } = context.actor;
    const mine = options.mine ? [resolveMember(context, interaction.user.id)] : undefined, leader = options.leader ? resolveLeaderSlot(context, options.leader) : null;
    const plan = (await planWriter(context, workspace, schedule, scope))({ memberLabel: (id) => (id === me && !mine ? `**${playerName(context, id)} (you)**` : playerName(context, id)), memberIds: mine, leaderSlots: leader === null ? undefined : [leader] });
    const shown = planMessages(plan, { limit: 2000 }), at = Math.min(Math.max(0, page || 0), shown.length - 1);
    // Attempts that availability keeps off every day are on the last one: name them here.
    const noDay = pendingAttempts(workspace)
      .filter(({ cell, attempt: a }) => schedule.days.get(a.id)?.away && schedule.days.get(a.id).source === "auto" && (!mine || mine.includes(a.memberId)) && (leader === null || cell.leader_slot === leader))
      .map(({ cell, attempt: a }) => `${playerName(context, a.memberId)} (${leaderName(context, cell.leader_slot)} C${cell.circuit})`);
    const turn = (to, label, off) => new ButtonBuilder().setCustomId([`${JOBS_PREFIX}page`, options.day ?? "", options.from ?? "", options.to ?? "", leader ?? "", mine ? 1 : 0, to].join(":")).setLabel(label).setStyle(ButtonStyle.Secondary).setDisabled(off);
    const rows = me ? jobsButton(config, interaction.channelId) : [];
    if (shown.length > 1) rows.push(new ActionRowBuilder().addComponents(turn(at - 1, "Previous", at === 0), turn(at + 1, `Next (${at + 1} of ${shown.length})`, at === shown.length - 1)));
    await interaction.editReply({ content: noDay.length ? `⚠ No available day for: ${truncate(noDay.join(", "), 300)}` : "", embeds: shown[at].embeds, components: rows, allowedMentions: { parse: [] } });
  }

  /** /gvg next, and the "My jobs & builds" button on posted plans: tickets, attacks in progress, and the open jobs with builds. */
  async function showJobs(interaction, context, options = {}) {
    needPlan(context);
    const workspace = mapWorkspace(context.workspace);
    const schedule = workspaceSchedule(workspace, Date.now(), availabilityOf(context));
    const memberId = resolveMember(context, interaction.user.id, options.player);
    const day = viewDay(workspace, options.day);
    let head = ticketsText(context, workspace, schedule, memberId, day);
    const own = memberId === context.actor.memberId, timeZone = own ? null : timeZoneOf(context, memberId);
    if (timeZone) {
      const now = Date.now();
      const s = memberStatus({ timezone: timeZone }, entriesOf(context, memberId), now);
      const label = { free: "available", tentative: "maybe available", busy: "away", off: "outside usual hours", unknown: "no schedule set" }[s.status];
      head += `\nNow ${formatClock(zonedParts(now, timeZone).minutes)} their time · ${label}${s.until ? ` until ${formatLocal(s.until, timeZone, now)}` : ""}`;
    }
    const running = workspace.reports.filter((r) => r.memberId === memberId && r.status === "in_progress");
    if (running.length) head += `\n**In progress**\n${running.map((r) => `${leaderName(context, r.leader_slot)} C${r.circuit} · ${r.tickets}t`).join("\n")}`;
    // A job without a day only "doesn't fit" when the player's own jobs need too many tickets; otherwise it waits behind someone else's.
    const overBudget = ticketBudget(workspace, memberId, day, schedule).total > EVENT_TICKETS;
    const titles = await playTitles(context, workspace), names = titles && rotationNames(titles), open = new Set(pendingAttempts(workspace).map((p) => p.attempt.id));
    const grids = await playedBuilds(pendingAttempts(workspace, memberId).map((p) => p.attempt), titles, backend.rotationBuilds).catch((error) => { console.warn(`Rotation grids unavailable: ${error?.message ?? error}`); return new Map(); });
    const teamNames = new Set((context.challenge.teamNames ?? []).map((n) => n.trim().toLowerCase()));
    const list = pendingAttempts(workspace, memberId)
      .sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leader_slot - b.cell.leader_slot || a.index - b.index)
      .map(({ cell, attempt, index }) => {
        const planned = schedule.days.get(attempt.id);
        const onDay = scheduledDay(schedule, attempt);
        return {
          ...jobState(context, workspace, { cell, attempt, index }, open), play: whatToDo(context, cell.leader_slot, attempt, names), hasMoves: Boolean(attempt.play && !attempt.play.ends),
          slot: cell.leader_slot, attempt, leader: leaderName(context, cell.leader_slot), weakness: context.challenge.leaders?.find((l) => l.slot === cell.leader_slot)?.weakness ?? "",
          circuit: cell.circuit, number: index + 1, purpose: attempt.purpose, tickets: attempt.tickets, team: attempt.team ?? [], grids: grids.get(attempt.id) ?? [], labels: context.challenge.pairLabels ?? {},
          rule: battleRuleText(context.challenge, cell.circuit, cell.leader_slot),
          when: onDay ? `day ${onDay}${planned?.away ? " ⚠ not available that day" : ""}` : planned?.reason || overBudget ? describeUnfit(planned) : "no day yet",
          warn: onDay ? Boolean(planned?.away) : Boolean(planned?.reason) || overBudget,
          // A note that only repeats the team's name says nothing the pairs don't.
          notes: [cell.notes, attempt.notes].map((n) => String(n ?? "").replace(/\s+/g, " ").trim()).filter((n) => n && !teamNames.has(n.toLowerCase())),
        };
      })
      // What can be played now comes first; otherwise the plan's order stays.
      .sort((a, b) => Number(b.ready) - Number(a.ready));
    await jobs.reply(interaction, { head, memberSlug: memberId, name: playerName(context, memberId), day, jobs: list, mine: own });
  }

  /** The moves of one of the presser's jobs. */
  async function showMoves(interaction, context, { slot, circuit, attemptId }) {
    const cell = mapWorkspace(context.workspace).cells.find((c) => c.leader_slot === slot && c.circuit === circuit), attempt = cell?.attempts.find((a) => a.id === attemptId);
    if (!attempt?.play || attempt.play.ends) throw new Error("The plan changed. Open /gvg next again.");
    const weakness = context.challenge.leaders.find((l) => l.slot === slot)?.weakness;
    const { messages, components } = await rotations.moves(context, { actor: actorArguments(interaction), play: attempt.play, weakness, title: `${leaderName(context, slot)} C${circuit} ${attempt.purpose}` });
    for (const [i, content] of messages.entries()) {
      const message = { content, components: i === messages.length - 1 ? components : [], allowedMentions: { parse: [] } };
      await (i ? interaction.followUp({ ...message, flags: MessageFlags.Ephemeral }) : interaction.editReply(message));
    }
  }
  /** The build that a job's rotation has for one of its pairs. */
  async function jobGrid(context, attemptId, pairId) {
    const workspace = mapWorkspace(context.workspace);
    for (const cell of workspace.cells) for (const attempt of cell.attempts) if (attempt.id === attemptId) {
      const grid = (await playedBuilds([attempt], await playTitles(context, workspace), backend.rotationBuilds)).get(attemptId).find((b) => b.pairId === pairId);
      if (grid?.gridCellIds?.length) return { grid, job: `${leaderName(context, cell.leader_slot)} C${cell.circuit}` };
    }
    throw new Error("The plan changed. Open /gvg next again.");
  }
  /** A job reported with the form under /gvg next: from here it is a run like any other. */
  async function reportJob(interaction, context, { slot, circuit, attemptId, percent, tickets, note }) {
    await startRun(interaction, context, { options: { leader: String(slot), circuit, attemptId, tickets, notes: note, hp: `${percent.center}/${percent.left}/${percent.right}` } });
  }
  async function showRuns(interaction, context) {
    needPlan(context);
    await interaction.editReply(runsCard(context, resolveMember(context, interaction.user.id)));
  }

  /** /gvg online | timezone | free | busy | tentative | schedule */
  async function availabilityReply(sub, interaction, context, options, actor) {
    const now = Date.now();
    if (sub === "online")
      return formatOnline(context, context.workspace ? mapWorkspace(context.workspace) : null, { now, hours: options.hours ?? 6 });
    const memberId = resolveMember(context, interaction.user.id, options.player);
    const name = playerName(context, memberId);
    const forOther = Boolean(options.player) && options.player !== interaction.user.id;
    const changes = sub !== "schedule" || Boolean(options.remove);
    const isQuery = sub === "timezone" && !options.zone && options.note === undefined;
    if (forOther && changes && !isQuery && !context.actor.officer)
      throw new Error("Only gym officers can change another player's availability.");
    if (sub === "schedule" || isQuery) {
      if (!options.remove) return formatSchedule(context, memberId, name, now);
      const entry = entriesOf(context, memberId).find((e) => e.id === options.remove);
      if (!entry) throw new Error("Pick the entry to remove from the list as you type.");
      await backend.removeScheduleEntry(actor, entry.id);
      context.scheduleEntries = (context.scheduleEntries ?? []).filter((e) => e.id !== entry.id);
      return `${formatSchedule(context, memberId, name, now)}\n\nRemoved: ${describeEntry(entry, timeZoneOf(context, memberId), now, { utc: false })}`;
    }
    if (sub === "timezone") {
      let zone = null;
      if (options.zone) {
        zone = normalizeTimeZone(options.zone);
        if (!zone) throw new Error(`Unknown timezone "${options.zone}". Pick a city from the list, e.g. America/Chicago, Europe/Paris, Australia/Sydney.`);
      }
      const note = options.note === undefined ? null : options.note.trim() === "-" ? "" : options.note.trim();
      const saved = await backend.setAvailability(actor, memberId, zone, note);
      return `Saved **${name}**: timezone **${saved.timezone ?? "not set"}**${saved.timezone ? ` (${formatClock(zonedParts(now, saved.timezone).minutes)} there now)` : ""}${saved.note ? `\nNote: ${saved.note}` : ""}`;
    }
    const timeZone = timeZoneOf(context, memberId);
    const entry = buildEntry(
      { kind: sub, date: options.date, days: options.days, from: options.from, to: options.to, allDay: options.all_day, note: options.note },
      { timeZone, now },
    );
    const id = await backend.addScheduleEntry(actor, memberId, entry, Boolean(options.replace));
    const saved = { ...entry, id, memberId };
    let entries = entriesOf(context, memberId);
    if (options.replace) entries = entries.filter((e) => !(e.kind === sub && !e.startAt && !e.startDate && !e.endDate));
    const s = memberStatus({ timezone: timeZone }, [...entries, saved], now);
    const dated = sub === "free" && (entry.startAt || entry.startDate || entry.endDate);
    return [
      `Added for **${name}**: ${describeEntry(saved, timeZone, now, { utc: false })}`,
      options.replace ? `Replaced the usual ${sub} windows.` : null,
      dated ? "On the day(s) this covers, only these times count: the rest of that day reads as away." : null,
      `Now: ${{ free: "available", tentative: "maybe available", busy: "away", off: "outside usual hours", unknown: "no schedule set" }[s.status]}${s.until ? ` until ${formatLocal(s.until, timeZone, now)}` : ""}. See everything with /gvg schedule.`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  async function startRun(interaction, context, { imageUrl, options, forUserId, messageUrl = null }) {
    needPlan(context);
    const workspace = mapWorkspace(context.workspace);
    // leader: is picked by name (autocomplete sends the slot); typed names and weakness types work too.
    options = { ...options, leader: resolveLeaderSlot(context, options.leader) ?? undefined };
    let extraction;
    let screenshotPath = null;
    if (imageUrl) {
      await interaction.editReply({ content: "Reading the screenshot…", allowedMentions: { parse: [] } });
      const read = await backend.readScreenshot(imageUrl, context.challenge.id);
      screenshotPath = read.file ?? null;
      extraction = read.extraction;
      if (!extraction?.isResultScreen)
        throw new Error("That doesn't look like a Gym Battle results screen (the one with Score Details and the carried-over HP bars).");
    } else {
      if (!options.hp && options.score === undefined && !options.cleared && !options.skipped) {
        await askForRun(interaction, context, workspace, resolveMember(context, interaction.user.id, forUserId), options.leader);
        return;
      }
      const memberId = resolveMember(context, interaction.user.id, forUserId);
      const running = workspace.reports.filter((r) => r.memberId === memberId && r.status === "in_progress");
      // No leader given: the one attack in progress, else the one leader where your plan has a run on the open circuit.
      const open = openLeadersFor(context, workspace, memberId);
      const slot = options.leader ?? (running.length === 1 ? running[0].leader_slot : open.length === 1 ? open[0].slot : null);
      if (!slot)
        throw new Error(
          open.length
            ? `Which leader? You have runs open on ${open.map((o) => `${leaderName(context, o.slot)} C${o.circuit}`).join(", ")}. Add leader:<name>.`
            : "Which leader? Add leader:<name>.",
        );
      const circuits = Array.from({ length: context.challenge.circuitCount ?? workspace.plan.circuit_count ?? 15 }, (_, i) => i + 1);
      const circuit = options.circuit ?? (running.length === 1 && running[0].leader_slot === slot ? running[0].circuit : openCircuit(workspace, slot, circuits));
      if (!circuit) throw new Error("Which circuit? Add circuit:<n>.");
      options = { ...options, leader: slot, circuit };
      extraction = quickExtraction(options, context, slot, circuit);
    }
    const draft = draftRun({
      context, workspace, actorUserId: interaction.user.id, forUserId, interactionId: interaction.id,
      extraction, options, source: imageUrl ? "screenshot" : "quick", screenshotPath,
    });
    draft.messageUrl = messageUrl;
    // The report saves without any of it.
    if (!draft.skipped && backend.rosters) askTeam(draft, await loadRunTeams(backend, context.challenge.id), context, workspace);
    if (draft.cheerMemberId && backend.cheerPairs)
      setCheerPairs(draft, await backend.cheerPairs(actorArguments(interaction), draft.cheerMemberId).catch(() => []));
    if (options.compare) {
      const [templates, history] = await Promise.all([
        backend.teams().catch(() => null),
        // Scores (tentative check) and earlier challenges (fallback); the comparison works without them.
        backend.damageHistory ? backend.damageHistory(context.challenge.id).catch(() => null) : null,
      ]);
      draft.compare = { templates, history };
    }
    drafts.put(draft);
    await interaction.editReply(runCard(draft, context));
  }

  /** /gvg run without a result: the battles the player can play now as buttons, each with the form for its HP. */
  async function askForRun(interaction, context, workspace, memberId, slot = null) {
    const open = memberId !== context.actor.memberId ? [] : openLeadersFor(context, workspace, memberId).filter((o) => !slot || o.slot === slot)
      .flatMap((o) => o.attempts.map(({ cell, attempt, index }) => ({ ...jobState(context, workspace, { cell, attempt, index }), attempt, slot: o.slot, circuit: o.circuit, leader: leaderName(context, o.slot), purpose: attempt.purpose, tickets: attempt.tickets })))
      .sort((a, b) => Number(b.ready) - Number(a.ready)).slice(0, 5);
    const body = [open.length ? "**Press the battle you played** and fill in the HP that is left. Or **upload the results screen**, and everything is read from it." : "**Upload the results screen**, and everything is read from it.",
      "", "Typing works too: `/gvg run` with `leader` and `hp` (% left of center, left and right, such as `41/23/33`), or with `cleared`.",
      "-# Somebody posted their screenshot? Hold or right-click the message, then Apps, then Report GVG run."].join("\n");
    await interaction.editReply({ content: "", embeds: [card({ title: "Report a run", body })], components: [...jobButtons(open), new ActionRowBuilder().addComponents(...reportButtons())], allowedMentions: { parse: [] } });
  }

  /** Buttons under a saved report. They work after a restart, because everything is read again. */
  async function reportComponent(interaction, action, reportId, revision) {
    requireGuildChannel(interaction, config);
    const actor = actorArguments(interaction);
    const find = (context) => {
      const r = mapWorkspace(context.workspace).reports.find((x) => x.id === reportId);
      if (!r) throw new Error("That report isn't in the current Gym Battle any more.");
      if (!context.actor.officer && r.memberId !== context.actor.memberId) throw new Error("Only officers may change another player's report.");
      return r;
    };
    // Discord only takes a form as the first answer, within 3 seconds.
    if (action === "fix") {
      const context = await backend.context(actor, { timeoutMs: 2300 });
      await interaction.showModal(fixModal(context, find(context)));
      return;
    }
    if (action === "moves") {
      const context = await backend.context(actor, { timeoutMs: 2300 });
      await interaction.showModal(movesModal(context, find(context)));
      return;
    }
    if (action === "teamset" && interaction.values?.[0] === OTHER_TEAM) {
      await interaction.showModal(teamModal(`${RUN_PREFIX}teamtyped:${reportId}:${revision}`, null, []));
      return;
    }
    if (action === "share") {
      await interaction.deferReply();
      const context = await backend.context(actor);
      find(context);
      await interaction.editReply(reportCard(context, reportId, { shared: true }));
      return;
    }
    await interaction.deferUpdate();
    const context = await backend.context(actor);
    if (action === "open") reportId = interaction.values?.[0] ?? reportId;
    const r = find(context), change = async (options) => {
      const saved = correctReport(context, mapWorkspace(context.workspace), interaction.user.id, { report: r.id, ...options });
      const next = await backend.report(actor, interaction.id, context.challenge.id, saved.id, saved.revision, saved.report);
      return withReport(context, saved.id, next, saved.report);
    };
    if (action === "open") await interaction.editReply(reportCard(context, r.id));
    else if (action === "team") {
      const known = await loadRunTeams(backend, context.challenge.id), weakness = context.challenge.leaders?.find((l) => l.slot === r.leader_slot)?.weakness ?? "";
      const options = teamOptions({ ...known, rotations: rotationsAgainst(known.rotations, r.leader_slot, weakness) }, { workspace: mapWorkspace(context.workspace), memberId: r.memberId, slot: r.leader_slot, weakness, purpose: r.purpose });
      await interaction.editReply(teamCard(context, r, options, known.catalog));
    } else if (action === "teamset" || action === "teamtyped") {
      const team = action === "teamtyped" ? readTeamModal(interaction.fields, await backend.pairCatalog()) : readTeam(interaction.values?.[0]);
      await interaction.editReply(reportCard(await change({ revision: Number(revision), team }), r.id, { notice: "✅ Team saved. The run counts for it now." }));
    } else if (action === "moved") {
      const rotationText = interaction.fields.getTextInputValue("moves").trim().slice(0, 500) || null;
      await interaction.editReply(reportCard(await change({ revision: Number(revision), rotationText }), r.id, { notice: rotationText ? "✅ Moves saved. An officer can turn them into a rotation on the site." : "Moves removed." }));
    } else if (action === "remove") await interaction.editReply(removeCard(context, r));
    else if (action === "removeok") await interaction.editReply(reportCard(await change({ revision: r.revision, status: "void" }), r.id, { notice: "Removed. It no longer counts." }));
    else {
      const typed = readHpModal(interaction.fields), stats = context.challenge.roundStats ?? [], was = hpPercents(r.hp, stats, r.circuit), exact = hpFromPercent(typed.percent, unitMaxHp(stats, r.circuit));
      // An enemy nobody touched in the form keeps its exact HP; the form only shows it rounded.
      const hp = Object.fromEntries(["center", "left", "right"].map((k) => [k, typed.percent[k] === was[k] ? r.hp[k] : exact[k]]));
      const changed = await change({ revision: Number(revision), ...hp, cleared: Object.values(typed.percent).every((p) => p === 0), tickets: typed.tickets, notes: typed.note });
      await interaction.editReply(reportCard(changed, r.id, { notice: "✅ Fixed." }));
    }
  }
  /** The context with a report as it was just saved, so its card needn't ask again. */
  function withReport(context, id, revision, report) {
    const old = (context.workspace.reports ?? []).filter((r) => r.id !== id), before = (context.workspace.reports ?? []).find((r) => r.id === id);
    const saved = { id, revision, attempt_id: report.attemptId, member_slug: report.memberId, leader_slot: report.leaderSlot, circuit: report.circuit, purpose: report.purpose, tickets: report.tickets, event_day: report.day,
      team: report.team, status: report.status, cleared: report.cleared, hp: report.hp, notes: report.notes, rotation_text: report.rotationText === undefined ? before?.rotation_text ?? null : report.rotationText, updated_at: new Date().toISOString() };
    return { ...context, workspace: { ...context.workspace, reports: [...old, saved] } };
  }

  async function runComponent(interaction) {
    const [, action, token, revision] = interaction.customId.split(":");
    if (REPORT_ACTIONS.includes(action)) {
      await reportComponent(interaction, action, token, revision);
      return;
    }
    const draft = drafts.get(token);
    if (!draft) {
      await interaction.update({ content: "This card expired and nothing was saved. Report the run again.", embeds: [], components: [] });
      return;
    }
    if (draft.actorUserId !== interaction.user.id) {
      await interaction.reply({ content: "Only the person who submitted this run can confirm it.", flags: MessageFlags.Ephemeral });
      return;
    }
    requireGuildChannel(interaction, config);
    const actor = actorArguments(interaction);
    if (action === "cancel") {
      drafts.take(token);
      await interaction.update({ content: "Cancelled. Nothing was saved.", embeds: [], components: [] });
      return;
    }
    if (action === "ownteam" && interaction.values?.[0] === OTHER_TEAM) {
      await interaction.showModal(teamModal(`${RUN_PREFIX}ownteamtyped:${token}`, teamOf(draft), draft.known?.catalog ?? []));
      return;
    }
    const context = await backend.context(actor, action === "details" ? { timeoutMs: 2300 } : undefined);
    if (action === "details") {
      await interaction.showModal(detailsModal(draft, mapWorkspace(context.workspace)));
      return;
    }
    if (action === "attempt") {
      const value = interaction.values?.[0];
      draft.attemptId = value === "unplanned" ? null : value;
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "ownteam" || action === "ownteamtyped") {
      let problem = "";
      // The card stays when a name doesn't fit, so nothing has to be reported again.
      try { draft.team = action === "ownteam" ? readTeam(interaction.values?.[0]) : readTeamModal(interaction.fields, draft.known?.catalog ?? []); draft.rotationId = null; } catch (error) { problem = error.message; }
      const next = runCard(draft, context);
      await interaction.update(problem ? { ...next, content: `⚠ ${truncate(problem, 1500)}\n${next.content}` } : next);
      return;
    }
    if (action === "ownrotation") {
      const value = interaction.values?.[0];
      draft.rotationId = value === NO_TEAM ? null : value;
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "cheerpair") {
      const value = interaction.values?.[0];
      draft.cheerPairId = draft.cheerPairs.some((p) => p.pairId === value) ? value : null;
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "detailed") {
      applyDetails(draft, mapWorkspace(context.workspace), (id) => String(interaction.fields?.getTextInputValue?.(id) ?? ""));
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action !== "confirm") return;
    await interaction.deferUpdate();
    drafts.take(token);
    try {
      const saved = finalizeRun(draft, context);
      const revision = await backend.report(actor, draft.interactionId, context.challenge.id, saved.id, saved.revision, saved.report);
      let evidenceNote = "";
      try {
        await backend.evidence(actor, draft.interactionId, saved.id, saved.evidence);
      } catch {
        evidenceNote = " The screenshot's details couldn't be attached.";
      }
      const tentative = draftTentative(draft, mapWorkspace(context.workspace), context.challenge.roundStats ?? []);
      const note = tentative ? ` It isn't used for team damage: ${tentative.text}.` : "";
      await interaction.editReply(reportCard(withReport(context, saved.id, revision, saved.report), saved.id, { notice: `✅ Saved.${note}${evidenceNote}` }));
    } catch (error) {
      drafts.put(draft);
      throw error;
    }
  }

  /** /samuel, /summon and the summoning circle buttons (circles are new channels, so the channel allowlist doesn't apply there). */
  async function funInteraction(interaction) {
    const button = Boolean(interaction.isButton?.());
    try {
      if (button) {
        if (interaction.guildId !== config.guildId) return;
        await fun.component(interaction, async () => Boolean((await backend.context(actorArguments(interaction))).actor?.officer));
        return;
      }
      requireGuildChannel(interaction, config);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      // Same enabled-integration check as every /gvg command.
      const context = await backend.context(actorArguments(interaction));
      if (interaction.commandName === "samuel") await samuelReply(interaction, context, backend.samuel);
      else await fun.command(interaction);
    } catch (error) {
      const content = truncate(memberMessage(error));
      console.warn(`${button ? "Summoning circle button" : `/${interaction.commandName}`} by ${interaction.user?.id ?? "?"} failed: ${error?.message ?? error}`);
      try {
        if (interaction.deferred || interaction.replied) await interaction.editReply({ content, allowedMentions: { parse: [] } });
        else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      } catch {}
    }
  }

  return async (interaction) => {
    if ((interaction.isButton?.() && interaction.customId?.startsWith(SUMMON_PREFIX)) || (interaction.isChatInputCommand?.() && FUN_COMMANDS.includes(interaction.commandName))) {
      await funInteraction(interaction);
      return;
    }
    if (isComponent(interaction) && CARD_ID.test(interaction.customId ?? "")) {
      await cardComponent(interaction);
      return;
    }
    if ((interaction.isButton?.() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.()) && interaction.customId?.startsWith(RUN_PREFIX)) {
      try {
        await runComponent(interaction);
      } catch (error) {
        const content = truncate(error.code === "PT409" ? "This report or the plan changed meanwhile. Open it again and retry." : memberMessage(error, { fallback: "Saving the run failed. Please try again." }));
        console.warn(`Report button ${interaction.customId} by ${interaction.user?.id ?? "?"} failed: ${error?.message ?? error}`);
        try {
          if (interaction.deferred || interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
          else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        } catch {}
      }
      return;
    }
    if (interaction.isMessageContextMenuCommand?.() && interaction.commandName === RUN_MENU_NAME) {
      try {
        requireGuildChannel(interaction, config);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const message = interaction.targetMessage;
        const image = [...(message?.attachments?.values?.() ?? [])].find((a) => String(a.contentType ?? "").startsWith("image/"));
        if (!image) throw new Error("That message has no screenshot attached.");
        if (message.author?.bot) throw new Error("Use this on a player's screenshot, not a bot message.");
        const context = await backend.context(actorArguments(interaction));
        await startRun(interaction, context, { imageUrl: image.url, options: {}, forUserId: message.author?.id, messageUrl: message.url ?? null });
      } catch (error) {
        const content = truncate(memberMessage(error, { fallback: "Reading the screenshot failed. Please try again." }));
        console.warn(`${RUN_MENU_NAME} by ${interaction.user?.id ?? "?"} failed: ${error?.message ?? error}`);
        try {
          if (interaction.deferred || interaction.replied) await interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });
          else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        } catch {}
      }
      return;
    }
    if (
      !["gvg", HELP_COMMAND, DATAMINE_COMMAND, COMPARE_COMMAND, ROTATION_COMMAND].includes(interaction.commandName) ||
      (!interaction.isChatInputCommand() && !interaction.isAutocomplete())
    )
      return;
    let officer = false;
    try {
      requireGuildChannel(interaction, config);
      const actor = actorArguments(interaction);
      if (interaction.isAutocomplete()) {
        const context = await backend.context(actor, { timeoutMs: 1800 });
        const focus = interaction.options.getFocused(true);
        const options = interactionOptions(interaction);
        const query = String(focus.value).toLowerCase();
        let values = [];
        if (interaction.commandName === COMPARE_COMMAND) values = await compare.autocomplete(focus);
        const autoSub = interaction.options.getSubcommand?.(false) ?? "";
        if (autoSub === "build" && focus.name === "pair") values = await builds.autocomplete(interaction, context, focus, options);
        if (autoSub === "team" && focus.name === "pair") values = pairChoices(await backend.pairCatalog(), [], focus.value);
        if (autoSub === "team" && focus.name === "alternates") values = pairListChoices(await backend.pairCatalog(), focus.value);
        if (autoSub === "team" && focus.name === "team") values = await teams.autocomplete(interaction, context, focus);
        if (autoSub === "gear" && focus.name !== "member") values = await gear.autocomplete(interaction, context, focus, options);
        if (focus.name === "member" && context.actor.officer)
          values = context.members
            .filter(
              (m) =>
                m.active && `${m.name} ${m.id}`.toLowerCase().includes(query),
            )
            .map((m) => ({ name: m.name, value: m.id }));
        if (focus.name === "user_id" && context.actor.officer)
          values = (context.guests ?? [])
            .filter((g) => g.userId && `${g.name} ${g.userId}`.toLowerCase().includes(query))
            .map((g) => ({ name: `${g.name} (guest)`, value: g.userId }));
        if (focus.name === "leader") {
          const memberId = resolveMember(context, interaction.user.id, options.player);
          values = leaderChoices(context, mapWorkspace(context.workspace), memberId, query);
        }
        if (focus.name === "zone") values = timeZoneChoices(focus.value);
        if (focus.name === "cheer") values = cheerChoices(context, focus.value);
        if (focus.name === "members" && context.actor.officer) values = memberListChoices(context, focus.value);
        if (focus.name === "remove") {
          const memberId = resolveMember(context, interaction.user.id, options.player);
          values = entryChoices(context, memberId, query);
        }
        await interaction.respond(
          values
            .slice(0, 25)
            .map((v) => ({ ...v, name: v.name.slice(0, 100) })),
        );
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const context = await backend.context(actor);
      officer = Boolean(context.actor?.officer);
      const options = interactionOptions(interaction);
      if (interaction.commandName === DATAMINE_COMMAND) {
        await datamine.command(interaction, context, options);
        return;
      }
      if (interaction.commandName === COMPARE_COMMAND) {
        await compare.command(interaction, options);
        return;
      }
      if (interaction.commandName === ROTATION_COMMAND) {
        await rotations.command(interaction, context, actor, options);
        return;
      }
      const sub = interaction.commandName === HELP_COMMAND ? "status" : interaction.options.getSubcommand();
      if (sub === "build") {
        await builds.command(interaction, context, options, actor);
        return;
      }
      if (sub === "team") {
        await teams.command(interaction, context, options, actor);
        return;
      }
      if (sub === "gear") {
        await gear.command(interaction, context, options, actor);
        return;
      }
      if (sub === "run") {
        const shot = options.screenshot;
        if (shot && !String(shot.contentType ?? "").startsWith("image/"))
          throw new Error("The screenshot must be an image.");
        await startRun(interaction, context, { imageUrl: shot?.url ?? null, options, forUserId: options.player });
        return;
      }
      if (sub === "ping") {
        const userId = options.user;
        if (typeof userId !== "string" || !/^[0-9]{17,20}$/.test(userId))
          throw new Error("Choose a Discord user to ping.");
        // Finish the private deferred response first so the follow-up is a new
        // public message instead of inheriting the deferred reply's privacy.
        await interaction.editReply({
          content: "Sending bonk…",
          allowedMentions: { parse: [] },
        });
        await interaction.followUp({
          content: `<@${userId}> *head smash* stop slacking`,
          flags: 0,
          allowedMentions: { parse: [], users: [userId] },
        });
        await interaction.editReply({
          content: "Bonk sent.",
          allowedMentions: { parse: [] },
        });
        return;
      }
      if (sub === "pineapple") {
        await postPublicly(interaction, PINEAPPLE_MESSAGE, "🍍");
        return;
      }
      if (sub === "purpose") {
        const memberId = resolveMember(context, interaction.user.id);
        const purpose = await backend.purposes.get(memberId);
        if (!purpose) {
          await interaction.editReply({ content: "You don't have a purpose yet. Ask an officer.", allowedMentions: { parse: [] } });
          return;
        }
        // Public, like /gvg ping: finish the private deferred reply, then post.
        await interaction.editReply({ content: "Revealing your purpose…", allowedMentions: { parse: [] } });
        await interaction.followUp({
          content: `**${playerName(context, memberId)}**, your purpose:${purpose.text ? `\n${purpose.text}` : ""}`,
          files: purpose.image ? [{ attachment: purpose.image, name: `purpose${purpose.imageName.slice(purpose.imageName.lastIndexOf("."))}` }] : [],
          flags: 0,
          allowedMentions: { parse: [] },
        });
        await interaction.editReply({ content: "Purpose revealed.", allowedMentions: { parse: [] } });
        return;
      }
      if (sub === "set_purpose") {
        if (!context.actor.officer) throw new Error("Only gym officers can set purposes.");
        const image = options.image;
        if (image && !String(image.contentType ?? "").startsWith("image/")) throw new Error("The purpose must be an image.");
        if (!options.clear && !image && !options.text) throw new Error("Attach an image, add text, or set clear:true.");
        const ids = resolveMembers(context, options.members);
        const count = await backend.purposes.set(ids, { imageUrl: image?.url ?? null, text: options.text ?? "", clear: Boolean(options.clear), setBy: interaction.user.id });
        const names = ids.map((id) => playerName(context, id));
        const who = names.length > 12 ? `${count} players` : names.join(", ");
        await interaction.editReply({
          content: options.clear ? `Cleared the purpose of ${who}.` : `Set the purpose of ${who}${image ? " (with image)" : ""}. They can see it with /gvg purpose.`,
          allowedMentions: { parse: [] },
        });
        return;
      }
      if (sub === "correct") {
        const receipt = await backend.receipt(actor, interaction.id);
        if (receipt) {
          await interaction.editReply({
            content: `This Discord interaction was already saved as report \`${receipt.reportId}\`, revision **${receipt.revision}**. No tickets were spent twice. Later corrections may have changed the current report.`,
            allowedMentions: { parse: [] },
          });
          return;
        }
      }
      if (sub === "status") {
        await interaction.editReply(startCard(context, interaction.channelId, interaction.user.id));
        return;
      }
      let reply;
      if (sub === "link" || sub === "unlink") {
        if (!context.actor.officer)
          throw new Error(
            "Only gym officers may link or unlink roster identities.",
          );
        reply = await linkReply(sub, interaction, context, options, actor);
      } else if (AVAILABILITY_COMMANDS.includes(sub)) {
        reply = await availabilityReply(sub, interaction, context, options, actor);
      } else {
        needPlan(context);
        const workspace = mapWorkspace(context.workspace);
        const schedule = workspaceSchedule(workspace, Date.now(), availabilityOf(context));
        if (sub === "tickets" || sub === "next") {
          if (sub === "next") {
            await showJobs(interaction, context, options);
            return;
          }
          const memberId = resolveMember(context, interaction.user.id, options.player);
          reply = ticketsText(context, workspace, schedule, memberId, viewDay(workspace, options.day));
        } else if (sub === "plan") {
          const { day, ranged, from, to } = planScope(workspace, options);
          // channel: post into a (new) channel under the challenge's gvg category instead of here.
          const target = options.channel ? channelName(options.channel) : null;
          // leader_pings: post the plan without mentions; ping each player in their leader's channel
          // with that leader's assignments (channel access is updated first, like /gvg channels).
          const leaderPings = Boolean(options.leader_pings);
          // leader_channels: post each leader's assignments in its channel without mentions; the full
          // plan is posted too only with post:/channel:.
          const leaderChannels = leaderPings || Boolean(options.leader_channels);
          const post = Boolean(options.post) || Boolean(target) || leaderPings;
          const publish = post || leaderChannels;
          // ping_online: mention only players who are on now; queue the rest for their next online window.
          const pingOnline = Boolean(options.ping_online);
          const ping = Boolean(options.ping) || pingOnline || leaderPings;
          if ((publish || ping) && !context.actor.officer)
            throw new Error("Only gym officers may post the plan publicly. Leave post/ping/channel/leader_pings/leader_channels off for a private preview.");
          if (leaderChannels && !interaction.guild) throw new Error("Run this inside the gym's server.");
          if (ping && !post) throw new Error("Set post:true (or channel:) to ping players.");
          if (options.mine && publish) throw new Error("mine:true is a private view; leave post/channel/ping/leader_channels off.");
          if (!publish) {
            await showPlan(interaction, context, options);
            return;
          }
          // leader: only that leader's battles (and, with leader_pings, only its channel).
          const onlyLeader = options.leader ? resolveLeaderSlot(context, options.leader) : null;
          const userFor = new Map(context.links.map((l) => [l.memberId, l.userId]));
          const now = Date.now();
          const write = await planWriter(context, workspace, schedule, { day, ranged, from, to });
          const postFor = (memberLabel, memberIds, leaderSlots = onlyLeader === null ? undefined : [onlyLeader], teamNotes = undefined) => write({ memberLabel, memberIds, leaderSlots, teamNotes });
          const plain = (id) => playerName(context, id);
          const assignees = postFor(plain).memberIds;
          const timing = pingOnline
            ? planPings(context, assignees.filter((id) => userFor.has(id)), { now, deadline: day === null ? null : eventDayEnd(workspace, day) })
            : null;
          const pingNow = new Set(timing ? timing.now.map((p) => p.memberId) : ping ? assignees : []);
          const mention = (id) => (pingNow.has(id) && userFor.has(id) ? `<@${userFor.get(id)}>` : playerName(context, id));
          // With leader_pings the main post names players; the mentions go to the leader channels.
          const plan = postFor(leaderPings ? plain : mention);
          const linkedUsers = (ids) => [...new Set(ids.filter((id) => pingNow.has(id)).map((id) => userFor.get(id)).filter(Boolean))].slice(0, 100);
          const users = leaderPings ? [] : linkedUsers([...pingNow]);
          const messages = planMessages(plan, { users });
          await interaction.editReply({ content: "Posting plan…", allowedMentions: { parse: [] } });
          // Leader channel posts add each attempt's saved-team notes (order, sync timing…).
          // Without the team library the posts still go out, just without team notes.
          const templates = leaderChannels ? await Promise.resolve().then(() => backend.teams()).catch(() => []) ?? [] : [];
          const noteOf = (a) => teamNoteFor(a, templates);
          // The last message of each post carries a button that shows whoever presses it their own jobs, privately.
          const jobsRow = (channelId, last) => { const components = last ? jobsButton(config, channelId) : []; return components.length ? { components } : {}; };
          // Leader channels first: if Discord refuses (permissions), nothing is posted half-way.
          const sync = leaderChannels
            ? await syncLeaderChannels({
                guild: interaction.guild, botId: interaction.client.user.id, config, context, workspace,
                categoryName: categoryNameFor(context.challenge), apply: true,
              })
            : null;
          let where = "";
          let postedIn = post ? interaction.channelId : null;
          if (target) {
            const category = categoryNameFor(context.challenge);
            const { channel, created } = await ensurePlanChannel({ guild: interaction.guild, categoryName: category, name: target });
            for (const [i, message] of messages.entries()) await channel.send({ ...message, ...jobsRow(channel.id, i === messages.length - 1), allowedMentions: { parse: [], users } });
            where = ` in ${created ? "new channel " : ""}<#${channel.id}> (${category})`;
            postedIn = channel.id;
          } else if (post)
            for (const [i, message] of messages.entries())
              await interaction.followUp({ ...message, ...jobsRow(interaction.channelId, i === messages.length - 1), flags: 0, allowedMentions: { parse: [], users } });
          // Each leader channel gets that leader's assignments, mentioning its players.
          const leaderPosts = [];
          for (const l of sync?.leaders ?? []) {
            if (!l.channel || (onlyLeader !== null && l.slot !== onlyLeader)) continue;
            const lp = postFor(mention, undefined, [l.slot], noteOf);
            if (!lp.attemptCount && !lp.stalledCount) continue;
            const pinged = linkedUsers(lp.memberIds);
            const intro = `📣 **Assignments on ${leaderName(context, l.slot)}**${pinged.length ? ` for ${pinged.map((u) => `<@${u}>`).join(" ")}` : ""}${postedIn ? ` · full plan in <#${postedIn}>` : ""} · report with the button or /gvg run`;
            const messages = planMessages(lp, { intro: truncate(intro) });
            for (const [i, message] of messages.entries()) await l.channel.send({ ...message, ...jobsRow(l.channel.id, i === messages.length - 1), allowedMentions: { parse: [], users: pinged } });
            leaderPosts.push({ slot: l.slot, channelId: l.channel.id, pinged: pinged.length });
          }
          let queued = "";
          if (timing) {
            // Later pings go where this post pinged: the player's leader channels with leader_pings, else the plan channel.
            const rows = timing.later.flatMap(({ memberId, at }) => {
              const targets = leaderPings
                ? leaderPosts.map((p) => ({ channelId: p.channelId, own: postFor(plain, [memberId], [p.slot], noteOf) })).filter((t) => t.own.attemptCount)
                : [{ channelId: postedIn, own: postFor(plain, [memberId]) }];
              return targets.map(({ channelId, own }) => ({
                guild_id: interaction.guildId,
                channel_id: channelId,
                challenge_id: context.challenge.id,
                member_slug: memberId,
                discord_user_id: userFor.get(memberId),
                due_at: new Date(at).toISOString(),
                content: truncate(`⏰ <@${userFor.get(memberId)}> you're usually on now. Your jobs:\n${own.chunks.join("\n")}`),
                attempt_ids: own.attemptIds,
                created_by: interaction.user.id,
              }));
            });
            await backend.schedulePings(rows, { guild_id: interaction.guildId, challenge_id: context.challenge.id, member_slugs: [...timing.now, ...timing.later].map((p) => p.memberId) });
            if (timing.later.length) queued = `\nScheduled pings: ${timing.later
              .sort((a, b) => a.at - b.at)
              .map((p) => `${playerName(context, p.memberId)} <t:${Math.floor(p.at / 1000)}:R>${p.tentative ? " (maybe on)" : ""}`)
              .join(", ")}. They're skipped if those attempts are reported first.`;
          }
          const unlinked = ping ? plan.memberIds.filter((id) => !userFor.has(id)).map((id) => playerName(context, id)) : [];
          const pingedCount = leaderPings ? linkedUsers(plan.memberIds).length : users.length;
          const leaderWhere = ` ${leaderPosts.length} leader channel${leaderPosts.length === 1 ? "" : "s"} (${leaderPosts.map((p) => `<#${p.channelId}>`).join(" ") || "none had assignments"})`;
          const pingWhere = leaderPings ? ` in${leaderWhere}` : "";
          if (!post) where = ` to${leaderWhere}, without pings`;
          reply = `Posted the ${[onlyLeader !== null ? leaderName(context, onlyLeader) : "", day !== null ? `day ${day}` : "", ranged ? (to === undefined ? `C${from}+` : from === to ? `C${from}` : `C${from}–C${to}`) : ""].filter(Boolean).join(" ")} plan${where} (${plan.attemptCount} attempts, ${plan.tickets} tickets)${post && leaderChannels && !leaderPings ? `, and each leader's part to${leaderWhere} without pings` : ""}${ping ? `, pinging ${pingedCount} linked player${pingedCount === 1 ? "" : "s"}${pingOnline ? " now" : ""}${pingWhere}` : ""}.${queued}`;
          if (sync) {
            const access = sync.leaders.filter((l) => l.added.length || l.removed.length || l.action === "create")
              .map((l) => `#${l.name}${l.action === "create" ? " (created)" : ""}${l.added.length ? ` +${l.added.map((u) => `<@${u}>`).join(" +")}` : ""}${l.removed.length ? ` −${l.removed.map((u) => `<@${u}>`).join(" −")}` : ""}`);
            reply += `\nLeader channel access ${access.length ? `updated: ${access.join(" · ")}` : "already up to date"}.`;
          }
          if (unlinked.length) reply += `\nNot linked, so not pinged: ${unlinked.join(", ")}. Use /gvg link.`;
        } else if (sub === "channels") {
          if (!context.actor.officer) throw new Error("Only gym officers may create or update planning channels.");
          if (!interaction.guild) throw new Error("Run this inside the gym's server.");
          const apply = Boolean(options.apply);
          const result = await syncLeaderChannels({
            guild: interaction.guild, botId: interaction.client.user.id, config, context, workspace,
            categoryName: categoryNameFor(context.challenge, options.category), apply,
          });
          reply = describeSync(result, (id) => `<@${id}>`, apply);
        } else {
          const submission = correctReport(context, workspace, interaction.user.id, options);
          const revision = await backend.report(
            actor,
            interaction.id,
            context.challenge.id,
            submission.id,
            submission.revision,
            submission.report,
          );
          await interaction.editReply(reportCard(withReport(context, submission.id, revision, submission.report), submission.id, { notice: `✅ Saved as revision ${revision}.` }));
          return;
        }
      }
      // Answers to read are cards; a line that something was done stays a plain message.
      const reads = ["tickets", ...AVAILABILITY_COMMANDS].includes(sub);
      const own = sub === "schedule" && context.actor.memberId && resolveMember(context, interaction.user.id, options.player) === context.actor.memberId && jobsButton(config, interaction.channelId).length;
      await interaction.editReply(reads ? { ...textCard(reply, COLORS.info), ...(own ? { components: scheduleButtons(context, context.actor.memberId) } : {}) } : { content: truncate(reply), allowedMentions: { parse: [] } });
    } catch (error) {
      const message =
        error.code === "PT409"
          ? "The plan/report changed. Check /gvg next or the report's latest revision, then try again."
          : memberMessage(error, { officer });
      let sub = "";
      try {
        sub = interaction.options?.getSubcommand?.(false) ?? "";
      } catch {}
      console.warn(`/${interaction.commandName ?? "?"}${sub ? ` ${sub}` : ""} by ${interaction.user?.id ?? "?"} failed: ${error?.message ?? error}`);
      if (interaction.isAutocomplete()) {
        try {
          await interaction.respond([]);
        } catch {}
        return;
      }
      const payload = {
        content: truncate(message),
        allowedMentions: { parse: [] },
      };
      try {
        if (interaction.deferred || interaction.replied)
          await interaction.editReply(payload);
        else
          await interaction.reply({
            ...payload,
            flags: MessageFlags.Ephemeral,
          });
      } catch {}
    }
  };
}
