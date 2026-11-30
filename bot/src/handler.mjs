import { MessageFlags } from "discord.js";
import {
  buildReport,
  correctReport,
  dayFor,
  mapWorkspace,
  pendingAttempts,
  resolveMember,
  ticketBudget,
  truncate,
} from "./domain.mjs";
import { interactionOptions } from "./commands.mjs";
import { buildPlanPost } from "../../shared/discord-plan-post.mjs";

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
const playerName = (context, id) =>
  context.members.find((m) => m.id === id)?.name ?? id;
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
export function createHandler(config, backend) {
  return async (interaction) => {
    if (
      interaction.commandName !== "gvg" ||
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
        if (focus.name === "member" && context.actor.officer)
          values = context.members
            .filter(
              (m) =>
                m.active && `${m.name} ${m.id}`.toLowerCase().includes(query),
            )
            .map((m) => ({ name: m.name, value: m.id }));
        if (focus.name === "attempt") {
          const memberId = resolveMember(
            context,
            interaction.user.id,
            options.player,
          );
          const workspace = mapWorkspace(context.workspace);
          values = workspace.cells
            .flatMap((cell) =>
              cell.attempts.map((a, index) => ({ cell, a, index })),
            )
            .filter(
              ({ a }) =>
                a.memberId === memberId &&
                !workspace.reports.some(
                  (r) =>
                    r.attemptId === a.id &&
                    !["in_progress", "void"].includes(r.status),
                ),
            )
            .map(({ cell, a, index }) => ({
              name: `${leaderName(context, cell.leader_slot)} C${cell.circuit} #${index + 1} ${a.purpose} ${a.tickets}t`,
              value: a.id,
            }))
            .filter((v) =>
              `${v.name} ${v.value}`.toLowerCase().includes(query),
            );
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
      const sub = interaction.options.getSubcommand();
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
      if (["start", "report", "correct"].includes(sub)) {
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
        await backend.link(
          actor,
          options.user,
          sub === "unlink" ? null : options.member,
        );
        reply =
          sub === "link"
            ? `Linked Discord user ${options.user} to **${playerName(context, options.member)}**.`
            : `Unlinked Discord user ${options.user}.`;
      } else {
        if (!context.challenge || !context.workspace)
          throw new Error("Choose a current challenge in the planner first.");
        const workspace = mapWorkspace(context.workspace);
        if (sub === "tickets" || sub === "next") {
          const memberId = resolveMember(
            context,
            interaction.user.id,
            options.player,
          );
          const day = dayFor(workspace, options.day);
          const budget = ticketBudget(workspace, memberId, day);
          reply = `**${playerName(context, memberId)} — day ${day}**\nReceived ${budget.received} · spent ${budget.spent} · available ${budget.available}\nPending by this day ${budget.scheduled} · unscheduled ${budget.unscheduled} · event committed ${budget.total}/30`;
          if (budget.available - budget.scheduled < 0)
            reply += "\n⚠ Scheduled work exceeds available tickets.";
          if (budget.total > 30)
            reply += "\n⚠ Event commitments exceed 30 tickets.";
          if (sub === "next") {
            const running = workspace.reports.filter(
              (r) => r.memberId === memberId && r.status === "in_progress",
            );
            if (running.length)
              reply +=
                "\n**In progress**\n" +
                running
                  .map(
                    (r) =>
                      `${leaderName(context, r.leader_slot)} C${r.circuit} · ${r.tickets}t · attempt \`${r.attemptId}\``,
                  )
                  .join("\n");
            const pending = pendingAttempts(workspace, memberId)
              .sort(
                (a, b) =>
                  a.cell.circuit - b.cell.circuit ||
                  a.cell.leader_slot - b.cell.leader_slot ||
                  a.index - b.index,
              )
              .slice(0, 8);
            reply +=
              "\n**Upcoming**\n" +
              (pending
                .map(
                  ({ cell, attempt: a, index }) =>
                    `${leaderName(context, cell.leader_slot)} C${cell.circuit} #${index + 1} ${a.purpose} · ${a.tickets}t · ${a.day ? `day ${a.day}` : "unscheduled"}\n\`${a.id}\``,
                )
                .join("\n") || "No pending attempts.");
          }
        } else if (sub === "plan") {
          const day = dayFor(workspace, options.day);
          const post = Boolean(options.post);
          const ping = Boolean(options.ping);
          if ((post || ping) && !context.actor.officer)
            throw new Error("Only gym officers may post the plan publicly. Leave post/ping off for a private preview.");
          if (ping && !post) throw new Error("Set post:true to ping players.");
          const userFor = new Map(context.links.map((l) => [l.memberId, l.userId]));
          const plan = buildPlanPost({
            challengeName: context.challenge.name,
            day,
            leaders: (context.challenge.leaders ?? []).map((l) => ({ slot: l.slot, name: l.name, weakness: l.weakness })),
            cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, notes: c.notes, attempts: c.attempts })),
            reports: workspace.reports.map((r) => ({ attemptId: r.attemptId, leaderSlot: r.leader_slot, circuit: r.circuit, status: r.status, cleared: r.cleared })),
            memberLabel: (id) => (ping && userFor.has(id) ? `<@${userFor.get(id)}>` : playerName(context, id)),
          });
          if (!post) {
            reply = plan.chunks[0] + (plan.chunks.length > 1 ? `\n…preview shows part 1 of ${plan.chunks.length}.` : "");
          } else {
            const users = ping
              ? [...new Set(plan.memberIds.map((id) => userFor.get(id)).filter(Boolean))].slice(0, 100)
              : [];
            await interaction.editReply({ content: "Posting plan…", allowedMentions: { parse: [] } });
            for (const content of plan.chunks)
              await interaction.followUp({ content, flags: 0, allowedMentions: { parse: [], users } });
            const unlinked = ping ? plan.memberIds.filter((id) => !userFor.has(id)).map((id) => playerName(context, id)) : [];
            reply = `Posted the day ${day} plan (${plan.attemptCount} attempts, ${plan.tickets} tickets)${ping ? `, pinging ${users.length} linked player${users.length === 1 ? "" : "s"}` : ""}.`;
            if (unlinked.length) reply += `\nNot linked, so not pinged: ${unlinked.join(", ")}. Use /gvg link.`;
          }
        } else {
          const submission =
            sub === "correct"
              ? correctReport(context, workspace, interaction.user.id, options)
              : buildReport({
                  context,
                  workspace,
                  actorUserId: interaction.user.id,
                  interactionId: interaction.id,
                  command: sub,
                  options,
                });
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
          ? "The plan/report changed. Refresh /gvg next or review the report revision before trying again."
          : error.message || "The planner request failed.";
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
