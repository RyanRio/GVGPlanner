// Planning channels: a category per challenge (gvg-5) with one private channel per leader that
// only that leader's contributors (and officers) can see, plus public plan channels.
// planLeaderChannels is pure (tested); syncLeaderChannels/ensurePlanChannel talk to Discord.
import { ChannelType, OverwriteType, PermissionFlagsBits } from "discord.js";

const P = PermissionFlagsBits;
export const MEMBER_ALLOW = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.AddReactions, P.UseApplicationCommands];
// No Manage Roles here: granting "Manage Permissions" in an overwrite needs Administrator. The bot's
// server-level Manage Roles/Channels is enough to keep editing these channels.
export const BOT_ALLOW = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles];
/** Server permissions the bot needs to create channels and set who can see them. */
export const REQUIRED = { ManageChannels: P.ManageChannels, ManageRoles: P.ManageRoles, ViewChannel: P.ViewChannel, SendMessages: P.SendMessages };

const label = (name) => name.replace(/([a-z])([A-Z])/g, "$1 $2");
/** The bot's server permissions; Discord only lets it grant what it has itself. */
async function botPermissions(guild) {
  const me = guild.members?.me ?? (await guild.members?.fetchMe?.());
  if (!me) throw new Error("Couldn't read Rampardos's server permissions.");
  return me.permissions;
}
/** Throw a readable error naming missing server permissions. */
export function requirePermissions(perms) {
  if (perms.has(P.Administrator)) return;
  const missing = Object.entries(REQUIRED).filter(([, bit]) => !perms.has(bit)).map(([name]) => label(name));
  if (missing.length)
    throw new Error(`Rampardos is missing server permission${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Add ${missing.length > 1 ? "them" : "it"} to its role (Server Settings → Roles), then try again.`);
}
/** Drop allows the bot can't grant (it may only allow permissions it has itself). */
export const grantable = (overwrites, perms) =>
  perms.has(P.Administrator) ? overwrites : overwrites.map((o) => (o.allow ? { ...o, allow: o.allow.filter((bit) => perms.has(bit)) } : o));
/** Run a Discord call; a refusal names the step instead of a bare "Missing Permissions". */
async function step(what, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e?.code === 50013 || e?.code === 50001 || /missing (permissions|access)/i.test(e?.message ?? ""))
      throw new Error(`Discord refused ${what}: missing permissions. Check that Rampardos's role has Manage Channels and Manage Roles, and that the gvg category doesn't deny Rampardos View Channel or Manage Channels.`);
    throw e;
  }
}

/** Discord text-channel name: lowercase, hyphens, ≤100 chars. */
export function channelName(text) {
  const name = String(text ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
  if (!name) throw new Error("Channel name needs letters or numbers, e.g. circuits-1-to-3.");
  return name;
}
/** "Pasio Gym Battle No. 5" → gvg-5. */
export function categoryNameFor(challenge, override) {
  if (override) return channelName(override);
  const n = String(challenge?.name ?? "").match(/no\.?\s*(\d+)/i)?.[1];
  return n ? `gvg-${n}` : "gvg";
}
export const leaderChannelName = (leader) => channelName(`${leader.name}-${leader.weakness ?? ""}`);

/**
 * Who belongs in each leader's channel: members with a planned attempt or a reported run on that
 * leader, mapped to linked Discord users. Returns per leader { slot, name, topic, userIds,
 * unlinked (member names) }.
 */
export function planLeaderChannels(context, workspace) {
  const userOf = new Map(context.links.map((l) => [l.memberId, l.userId]));
  const nameOf = (id) => context.members.find((m) => m.id === id)?.name ?? id;
  return (context.challenge.leaders ?? []).map((leader) => {
    const members = new Set();
    for (const cell of workspace.cells) if (cell.leader_slot === leader.slot) for (const a of cell.attempts) if (a.memberId) members.add(a.memberId);
    for (const r of workspace.reports) if (r.leader_slot === leader.slot && r.status !== "void" && r.memberId) members.add(r.memberId);
    const sorted = [...members].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    return {
      slot: leader.slot,
      name: leaderChannelName(leader),
      topic: `${context.challenge.name} · ${leader.name}${leader.weakness ? ` (${leader.weakness} weak)` : ""} · members planned on this leader. Managed by Rampardos (/gvg channels).`,
      memberIds: sorted,
      userIds: sorted.filter((id) => userOf.has(id)).map((id) => userOf.get(id)),
      unlinked: sorted.filter((id) => !userOf.has(id)).map(nameOf),
    };
  });
}

/** Permission overwrites for a leader channel: hidden from @everyone, open to the bot, officers and contributors. */
export function leaderOverwrites({ guildId, botId, officerRoleIds = [], officerUserIds = [], userIds }) {
  const users = [...new Set([...userIds, ...officerUserIds])].filter((id) => id !== botId);
  return [
    { id: guildId, type: OverwriteType.Role, deny: [P.ViewChannel] },
    { id: botId, type: OverwriteType.Member, allow: BOT_ALLOW },
    ...officerRoleIds.map((id) => ({ id, type: OverwriteType.Role, allow: MEMBER_ALLOW })),
    ...users.map((id) => ({ id, type: OverwriteType.Member, allow: MEMBER_ALLOW })),
  ];
}

const children = (guild, categoryId) =>
  [...guild.channels.cache.values()].filter((c) => c.parentId === categoryId && c.type === ChannelType.GuildText);
const findCategory = (guild, name) =>
  [...guild.channels.cache.values()].find((c) => c.type === ChannelType.GuildCategory && c.name === name);

/** Which users each existing channel currently lets in (member overwrites that allow ViewChannel). */
const memberAccess = (channel) =>
  [...(channel.permissionOverwrites?.cache?.values() ?? [])]
    .filter((o) => o.type === OverwriteType.Member && o.allow?.has?.(P.ViewChannel))
    .map((o) => o.id);

/**
 * Create/update the category and leader channels. With apply=false nothing changes; the result
 * describes what would happen. Returns { category, created, leaders: [{ slot, name, action, added, removed,
 * unlinked, channel }] }; channel is the Discord channel after apply (undefined in a preview).
 */
export async function syncLeaderChannels({ guild, botId, config, context, workspace, categoryName, apply }) {
  await guild.channels.fetch();
  const perms = await botPermissions(guild);
  if (apply) requirePermissions(perms);
  const plan = planLeaderChannels(context, workspace);
  let category = findCategory(guild, categoryName);
  const createdCategory = !category;
  if (!category && apply)
    category = await step(`creating category ${categoryName}`, () => guild.channels.create({ name: categoryName, type: ChannelType.GuildCategory, reason: "GVG planning channels (/gvg channels)" }));
  const existing = category ? children(guild, category.id) : [];
  const officers = new Set(config.officerUserIds ?? []);
  const leaders = [];
  for (const l of plan) {
    const channel = existing.find((c) => c.name === l.name);
    const before = channel ? memberAccess(channel).filter((id) => id !== botId && !officers.has(id)) : [];
    const added = l.userIds.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !l.userIds.includes(id));
    const overwrites = grantable(leaderOverwrites({ guildId: guild.id, botId, officerRoleIds: config.officerRoleIds, officerUserIds: config.officerUserIds, userIds: l.userIds }), perms);
    let live = channel;
    if (apply) {
      if (channel) {
        await step(`updating who can see #${l.name}`, () => channel.permissionOverwrites.set(overwrites, "GVG planning channels (/gvg channels)"));
        if (channel.topic !== l.topic) await step(`setting #${l.name}'s topic`, () => channel.setTopic(l.topic));
      } else {
        live = await step(`creating #${l.name}`, () => guild.channels.create({ name: l.name, type: ChannelType.GuildText, parent: category.id, topic: l.topic, permissionOverwrites: overwrites, reason: "GVG planning channels (/gvg channels)" }));
      }
    }
    leaders.push({ slot: l.slot, name: l.name, action: channel ? "update" : "create", added, removed, members: l.userIds.length, unlinked: l.unlinked, channel: apply ? live : undefined });
  }
  return { category: categoryName, created: createdCategory, leaders };
}

/** Find or create a (public within the category) text channel under the category; returns it. */
export async function ensurePlanChannel({ guild, categoryName, name }) {
  await guild.channels.fetch();
  let category = findCategory(guild, categoryName);
  const existing = category && children(guild, category.id).find((c) => c.name === name);
  if (existing) return { channel: existing, created: false };
  requirePermissions(await botPermissions(guild));
  if (!category)
    category = await step(`creating category ${categoryName}`, () => guild.channels.create({ name: categoryName, type: ChannelType.GuildCategory, reason: "GVG plan post (/gvg plan channel)" }));
  const channel = await step(`creating #${name}`, () => guild.channels.create({ name, type: ChannelType.GuildText, parent: category.id, reason: "GVG plan post (/gvg plan channel)" }));
  return { channel, created: true };
}

/** Private summary of a sync for the officer. */
export function describeSync(result, userLabel, apply) {
  const lines = [`**${apply ? "Updated" : "Preview:"} category ${result.category}**${result.created ? (apply ? " (created)" : " (will be created)") : ""}`];
  for (const l of result.leaders) {
    const change = [l.added.length ? `+${l.added.map(userLabel).join(", +")}` : "", l.removed.length ? `−${l.removed.map(userLabel).join(", −")}` : ""].filter(Boolean).join(" ");
    lines.push(`#${l.name} · ${l.action === "create" ? (apply ? "created" : "new") : "existing"} · ${l.members} member${l.members === 1 ? "" : "s"}${change ? ` · ${change}` : ""}${l.unlinked.length ? ` · not linked: ${l.unlinked.join(", ")}` : ""}`);
  }
  if (!apply) lines.push("", "Nothing changed yet. Run `/gvg channels apply:true` to create/update these channels.");
  return lines.join("\n");
}
