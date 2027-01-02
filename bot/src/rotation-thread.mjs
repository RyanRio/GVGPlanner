// Where a shared rotation goes: a Discord thread of its own, so its many pictures don't fill the channel, and who is called into it.
import { ActionRowBuilder, escapeMarkdown, MessageFlags, PermissionFlagsBits, UserSelectMenuBuilder } from "discord.js";

const QUIET = { parse: [] }, PING = 10;
/** What the bot's role needs in the channel for a thread. */
const NEEDS = { "Create Public Threads": PermissionFlagsBits.CreatePublicThreads, "Send Messages in Threads": PermissionFlagsBits.SendMessagesInThreads, "Attach Files": PermissionFlagsBits.AttachFiles };
const refused = (error) => error?.code === 50013 || error?.code === 50001;

/** Mentions in a thread add those people to it. */
const callFor = (users) => ({ content: `${users.map((id) => `<@${id}>`).join(" ")} take a look at this rotation.`, allowedMentions: { users } });
const pickWho = (customId) => new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(customId).setPlaceholder("Ping who should see it").setMinValues(1).setMaxValues(PING));

/**
 * Posts `messages` in a new thread under a short message in the channel, and pings `users` in it. Without the permissions for a thread, or
 * from inside one, they go where the command was used. Answers what to tell who asked: { content, components }, with a menu to ping others.
 */
export async function postInThread(interaction, { title, messages }, { users = [], pingId }) {
  const inside = Boolean(interaction.channel?.isThread?.()), missing = Object.entries(NEEDS).filter(([, bit]) => interaction.appPermissions && !interaction.appPermissions.has(bit)).map(([name]) => name);
  const here = (m) => interaction.followUp({ ...m, flags: 0, allowedMentions: m.allowedMentions ?? QUIET });
  let thread = null, denied = missing.length > 0;
  if (!inside && !denied) {
    const start = await here({ content: messages[0].content.split("\n\n")[0] });
    try {
      thread = await start.startThread({ name: title.slice(0, 100), autoArchiveDuration: 10080 });
    } catch (error) {
      if (!refused(error)) throw error;
      denied = true;
    }
  }
  const send = thread ? (m) => thread.send({ ...m, allowedMentions: m.allowedMentions ?? QUIET }) : here;
  for (const m of messages) await send(m);
  if (users.length) await send(callFor(users));
  const why = denied ? `\n-# I can't open a thread in this channel, so it's all here. An officer can give Rampardos's role ${(missing.length ? missing : Object.keys(NEEDS)).join(", ")}.` : "";
  return { content: `Posted **${escapeMarkdown(title)}**${thread ? ` in <#${thread.id}>` : ""}.${why}`, components: [pickWho(pingId(thread?.id ?? interaction.channelId))], allowedMentions: QUIET };
}

/** Pings the picked people where the rotation was posted; the menu stays for others. */
export async function pingInThread(interaction, place) {
  const users = (interaction.values ?? []).slice(0, PING), message = callFor(users);
  if (place === interaction.channelId) await interaction.followUp({ ...message, flags: 0 });
  else {
    const thread = await interaction.client.channels.fetch(place).catch(() => null);
    // Only a thread that the bot opened for a rotation in this channel.
    if (!thread?.isThread?.() || thread.ownerId !== interaction.client.user.id || thread.parentId !== interaction.channelId) throw new Error("That thread was deleted.");
    await thread.send(message);
  }
  await interaction.followUp({ content: `Pinged ${users.map((id) => `<@${id}>`).join(" ")}${place === interaction.channelId ? "" : ` in <#${place}>`}.`, flags: MessageFlags.Ephemeral, allowedMentions: QUIET });
}
