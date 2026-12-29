// Discord cards (embeds) for answers that are text: a colored card with a title is easier to skim than a wall of message text, and it
// holds twice as much. Mentions in a card never ping, so whoever should be pinged is named in the message above it.
import { EmbedBuilder } from "discord.js";
import { chunk } from "../../shared/discord-plan-post.mjs";
import { truncate } from "./domain.mjs";

export const COLORS = { info: 0x5865f2, check: 0xfbb315, good: 0x57f287, quiet: 0x4e5058 };
const BODY = 4000, TITLE = 256;

const plain = (s) => String(s).replace(/\*\*|__/g, "").trim();
/** A text whose first line is its bold heading, as { title, body }. */
export function splitHeading(text) {
  const [first, ...rest] = String(text).split("\n");
  return /^\*\*.+\*\*/.test(first) && plain(first).length <= TITLE ? { title: plain(first), body: rest.join("\n").trim() } : { title: "", body: String(text) };
}
/** One card; empty parts are left out. `fields`: [name, value]. */
export function card({ title = "", body = "", color = COLORS.info, fields = [], footer = "" }) {
  const embed = new EmbedBuilder().setColor(color);
  if (title) embed.setTitle(title.slice(0, TITLE));
  if (body) embed.setDescription(truncate(body, BODY));
  const shown = fields.filter(([, value]) => value);
  if (shown.length) embed.addFields(shown.map(([name, value]) => ({ name, value: value.length > 1024 ? `${value.slice(0, 1023)}…` : value })));
  if (footer) embed.setFooter({ text: footer.slice(0, 2048) });
  return embed;
}
/** A text answer as a message with one card. */
export const textCard = (text, color) => ({ content: "", embeds: [card({ ...splitHeading(text), color })], allowedMentions: { parse: [] } });

/** A plan post (shared/discord-plan-post.mjs) as messages with a card each. `intro` and the pinged users go above the first. */
export function planMessages(post, { users = [], intro = "", limit = BODY } = {}) {
  const { title, body } = splitHeading(post.chunks.join("\n"));
  return chunk(body.split("\n"), limit).map((part, i) => ({
    content: i ? "" : [intro, ...(users.length && !intro ? [users.map((u) => `<@${u}>`).join(" ").slice(0, 1900).replace(/<[^>]*$/, "")] : [])].filter(Boolean).join("\n"),
    embeds: [card({ title: i ? `${title} (${i + 1})` : title, body: part })],
  }));
}
/** A scheduled ping: its first line pings, the rest is a card. Pings are stored as one text. */
export function pingMessage(content) {
  const [first, ...rest] = content.split("\n");
  return rest.length ? { content: first, embeds: [card(splitHeading(rest.join("\n")))] } : { content };
}
