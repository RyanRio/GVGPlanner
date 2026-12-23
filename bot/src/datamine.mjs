// /datamine: when the next datamine is expected (an officer's guess, based on the app update), a reminder at that
// time, and the events the published datamine lists. A top-level command because /gvg is close to Discord's
// 8,000-character limit per command. The expected date and the reminder list are kept on the bot host in
// bot/state/datamine.json (gitignored); events are read from the public datamine repository.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { localToUtc, parseDateSpec, parseDiscordTimestamp, parseTime, zonedParts } from "../../shared/availability.mjs";
import { parseDatamineStart } from "../../shared/event-start.mjs";
import { timeZoneOf } from "./availability.mjs";

export const DATAMINE_COMMAND = "datamine";
export const DATAMINE_URL = "https://github.com/absolutelypm/pokemas-datamine";
/** Brybry's event calendar: linked with credit, not read. */
export const BRYBRY_URL = "https://pokemon.brybry.ch/masters/programme.html";
const API = "https://api.github.com/repos/absolutelypm/pokemas-datamine/contents";
const DEFAULT_FILE = fileURLToPath(new URL("../state/datamine.json", import.meta.url));
/** Game versions 2.62-2.75 all released at 05:00 UTC, and the datamine starts then, so that is the time for a date alone. */
const USUAL_MINUTES = 5 * 60;
/** A reminder more than this late (the bot was offline) is dropped rather than sent. */
export const REMINDER_GRACE_MS = 3 * 3600_000;
const MENTIONS_PER_MESSAGE = 80;

const share = (o) => o.setName("post").setDescription("Post it publicly in this channel (default: only you see it)");
export const datamineCommand = new SlashCommandBuilder()
  .setName(DATAMINE_COMMAND)
  .setDescription("When the next datamine is expected, and upcoming events")
  .setDMPermission(false)
  .addSubcommand((s) => s.setName("when").setDescription("Countdown to the next datamine (an estimate) and the link").addBooleanOption(share))
  .addSubcommand((s) =>
    s
      .setName("events")
      .setDescription("Upcoming and running events from the published datamine")
      .addStringOption((o) =>
        o.setName("show").setDescription("What to list (default: events)").addChoices({ name: "Events", value: "event" }, { name: "Scouts", value: "scout" }),
      )
      .addBooleanOption(share),
  )
  .addSubcommand((s) =>
    s
      .setName("remind")
      .setDescription("Be mentioned when the next datamine is expected")
      .addBooleanOption((o) => o.setName("on").setDescription("true to be mentioned, false to stop").setRequired(true)),
  )
  .addSubcommand((s) =>
    s
      .setName("set")
      .setDescription("Officer: set when the next datamine is expected, and where to post the reminder")
      .addStringOption((o) => o.setName("date").setDescription("tomorrow, 1/27, Jan 27, or a Discord timestamp <t:…>").setMaxLength(60))
      .addStringOption((o) => o.setName("time").setDescription("Your time, e.g. 9pm (UTC if you have no timezone set; default 05:00 UTC)").setMaxLength(20))
      .addStringOption((o) => o.setName("note").setDescription('e.g. app update announced for the 27th; "-" clears it').setMaxLength(300))
      .addChannelOption((o) =>
        o.setName("remind_in").setDescription("Channel for the reminder at that time").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addBooleanOption((o) => o.setName("clear").setDescription("Remove the date and the reminder")),
  );

/* ---------- saved state ---------- */

/** { expected: { at, note, setBy } | null, reminder: { channelId, status } | null, subscribers: [userId] } */
export function createDatamineStore(file = DEFAULT_FILE) {
  let queue = Promise.resolve();
  async function load() {
    try {
      return { expected: null, reminder: null, subscribers: [], ...JSON.parse(await readFile(file, "utf8")) };
    } catch (error) {
      if (error.code === "ENOENT") return { expected: null, reminder: null, subscribers: [] };
      throw new Error("The saved datamine date can't be read.");
    }
  }
  return {
    get: load,
    /** Change the state with `edit(state)`, one change at a time; returns what was saved. */
    update(edit) {
      const run = queue.then(async () => {
        const state = await load();
        edit(state);
        await mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${randomUUID()}.tmp`;
        await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
        await rename(tmp, file);
        return state;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

/* ---------- the published datamine ---------- */

/**
 * Events and scouts in a "Content and Banner Scout Release Date" file: [{ kind, title, start, end }] with times in
 * ms (end null when open). Entries are a 📖 (event) or 💸 (scout) line, indented title lines, then Start and End.
 */
export function parseReleaseDates(text) {
  const items = [];
  let item = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const head = line.match(/^(📖|💸)\s*(.+?)\s*$/u);
    const time = line.match(/(Start|End):\s*(.+?)\s*$/);
    if (head) items.push((item = { kind: head[1] === "📖" ? "event" : "scout", title: head[2], start: null, end: null }));
    else if (item && time) {
      const iso = parseDatamineStart(time[2]);
      item[time[1].toLowerCase()] = iso ? Date.parse(iso) : null;
    } else if (item && item.start === null && /^\s+\S/.test(line)) item.title += ` · ${line.trim()}`;
    else item = null;
  }
  // Section headings have no Start. "Special Present!" repeats the scout it belongs to.
  return items.filter((i) => i.start !== null && !i.title.startsWith("Special Present!"));
}

const byVersion = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1];
};
async function fetchOk(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { "User-Agent": "discord-bot" }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`The datamine repository didn't answer (HTTP ${response.status}). Try again later, or open ${DATAMINE_URL}`);
  return response;
}

/** Version folders in the datamine repository, newest first. */
export async function fetchVersions(fetchImpl = fetch) {
  const root = await (await fetchOk(fetchImpl, API)).json();
  return root.filter((e) => e.type === "dir" && /^\d+\.\d+$/.test(e.name)).map((e) => e.name).sort(byVersion).reverse();
}

/**
 * The release dates in the two newest versions that have them, as { version, items }. Two, because each file starts
 * with its own version and events from the one before are often still running; the newer file wins on a repeat.
 * `version` is the newest datamined version: a folder without the file can be a placeholder made before the update.
 */
export async function fetchSchedule(fetchImpl = fetch) {
  const versions = await fetchVersions(fetchImpl);
  const found = [];
  for (const version of versions.slice(0, 4)) {
    const files = await (await fetchOk(fetchImpl, `${API}/${version}`)).json();
    const file = files.find((f) => f.type === "file" && /release date/i.test(f.name));
    if (file) found.push({ version, items: parseReleaseDates(await (await fetchOk(fetchImpl, file.download_url)).text()) });
    if (found.length === 2) break;
  }
  const items = new Map();
  for (const { items: list } of found.reverse()) for (const i of list) items.set(`${i.kind}|${i.title}|${i.start}`, i);
  return { version: found.at(-1)?.version ?? null, items: [...items.values()] };
}

/* ---------- text ---------- */

const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

export function formatWhen(state, version, now = Date.now()) {
  const { expected, reminder } = state;
  const lines = ["⛏️ **Next datamine**"];
  if (!expected) lines.push("No date set yet. An officer can add one with /datamine set.");
  else if (expected.at > now) lines.push(`Expected ${stamp(expected.at, "R")}, around ${stamp(expected.at, "f")}`, "-# This is an estimate. It depends on when the app update comes out.");
  else lines.push(`Was expected ${stamp(expected.at, "R")}. It may be late or already out, so check the link.`);
  if (expected?.note) lines.push(`Note: ${expected.note}`);
  if (expected && expected.at > now && reminder?.status === "pending") lines.push(`Reminder in <#${reminder.channelId}>. Use /datamine remind to be mentioned.`);
  lines.push(`${version ? `Newest version published: **${version}** · ` : ""}<${DATAMINE_URL}>`);
  return lines.join("\n");
}

export function formatEvents({ version, items }, kind = "event", now = Date.now()) {
  if (!version) return `No schedule found in the datamine. Try Brybry's schedule: <${BRYBRY_URL}>`;
  const noun = kind === "scout" ? "scouts" : "events";
  const list = items.filter((i) => i.kind === kind);
  const upcoming = list.filter((i) => i.start > now).sort((a, b) => a.start - b.start);
  const running = list.filter((i) => i.start <= now && i.end !== null && i.end > now).sort((a, b) => a.end - b.end);
  // Discord allows 2,000 characters; lines that don't fit are counted instead.
  const section = (title, rows, budget) => {
    const lines = [title];
    let used = title.length;
    for (const [n, row] of rows.entries()) {
      if (used + row.length + 1 > budget) {
        lines.push(`…and ${rows.length - n} more`);
        break;
      }
      lines.push(row);
      used += row.length + 1;
    }
    return lines.join("\n");
  };
  const name = (i) => (i.title.length > 100 ? `${i.title.slice(0, 99)}…` : i.title);
  return [
    `📅 **Upcoming ${noun}**`,
    upcoming.length
      ? section("", upcoming.map((i) => `${stamp(i.start, "d")} ${name(i)} (${stamp(i.start, "R")})`), 950).trim()
      : `Nothing later is listed yet. More ${noun} appear with the next datamine.`,
    ...(running.length ? [section("**Running now**", running.map((i) => `${name(i)} · ends ${stamp(i.end, "R")}`), 750)] : []),
    `-# From the ${version} datamine, dates can change · [Brybry's schedule](<${BRYBRY_URL}>)`,
  ].join("\n");
}

/** The instant an officer means by date and time. */
export function parseExpected({ date, time }, timeZone, now = Date.now()) {
  let at = parseDiscordTimestamp(date)?.ms;
  if (at === undefined) {
    const zone = timeZone ?? "UTC";
    const spec = parseDateSpec(date, zonedParts(now, zone).date);
    if (!spec || spec.startDate !== spec.endDate) throw new Error("Give one date, e.g. tomorrow, 1/27 or Jan 27.");
    at = time ? localToUtc(spec.startDate, parseTime(time), zone) : localToUtc(spec.startDate, USUAL_MINUTES, "UTC");
  } else if (time) throw new Error("A Discord timestamp already has a time; leave time empty.");
  if (at <= now) throw new Error(`${stamp(at, "f")} has already passed.${time ? "" : " Add time: if you mean later that day."}`);
  return at;
}

/* ---------- command ---------- */

export function createDatamineFlow({ backend, config }) {
  async function set(interaction, context, options) {
    if (!context.actor.officer) throw new Error("Only gym officers can set the datamine date.");
    if (options.clear) {
      await backend.datamine.update((s) => { s.expected = null; s.reminder = null; });
      return "Removed the datamine date and its reminder.";
    }
    if (options.time && !options.date) throw new Error("Add date: too.");
    if (!options.date && options.note === undefined && !options.remind_in) throw new Error("Give a date, a note, remind_in or clear:true.");
    if (options.remind_in) {
      if (!config.allowAllChannels && !config.channelIds.includes(options.remind_in)) throw new Error("Pick an approved gym reporting channel for the reminder.");
      const perms = interaction.options.getChannel?.("remind_in")?.permissionsFor?.(interaction.client.user.id);
      if (perms && !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))
        throw new Error(`Rampardos can't post in <#${options.remind_in}>. Give it View Channel and Send Messages there, or pick another channel.`);
    }
    const now = Date.now();
    const at = options.date ? parseExpected(options, context.actor.memberId ? timeZoneOf(context, context.actor.memberId) : null, now) : null;
    const state = await backend.datamine.update((s) => {
      if (!at && !s.expected) throw new Error("Set a date first.");
      if (!at && options.remind_in && s.expected.at <= now) throw new Error("The saved date has passed. Set a new date with the reminder.");
      const note = options.note === undefined ? (at ? "" : s.expected.note) : options.note.trim() === "-" ? "" : options.note.trim();
      s.expected = { at: at ?? s.expected.at, note, setBy: interaction.user.id };
      const channelId = options.remind_in ?? s.reminder?.channelId;
      // A new date or channel arms the reminder again; the channel carries over from the last date.
      if (channelId && (at || options.remind_in)) s.reminder = { channelId, status: "pending" };
    });
    return `Saved. Members see:\n\n${formatWhen(state, null, now)}${state.reminder ? "" : "\n\nNo reminder will be posted. Add remind_in: to choose a channel."}`;
  }

  async function remind(interaction, options) {
    const id = interaction.user.id;
    const state = await backend.datamine.update((s) => {
      s.subscribers = s.subscribers.filter((u) => u !== id);
      if (options.on) s.subscribers.push(id);
    });
    if (!options.on) return "You won't be mentioned in datamine reminders.";
    const pending = state.expected && state.reminder?.status === "pending";
    return pending
      ? `You'll be mentioned in <#${state.reminder.channelId}> ${stamp(state.expected.at, "R")}, and for later datamines until you turn it off.`
      : "You're on the list. You'll be mentioned once an officer sets the next date and a reminder channel.";
  }

  return {
    async command(interaction, context, options) {
      const sub = interaction.options.getSubcommand();
      let content;
      if (sub === "set") content = await set(interaction, context, options);
      else if (sub === "remind") content = await remind(interaction, options);
      else if (sub === "events") content = formatEvents(await backend.datamineSchedule(), options.show);
      else content = formatWhen(await backend.datamine.get(), await backend.datamineSchedule().then((s) => s.version).catch(() => null)); // the countdown works without GitHub
      const message = { content, allowedMentions: { parse: [] } };
      if (!options.post) return void (await interaction.editReply(message));
      // Public, like /gvg ping: finish the private deferred reply, then post.
      await interaction.editReply({ content: "Posting…", allowedMentions: { parse: [] } });
      await interaction.followUp({ ...message, flags: 0 });
      await interaction.editReply({ content: "Posted.", allowedMentions: { parse: [] } });
    },
  };
}

/** Post the reminder when the expected time comes. `send(channelId, message)` posts to Discord. Returns { status, error } or null. */
export async function deliverDatamineReminder(store, send, now = Date.now()) {
  const due = (s) => s.expected && s.reminder?.status === "pending" && s.expected.at <= now;
  if (!due(await store.get())) return null;
  // Marked before sending: after a crash, a missed reminder beats a repeated one.
  let taken = false;
  const state = await store.update((s) => {
    taken = due(s);
    if (taken) s.reminder.status = now - s.expected.at > REMINDER_GRACE_MS ? "expired" : "sent";
  });
  if (!taken) return null;
  if (state.reminder.status === "expired") return { status: "expired" };
  const text = `⛏️ The next datamine is expected around now. It's an estimate, so it may take a while: <${DATAMINE_URL}>${state.expected.note ? `\nNote: ${state.expected.note}` : ""}`;
  try {
    for (let i = 0; i === 0 || i < state.subscribers.length; i += MENTIONS_PER_MESSAGE) {
      const users = state.subscribers.slice(i, i + MENTIONS_PER_MESSAGE);
      const mentions = users.map((u) => `<@${u}>`).join(" ");
      await send(state.reminder.channelId, { content: [i ? "" : text, mentions].filter(Boolean).join("\n"), allowedMentions: { parse: [], users } });
    }
    return { status: "sent" };
  } catch (error) {
    return { status: "failed", error: error?.message ?? String(error) };
  }
}
