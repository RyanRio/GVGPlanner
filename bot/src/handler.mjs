import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import {
  correctReport,
  dayFor,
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
import { interactionOptions, RUN_MENU_NAME } from "./commands.mjs";
import { cheerChoices, comparisonLines, createDraftStore, draftRun, draftSetupBefore, draftTentative, finalizeRun, leaderChoices, openCircuit, openLeadersFor, quickExtraction, resolveLeaderSlot, setCheerPairs } from "./run.mjs";
import { describeUnfit } from "../../shared/attempt-schedule.mjs";
import { describeRun } from "../../shared/run-result.mjs";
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
import { createJobsFlow, JOBS_PREFIX, jobsButton, teamNoteFor } from "./jobs.mjs";
import { createTeamFlow } from "./teams.mjs";
import { createGearFlow } from "./gear.mjs";
import { createDatamineFlow, DATAMINE_COMMAND } from "./datamine.mjs";
import { COMPARE_COMMAND, createCompareFlow } from "./compare.mjs";
import { createRotationFlow, ROTATION_COMMAND, ROTATION_PREFIX } from "./rotations.mjs";
import { pairChoices, pairListChoices } from "./pairs.mjs";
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
const RUN_PREFIX = "gvgrun:";

/** Confirm card for a run draft: summary, which attempt it completes, warnings, buttons. */
export function runCard(draft, context) {
  const leader = context.challenge.leaders.find((l) => l.slot === draft.run.leaderSlot);
  const choice = draft.choices.find((c) => c.id === draft.attemptId);
  const tentative = draftTentative(draft, mapWorkspace(context.workspace), context.challenge.roundStats ?? []);
  const lines = [
    "**Check this run — not saved yet**",
    `${playerName(context, draft.memberId)} · day ${draft.day}`,
    draft.skipped
      ? `${leader?.name ?? "Leader"} · C${draft.run.circuit} · SKIPPED (0 tickets)`
      : describeRun(draft.run, leader?.name) + (draft.cheer ? ` · cheered by ${draft.cheer}` : ""),
    choice
      ? `${draft.skipped ? "Skips" : "Completes"}: ${leader?.name ?? "Leader"} C${draft.run.circuit} ${choice.label}`
      : draft.lineup
        ? `Opening lineup (${draft.lineup}): saves as group work and counts toward your planned lineup runs.`
        : `No matching planned attempt: saves as an unplanned ${draft.purpose ?? "attack"}.`,
    ...(draft.skipped ? [] : runContextLines(draft, context)),
    ...draft.run.warnings.map((w) => `⚠ ${w}`),
    // With compare:, the comparison lines carry the tentative note.
    ...(!draft.compare && tentative ? [`⚠ Tentative (${tentative.text}): saved and shown, but not used for team damage.`] : []),
    ...(draft.compare ? comparisonLines(draft, context, mapWorkspace(context.workspace), draft.compare.templates, draft.compare.history) : []),
  ];
  if (draft.screenshotPath) lines.push("Screenshot saved on the bot host with this report.");
  const rows = [];
  if (draft.choices.length) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`${RUN_PREFIX}attempt:${draft.token}`)
      .setPlaceholder("Which attempt was this?")
      .addOptions([
        ...draft.choices.slice(0, 24).map((c) => ({ label: c.label.slice(0, 100), value: c.id, default: c.id === draft.attemptId })),
        ...(draft.skipped ? [] : [{ label: `Unplanned ${draft.purpose ?? "attack"}`, value: "unplanned", default: !draft.attemptId }]),
      ]);
    rows.push(new ActionRowBuilder().addComponents(select));
  }
  if (!draft.skipped && draft.cheerPairs?.length > 1)
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${RUN_PREFIX}cheerpair:${draft.token}`)
          .setPlaceholder("Which pair cheered?")
          .addOptions([
            ...draft.cheerPairs.map((p) => ({ label: String(p.label ?? p.pairId).slice(0, 100), value: p.pairId, default: p.pairId === draft.cheerPairId })),
            { label: "Pair unknown", value: "unknown", default: !draft.cheerPairId },
          ]),
      ),
    );
  const buttons = [
    new ButtonBuilder().setCustomId(`${RUN_PREFIX}confirm:${draft.token}`).setLabel("Confirm & save").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`${RUN_PREFIX}cancel:${draft.token}`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
  ];
  if (!draft.skipped)
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`${RUN_PREFIX}setup:${draft.token}`)
        .setLabel(draftSetupBefore(draft, mapWorkspace(context.workspace)) ? "Setup before: yes" : "Setup before: no")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${RUN_PREFIX}rotation:${draft.token}`).setLabel(draft.rotationText ? "Edit rotation" : "Add rotation").setStyle(ButtonStyle.Secondary),
    );
  rows.push(new ActionRowBuilder().addComponents(...buttons));
  return { content: truncate(lines.join("\n")), components: rows, allowedMentions: { parse: [] } };
}

/** Card lines for the run context saved with the report: setup before, cheer, rotation. */
function runContextLines(draft, context) {
  const setup = draftSetupBefore(draft, mapWorkspace(context.workspace));
  const how = draft.setupOverride === null || draft.setupOverride === undefined ? " (from this battle's reports)" : " (set by you)";
  const lines = [`Setup before this run: **${setup ? "yes" : "no"}**${how}`];
  if (draft.cheerMemberId) {
    const pair = draft.cheerPairs?.find((p) => p.pairId === draft.cheerPairId);
    lines.push(`Cheer: ${playerName(context, draft.cheerMemberId)} · ${pair ? pair.label ?? pair.pairId : draft.cheerPairs?.length ? "pick the pair below" : "pair unknown"}`);
  }
  const rotation = draft.rotationText && draft.rotationText.length > 200 ? `${draft.rotationText.slice(0, 199)}…` : draft.rotationText;
  lines.push(rotation ? `Rotation: ${rotation}` : "Rotation: not given (optional)");
  return lines;
}

/** Modal for the optional rotation text. */
export function rotationModal(draft) {
  return new ModalBuilder()
    .setCustomId(`${RUN_PREFIX}rotationtext:${draft.token}`)
    .setTitle("Rotation used (optional)")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("rotation")
          .setLabel("Moves in order, or the saved rotation's name")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(500)
          .setValue(draft.rotationText ?? ""),
      ),
    );
}

/** Card components of /gvg build, /gvg team, /gvg gear, /gvg next and /rotation: `gvgb<version>:`, `gvgt…`, `gvgg…`, `gvgj…`, `gvgr…` custom ids. */
const CARD_ID = /^gvg[btgjr]\d+:/;
const isComponent = (i) => Boolean(i.isButton?.() || i.isStringSelectMenu?.() || i.isUserSelectMenu?.() || i.isModalSubmit?.());

export function createHandler(config, backend, drafts = createDraftStore(), { battle = createBattleData(config), fun = createFun() } = {}) {
  const gear = createGearFlow({ backend, battle });
  const builds = createBuildFlow({ backend, battle, gear, gridActivity: Boolean(config.gridActivity) });
  const teams = createTeamFlow({ backend, gear, battle });
  const jobs = createJobsFlow({ backend, battle, builds, show: showJobs });
  const datamine = createDatamineFlow({ backend, config });
  const compare = createCompareFlow(backend);
  const rotations = createRotationFlow(backend);

  /** A click/select/modal on a build or team card. Each one reloads what it shows; errors go privately to the clicker. */
  async function cardComponent(interaction) {
    const flow = interaction.customId.startsWith("gvgb1:") ? builds : interaction.customId.startsWith("gvgt1:") ? teams
      : interaction.customId.startsWith("gvgg1:") ? gear
        : interaction.customId.startsWith(JOBS_PREFIX) ? jobs
          : interaction.customId.startsWith(ROTATION_PREFIX) ? rotations : null;
    try {
      if (!flow) throw new Error("This card is from an older version of the bot. Run the command again.");
      requireGuildChannel(interaction, config);
      const actor = actorArguments(interaction);
      let context = null;
      await flow.component(interaction, { actor, context: async () => (context ??= await backend.context(actor)) });
    } catch (error) {
      if (error?.code === 10062 || error?.code === 40060) {
        console.warn(`Card ${interaction.customId} by ${interaction.user?.id ?? "?"}: interaction expired or already answered.`);
        return;
      }
      const content = truncate(error?.message || "That didn't work.");
      console.warn(`Card ${interaction.customId} by ${interaction.user?.id ?? "?"} failed: ${content}`);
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

  function ticketsText(context, workspace, schedule, memberId, day) {
    const budget = ticketBudget(workspace, memberId, day, schedule);
    let reply = `**${playerName(context, memberId)} — day ${day}**\nReceived ${budget.received} · spent ${budget.spent} · available ${budget.available}\nPending by this day ${budget.scheduled} · unscheduled ${budget.unscheduled} · event committed ${budget.total}/30`;
    if (budget.available - budget.scheduled < 0) reply += "\n⚠ Scheduled work exceeds available tickets.";
    if (budget.total > 30) reply += "\n⚠ Event commitments exceed 30 tickets.";
    return reply;
  }

  /** /gvg next, and the "My jobs & builds" button on posted plans: tickets, attacks in progress, and the open jobs with builds. */
  async function showJobs(interaction, context, options = {}) {
    if (!context.challenge || !context.workspace) throw new Error("Choose a current challenge in the planner first.");
    const workspace = mapWorkspace(context.workspace);
    const schedule = workspaceSchedule(workspace, Date.now(), availabilityOf(context));
    const memberId = resolveMember(context, interaction.user.id, options.player);
    const day = viewDay(workspace, options.day);
    let head = ticketsText(context, workspace, schedule, memberId, day);
    const timeZone = timeZoneOf(context, memberId);
    if (timeZone) {
      const now = Date.now();
      const s = memberStatus({ timezone: timeZone }, entriesOf(context, memberId), now);
      const label = { free: "available", tentative: "maybe available", busy: "away", off: "outside usual hours", unknown: "no schedule set" }[s.status];
      head += `\nNow ${formatClock(zonedParts(now, timeZone).minutes)} their time · ${label}${s.until ? ` until ${formatLocal(s.until, timeZone, now)}` : ""}`;
    }
    const running = workspace.reports.filter((r) => r.memberId === memberId && r.status === "in_progress");
    if (running.length) head += `\n**In progress**\n${running.map((r) => `${leaderName(context, r.leader_slot)} C${r.circuit} · ${r.tickets}t`).join("\n")}`;
    const teamNames = new Set((context.challenge.teamNames ?? []).map((n) => n.trim().toLowerCase()));
    const list = pendingAttempts(workspace, memberId)
      .sort((a, b) => a.cell.circuit - b.cell.circuit || a.cell.leader_slot - b.cell.leader_slot || a.index - b.index)
      .map(({ cell, attempt, index }) => {
        const planned = schedule.days.get(attempt.id);
        const onDay = scheduledDay(schedule, attempt);
        return {
          attempt, leader: leaderName(context, cell.leader_slot), weakness: context.challenge.leaders?.find((l) => l.slot === cell.leader_slot)?.weakness ?? "",
          circuit: cell.circuit, number: index + 1, purpose: attempt.purpose, tickets: attempt.tickets, team: attempt.team ?? [],
          rule: battleRuleText(context.challenge, cell.circuit, cell.leader_slot),
          when: onDay ? `day ${onDay}${planned?.away ? " ⚠ not available that day" : ""}` : describeUnfit(planned),
          warn: !onDay || Boolean(planned?.away),
          // A note that only repeats the team's name says nothing the pairs don't.
          notes: [cell.notes, attempt.notes].map((n) => String(n ?? "").replace(/\s+/g, " ").trim()).filter((n) => n && !teamNames.has(n.toLowerCase())),
        };
      });
    await jobs.reply(interaction, { head, memberSlug: memberId, name: playerName(context, memberId), day, jobs: list });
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
      return `Removed: ${describeEntry(entry, timeZoneOf(context, memberId), now)}\n\n${formatSchedule(context, memberId, name, now)}`;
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
      `Added for **${name}**: ${describeEntry(saved, timeZone, now)}`,
      options.replace ? `Replaced the usual ${sub} windows.` : null,
      dated ? "On the day(s) this covers, only dated free windows count — anything else that day reads as unavailable." : null,
      `Now: ${{ free: "available", tentative: "maybe available", busy: "away", off: "outside usual hours", unknown: "no schedule set" }[s.status]}${s.until ? ` until ${formatLocal(s.until, timeZone, now)}` : ""}. See everything with /gvg schedule.`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  async function startRun(interaction, context, { imageUrl, options, forUserId, messageUrl = null }) {
    if (!context.challenge || !context.workspace)
      throw new Error("Choose a current challenge in the planner first.");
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
      if (!options.hp && options.score === undefined && !options.cleared && !options.skipped)
        throw new Error("Attach a screenshot, or give hp:41/23/33 (center/left/right %), cleared:true or skipped:true.");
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

  async function runComponent(interaction) {
    const [, action, token] = interaction.customId.split(":");
    const draft = drafts.get(token);
    if (!draft) {
      await interaction.update({ content: "This run card expired. Submit the run again.", components: [] });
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
      await interaction.update({ content: "Cancelled. Nothing was saved.", components: [] });
      return;
    }
    if (action === "rotation") {
      await interaction.showModal(rotationModal(draft));
      return;
    }
    const context = await backend.context(actor);
    if (action === "attempt") {
      const value = interaction.values?.[0];
      draft.attemptId = value === "unplanned" ? null : value;
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "cheerpair") {
      const value = interaction.values?.[0];
      draft.cheerPairId = draft.cheerPairs.some((p) => p.pairId === value) ? value : null;
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "setup") {
      draft.setupOverride = !draftSetupBefore(draft, mapWorkspace(context.workspace));
      await interaction.update(runCard(draft, context));
      return;
    }
    if (action === "rotationtext") {
      const text = String(interaction.fields?.getTextInputValue?.("rotation") ?? "").trim();
      draft.rotationText = text ? text.slice(0, 500) : null;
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
        evidenceNote = "\n(Report saved; the screenshot details couldn't be attached.)";
      }
      const leader = context.challenge.leaders.find((l) => l.slot === saved.report.leaderSlot);
      const tentative = draftTentative(draft, mapWorkspace(context.workspace), context.challenge.roundStats ?? []);
      const tentativeNote = tentative ? `\n⚠ Tentative (${tentative.text}): shown in the log, but not used for team damage.` : "";
      await interaction.editReply({
        content: truncate(`✅ Saved for **${playerName(context, saved.report.memberId)}**: ${describeRun({ ...draft.run, tickets: saved.report.tickets }, leader?.name)}\nReport \`${saved.id}\` · revision **${revision}**. Use /gvg correct to fix it.${tentativeNote}${evidenceNote}`),
        components: [],
        allowedMentions: { parse: [] },
      });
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
      const content = truncate(error?.message || "That didn't work.");
      console.warn(`${button ? "Summoning circle button" : `/${interaction.commandName}`} by ${interaction.user?.id ?? "?"} failed: ${content}`);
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
        const content = truncate(error.code === "PT409" ? "The plan/report changed. Submit the run again." : error.message || "Saving the run failed.");
        try {
          if (interaction.deferred || interaction.replied) await interaction.editReply({ content, allowedMentions: { parse: [] } });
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
        const content = truncate(error.message || "Reading the screenshot failed.");
        try {
          if (interaction.deferred || interaction.replied) await interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });
          else await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        } catch {}
      }
      return;
    }
    if (
      !["gvg", DATAMINE_COMMAND, COMPARE_COMMAND, ROTATION_COMMAND].includes(interaction.commandName) ||
      (!interaction.isChatInputCommand() && !interaction.isAutocomplete())
    )
      return;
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
        await rotations.command(interaction, context);
        return;
      }
      const sub = interaction.options.getSubcommand();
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
      let reply;
      if (sub === "status")
        reply = `Rampardos is connected to **${context.challenge?.name ?? "no current challenge"}**.\nYour roster: **${context.actor.memberId ? playerName(context, context.actor.memberId) : "not linked"}**.\nAccess: ${context.actor.officer ? "gym officer" : "member"}. Planner replies are private; /gvg ping posts publicly.`;
      else if (sub === "link" || sub === "unlink") {
        if (!context.actor.officer)
          throw new Error(
            "Only gym officers may link or unlink roster identities.",
          );
        reply = await linkReply(sub, interaction, context, options, actor);
      } else if (AVAILABILITY_COMMANDS.includes(sub)) {
        reply = await availabilityReply(sub, interaction, context, options, actor);
      } else {
        if (!context.challenge || !context.workspace)
          throw new Error("Choose a current challenge in the planner first.");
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
          // A circuit range without a day shows every day (e.g. the C1–C3 opening lineup).
          const ranged = options.from != null || options.to != null;
          const from = options.from ?? 1;
          const to = options.to ?? (options.from != null ? options.from : undefined);
          if (to !== undefined && to < from) throw new Error("`to` must be at least `from`.");
          const day = ranged && options.day == null ? null : viewDay(workspace, options.day);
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
          const mine = options.mine ? [resolveMember(context, interaction.user.id)] : undefined;
          // leader: only that leader's battles (and, with leader_pings, only its channel).
          const onlyLeader = options.leader ? resolveLeaderSlot(context, options.leader) : null;
          const userFor = new Map(context.links.map((l) => [l.memberId, l.userId]));
          const now = Date.now();
          const postFor = (memberLabel, memberIds, leaderSlots = onlyLeader === null ? undefined : [onlyLeader], teamNotes = undefined) => buildPlanPost({
            challengeName: context.challenge.name,
            day,
            circuits: ranged ? { from, to } : undefined,
            leaders: (context.challenge.leaders ?? []).map((l) => ({ slot: l.slot, name: l.name, weakness: l.weakness })),
            cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, notes: c.notes, attempts: c.attempts })),
            reports: workspace.reports.map((r) => ({ attemptId: r.attemptId, leaderSlot: r.leader_slot, circuit: r.circuit, status: r.status, cleared: r.cleared })),
            dayOf: (a) => scheduledDay(schedule, a),
            ruleFor: (slot, circuit) => battleRuleText(context.challenge, circuit, slot),
            pairLabel: (id) => context.challenge.pairLabels?.[id] ?? id,
            teamNames: context.challenge.teamNames ?? [],
            teamNotes,
            memberIds,
            leaderSlots,
            memberLabel,
          });
          const plain = (id) => playerName(context, id);
          const assignees = postFor(plain, mine).memberIds;
          const timing = pingOnline
            ? planPings(context, assignees.filter((id) => userFor.has(id)), { now, deadline: day === null ? null : eventDayEnd(workspace, day) })
            : null;
          const pingNow = new Set(timing ? timing.now.map((p) => p.memberId) : ping ? assignees : []);
          const mention = (id) => (pingNow.has(id) && userFor.has(id) ? `<@${userFor.get(id)}>` : playerName(context, id));
          // With leader_pings the main post names players; the mentions go to the leader channels.
          const plan = postFor(leaderPings ? plain : mention, mine);
          if (!publish) {
            reply = plan.chunks[0] + (plan.chunks.length > 1 ? `\n…preview shows part 1 of ${plan.chunks.length}.` : "");
            // Attempts availability keeps off every day never show in a day's plan, so name them here.
            const noDay = pendingAttempts(workspace)
              .filter(({ cell, attempt: a }) => schedule.days.get(a.id)?.reason === "availability" && (!mine || mine.includes(a.memberId)) && (onlyLeader === null || cell.leader_slot === onlyLeader))
              .map(({ cell, attempt: a }) => `${plain(a.memberId)} (${leaderName(context, cell.leader_slot)} C${cell.circuit})`);
            if (noDay.length) reply = `⚠ No available day for: ${truncate(noDay.join(", "), 300)}\n${reply}`;
          } else {
            const linkedUsers = (ids) => [...new Set(ids.filter((id) => pingNow.has(id)).map((id) => userFor.get(id)).filter(Boolean))].slice(0, 100);
            const users = leaderPings ? [] : linkedUsers([...pingNow]);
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
              for (const [i, content] of plan.chunks.entries()) await channel.send({ content, ...jobsRow(channel.id, i === plan.chunks.length - 1), allowedMentions: { parse: [], users } });
              where = ` in ${created ? "new channel " : ""}<#${channel.id}> (${category})`;
              postedIn = channel.id;
            } else if (post)
              for (const [i, content] of plan.chunks.entries())
                await interaction.followUp({ content, ...jobsRow(interaction.channelId, i === plan.chunks.length - 1), flags: 0, allowedMentions: { parse: [], users } });
            // Each leader channel gets that leader's assignments, mentioning its players.
            const leaderPosts = [];
            for (const l of sync?.leaders ?? []) {
              if (!l.channel || (onlyLeader !== null && l.slot !== onlyLeader)) continue;
              const lp = postFor(mention, mine, [l.slot], noteOf);
              if (!lp.attemptCount && !lp.stalledCount) continue;
              const pinged = linkedUsers(lp.memberIds);
              const intro = `📣 **Assignments on ${leaderName(context, l.slot)}**${pinged.length ? ` for ${pinged.map((u) => `<@${u}>`).join(" ")}` : ""}${postedIn ? ` · full plan in <#${postedIn}>` : ""} · report with /gvg run`;
              const [first, ...rest] = lp.chunks;
              const messages = `${intro}\n${first}`.length <= 2000 ? [`${intro}\n${first}`, ...rest] : [intro, ...lp.chunks];
              for (const [i, content] of messages.entries()) await l.channel.send({ content, ...jobsRow(l.channel.id, i === messages.length - 1), allowedMentions: { parse: [], users: pinged } });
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
                  content: truncate(`⏰ <@${userFor.get(memberId)}> you're usually on now — your attempts:\n${own.chunks.join("\n")}`),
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
          }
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
          const r = submission.report;
          reply = `Saved **${playerName(context, r.memberId)}** · ${leaderName(context, r.leaderSlot)} C${r.circuit} · ${r.purpose} · **${r.tickets} tickets**, day ${r.day} · ${r.status.replaceAll("_", " ")}${r.cleared ? " · CLEARED" : ""}.\nRemaining HP: center ${r.hp.center ?? "unknown"}, left ${r.hp.left ?? "unknown"}, right ${r.hp.right ?? "unknown"}.\nReport \`${submission.id}\` · revision **${revision}**.\nUse /gvg correct with this ID and revision to make a correction.`;
        }
      }
      await interaction.editReply({
        content: truncate(reply),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      const message =
        error.code === "PT409"
          ? "The plan/report changed. Check /gvg next or the report's latest revision, then try again."
          : error.message || "The planner request failed.";
      let sub = "";
      try {
        sub = interaction.options?.getSubcommand?.(false) ?? "";
      } catch {}
      console.warn(`/${interaction.commandName ?? "?"}${sub ? ` ${sub}` : ""} by ${interaction.user?.id ?? "?"} failed: ${message}`);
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
