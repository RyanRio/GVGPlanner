// Just-for-fun commands: /samuel, /summon (summoning circle channels) and /gvg pineapple.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, OverwriteType } from "discord.js";
import { BOT_ALLOW, channelName, grantable, MEMBER_ALLOW, requirePermissions } from "./channels.mjs";

export const FUN_COMMANDS = ["samuel", "summon"];

/* ---------- /gvg pineapple ---------- */

export const PINEAPPLE_URL = "https://www.reddit.com/r/PokemonMasters/comments/1seyl9v/red96_clear_c8_with_3_tickets_good_gears_required/";
export const PINEAPPLE_MESSAGE = `🍍 **The conga rotation** 🍍\nRed96 clears C8 with 3 tickets (good gear required):\n${PINEAPPLE_URL}`;

/* ---------- /samuel ---------- */

export const SAMUEL_SCREAMS = [
  "KILL!!!",
  "KILL THE CENTER! KILL THE LEFT! KILL THE RIGHT! KILL!!!",
  "THE BOSS? KILL. THE SIDES? KILL. THE HP BAR? **KILL!!!**",
  "WHAT DO WE DO WITH 3 TICKETS? **KILL!** WHAT DO WE DO WITH 1 TICKET? **KILL!!!**",
  "SETUP? NO. HEAL? NO. **KILL!!!**",
  "SYNC MOVE? KILL. MAX MOVE? KILL. POTION? *ALSO KILL!!!*",
  "C1? KILL! C8? KILL! C15? **KIIIIIIILL!!!**",
  "GOOD MORNING! **KILL!!!**",
  "I LOOKED AT THE PLAN. THE PLAN SAYS **KILL!!!**",
  "1% LEFT?! **KILL IT! KILL IT! KILL IT!!!**",
  "KILL KILL KILL KILL KILL KILL KILL KILL **KILL!!!**",
  "THE GEAR IS BAD? KILL ANYWAY! THE GEAR IS GOOD? **KILL HARDER!!!**",
];
const pick = (list, random) => list[Math.floor(random() * list.length)];
export const samuelMessage = (random = Math.random) => `🗣️ **SAMUEL:** ${pick(SAMUEL_SCREAMS, random)}`;

/* ---------- /summon ---------- */

/** One rite per ping. `who` is the summoned player's mention. */
export const RITES = [
  { name: "The Seal of Solomon", text: (who) => `🕯️ The circle is chalked, the seventy-two seals are drawn, the brass vessel is open. By name and by seal: ${who}, **come forth!**` },
  { name: "The Mirror", text: (who) => `🪞 Lights off. One candle. Say the name three times into the mirror… ${who}… ${who}… ${who}…` },
  { name: "The Gjallarhorn", text: (who) => `📯 Heimdall lifts the Gjallarhorn and all nine worlds hear it. ${who}, Ragnarök is starting and you are late!` },
  { name: "The Lamp", text: (who) => `🪔 *rub rub rub* Smoke pours from the lamp. ${who}, we have three wishes and all of them are "use your tickets".` },
  { name: "The Pit of Odysseus", text: (who) => `🍷 Milk and honey, then sweet wine, then water, then white barley, poured into the pit at the edge of the underworld. Shade of ${who}, drink and speak!` },
  { name: "Drake's Drum", text: (who) => `🥁 The old drum beats by itself when the realm is in danger. *Dum. Dum. Dum.* ${who}, the realm is in danger.` },
  { name: "The Sleeping King", text: (who) => `👑 Under the hill the king and all the knights sleep until the hour of greatest need. ${who}, this is the hour. Wake up!` },
  { name: "Kokkuri-san", text: (who) => `🪙 Fingers on the coin, everyone. Kokkuri-san, Kokkuri-san, where is ${who}? …the coin is moving… it spells **O-N-L-I-N-E**.` },
  { name: "Baba Yaga's Hut", text: (who) => `🐔 Little hut, little hut, turn your back to the forest and your front to me! The chicken legs creak round, the door opens, and out should step ${who}.` },
  { name: "The True Name", text: (who) => `🧵 Not Kaspar, not Melchior, not Balthazar… we have guessed your true name, and it is ${who}! Now you must appear.` },
  { name: "Väinämöinen's Song", text: (who) => `🎶 The old singer sings, the lakes swell, the earth shakes, and ${who} sinks into the swamp up to the waist until they answer.` },
  { name: "The Crossroads", text: (who) => `🎸 Midnight at the crossroads, one guitar, one contract. ${who}, sign here to receive unlimited crits.` },
  { name: "Hoopa's Ring", text: (who) => `💍 *Alléhooparing!* The golden ring spins open and a very confused ${who} is about to fall out of it.` },
];

/** Channels made by /summon: under this category, with this topic prefix. Nothing else is ever deleted. */
export const SUMMON_CATEGORY = "summoning-circles";
export const SUMMON_TOPIC = "Rampardos summoning circle";
export const SUMMON_PREFIX = "gvgsummon1:";
export const MAX_PINGS = 10;
export const DEFAULT_PINGS = 5;
const MINUTE = 60_000;
export const PING_EVERY_MS = MINUTE;
/** Channel is deleted this long after they arrive (or the summoning is called off)… */
export const CLOSE_AFTER_MS = 10 * MINUTE;
/** …or this long after the last unanswered ping. */
export const UNANSWERED_CLOSE_MS = 30 * MINUTE;
/** Circles from before a bot restart are deleted at this age (longer than any live circle's pings + wait). */
export const ORPHAN_CLOSE_MS = 60 * MINUTE;
/** The same player can't be summoned again until this long after the last circle was opened. */
export const COOLDOWN_MS = 60 * MINUTE;

function shuffled(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
const isCircle = (guild, channel) =>
  channel?.type === ChannelType.GuildText &&
  String(channel.topic ?? "").startsWith(SUMMON_TOPIC) &&
  guild.channels.cache.get(channel.parentId)?.name === SUMMON_CATEGORY;
const minutes = (ms) => Math.round(ms / MINUTE);
const gone = (error) => error?.code === 10003;

export function createFun({ now = Date.now, random = Math.random } = {}) {
  /** channelId → { targetId, summonerId, rites, sent, nextAt, closeAt, done } */
  const circles = new Map();
  /** targetId → when they were last summoned; also blocks two circles opening at once. */
  const summonedAt = new Map();

  const buttons = (targetId, summonerId) => [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${SUMMON_PREFIX}arrive:${targetId}:${summonerId}`).setLabel("I have arrived").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${SUMMON_PREFIX}stop:${targetId}:${summonerId}`).setLabel("Break the circle").setStyle(ButtonStyle.Secondary),
    ),
  ];

  async function sendRite(channel, circle, intro = "") {
    const rite = circle.rites[circle.sent];
    // Count it first: a failing send must not turn into endless retries.
    circle.sent++;
    circle.nextAt = now() + PING_EVERY_MS;
    if (circle.sent >= circle.rites.length) circle.closeAt = now() + UNANSWERED_CLOSE_MS;
    await channel.send({
      content: `${intro}**${rite.name}** (${circle.sent}/${circle.rites.length})\n${rite.text(`<@${circle.targetId}>`)}`,
      components: buttons(circle.targetId, circle.summonerId),
      allowedMentions: { parse: [], users: [circle.targetId] },
    });
  }

  async function openCircle(interaction) {
    const { guild } = interaction;
    if (!guild) throw new Error("Run this inside the gym's server.");
    const user = interaction.options.getUser("user", true);
    const member = interaction.options.getMember("user");
    const times = interaction.options.getInteger("times") ?? DEFAULT_PINGS;
    const reason = interaction.options.getString("reason")?.trim();
    const summonerId = interaction.user.id;
    if (user.bot) throw new Error("Bots can't be summoned. We are always watching.");
    if (!member) throw new Error("That user isn't in this server, so the circle can't reach them.");
    if ([...circles.values()].some((c) => !c.done && c.summonerId === summonerId))
      throw new Error("You already have a summoning going. Break that circle first.");
    const last = summonedAt.get(user.id);
    if (last !== undefined && now() - last < COOLDOWN_MS)
      throw new Error(`They were summoned recently. Try again <t:${Math.ceil((last + COOLDOWN_MS) / 1000)}:R>.`);
    summonedAt.set(user.id, now());

    let channel;
    try {
      await guild.channels.fetch();
      const me = guild.members.me ?? (await guild.members.fetchMe());
      requirePermissions(me.permissions);
      const category =
        [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildCategory && c.name === SUMMON_CATEGORY) ??
        (await guild.channels.create({ name: SUMMON_CATEGORY, type: ChannelType.GuildCategory, reason: "Summoning circles (/summon)" }));
      let name = "summoning-circle";
      try {
        name = channelName(`summoning-${member.displayName ?? user.username}`);
      } catch {} // a name with no letters or numbers Discord allows here
      // Everyone who can see the server's channels can watch; these only make sure the people involved can too.
      const people = [...new Set([user.id, summonerId])].map((id) => ({ id, type: OverwriteType.Member, allow: MEMBER_ALLOW }));
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: category.id,
        topic: `${SUMMON_TOPIC}. This channel deletes itself.`,
        permissionOverwrites: grantable([{ id: me.id, type: OverwriteType.Member, allow: BOT_ALLOW }, ...people], me.permissions),
        reason: `Summoning circle (/summon by ${summonerId})`,
      });
      const circle = { targetId: user.id, summonerId, rites: shuffled(RITES, random).slice(0, times), sent: 0, nextAt: 0, closeAt: null, done: false };
      circles.set(channel.id, circle);
      await sendRite(channel, circle, `🔮 <@${summonerId}> has drawn a summoning circle.${reason ? `\n> ${reason.replace(/\s+/g, " ")}` : ""}\n\n`);
    } catch (error) {
      summonedAt.delete(user.id);
      if (channel) {
        circles.delete(channel.id);
        await channel.delete("Summoning circle failed to open").catch(() => {});
      }
      if (error?.code === 50013 || error?.code === 50001)
        throw new Error("Discord refused to open the circle: Rampardos needs Manage Channels and Manage Roles.");
      throw error;
    }
    console.log(`Summoning circle ${channel.id}: ${summonerId} summoned ${user.id}, up to ${times} pings.`);
    return `The circle is drawn: <#${channel.id}>. Up to ${times} ping${times === 1 ? "" : "s"}, one a minute, until they press **I have arrived**. You can press **Break the circle** to stop.`;
  }

  /** "I have arrived" (summoned player) and "Break the circle" (either of them, or an officer). `isOfficer` is only asked when needed. */
  async function component(interaction, isOfficer) {
    const [, action, targetId, summonerId] = interaction.customId.split(":");
    const { channel, guild } = interaction;
    const userId = interaction.user.id;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reply = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
    if (!guild || !isCircle(guild, channel)) return reply("This isn't a summoning circle any more.");
    if (action === "arrive" && userId !== targetId) return reply("Only the one being summoned can arrive.");
    if (action === "stop" && userId !== targetId && userId !== summonerId && !(await isOfficer()))
      return reply("Only the summoner, the summoned or an officer can break the circle.");
    const circle = circles.get(channel.id);
    if (circle?.done) return reply("The circle is already closed.");
    // No circle in memory: it was drawn before a restart. Closing it still works.
    circles.set(channel.id, { ...circle, targetId, summonerId, done: true, closeAt: now() + CLOSE_AFTER_MS });
    await channel.send({
      content: `${action === "arrive" ? `✨ **The summoning worked!** <@${targetId}> has arrived.` : `🧹 <@${userId}> scuffed the chalk. The circle is broken.`} No more pings; this channel vanishes in ${minutes(CLOSE_AFTER_MS)} minutes.`,
      allowedMentions: { parse: [] },
    });
    return reply(action === "arrive" ? "Welcome." : "Circle broken.");
  }

  /** Send due pings and delete finished circles. Called on a timer; works from the channel cache. */
  async function tick(guild) {
    for (const [id, at] of summonedAt) if (now() - at >= COOLDOWN_MS) summonedAt.delete(id);
    for (const id of circles.keys()) if (!guild.channels.cache.has(id)) circles.delete(id);
    for (const channel of [...guild.channels.cache.values()].filter((c) => isCircle(guild, c))) {
      const circle = circles.get(channel.id);
      const closeAt = circle ? circle.closeAt : channel.createdTimestamp + ORPHAN_CLOSE_MS;
      try {
        if (closeAt !== null && closeAt <= now()) {
          await channel.delete("Summoning circle finished");
          circles.delete(channel.id);
        } else if (circle && !circle.done && circle.sent < circle.rites.length && circle.nextAt <= now()) await sendRite(channel, circle);
      } catch (error) {
        if (gone(error)) circles.delete(channel.id);
        else console.error(`Summoning circle ${channel.id}: ${error?.message ?? "failed"}`);
      }
    }
  }

  /** /samuel and /summon. The caller has already checked the server, channel and integration. */
  async function command(interaction) {
    if (interaction.commandName === "summon") {
      await interaction.editReply({ content: await openCircle(interaction), allowedMentions: { parse: [] } });
      return;
    }
    await postPublicly(interaction, samuelMessage(random), "Samuel has been unleashed.");
  }

  return { command, component, tick };
}

/** Finish the private deferred reply first, so the follow-up is a new public message (as /gvg ping does). */
export async function postPublicly(interaction, content, done) {
  await interaction.editReply({ content: "One moment…", allowedMentions: { parse: [] } });
  await interaction.followUp({ content, flags: 0, allowedMentions: { parse: [] } });
  await interaction.editReply({ content: done, allowedMentions: { parse: [] } });
}
