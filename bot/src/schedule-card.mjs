// /gvg schedule with buttons: adding times by hand in slash command options is a lot of typing on a phone. Custom ids: `gvga1:<action>`,
// always about the presser's own times (officers change others' with the commands' `player` option).
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { DAY_CHOICES } from "../../shared/availability.mjs";
import { entryChoices, timeZoneOf } from "./availability.mjs";
import { textCard } from "./embeds.mjs";

export const SCHEDULE_PREFIX = "gvga1:";
const KINDS = { free: ["I can play", "Add times you can play"], tentative: ["Maybe", "Add times you might play"], busy: ["I'm busy", "Add times you can't play"] };
const DATED = [{ name: "Today", value: "today" }, { name: "Tomorrow", value: "tomorrow" }];

const button = (action, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`${SCHEDULE_PREFIX}${action}`).setLabel(label).setStyle(style);
const words = (id, label, about, placeholder, { required = false, max = 100 } = {}) => new LabelBuilder().setLabel(label).setDescription(about)
  .setTextInputComponent(new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setRequired(required).setMaxLength(max).setPlaceholder(placeholder));

/** Under a member's own schedule. Without a timezone no time means anything, so that comes first. */
export function scheduleButtons(context, memberId, now = Date.now()) {
  if (!timeZoneOf(context, memberId)) return [new ActionRowBuilder().addComponents(button("zone", "Set my timezone", ButtonStyle.Primary))];
  const rows = [new ActionRowBuilder().addComponents(...Object.entries(KINDS).map(([kind, [label]]) => button(kind, label, kind === "free" ? ButtonStyle.Success : undefined)), button("zone", "Change timezone"))];
  const entries = entryChoices(context, memberId, "", now).slice(0, 25);
  if (entries.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${SCHEDULE_PREFIX}remove`).setPlaceholder("Remove a time")
    .addOptions(entries.map((e) => ({ label: e.name, value: e.value })))));
  return rows;
}

export function timesModal(kind) {
  const days = [...DATED, ...DAY_CHOICES].map((d) => ({ label: d.name, value: d.value }));
  return new ModalBuilder().setCustomId(`${SCHEDULE_PREFIX}add:${kind}`).setTitle(KINDS[kind][1]).addLabelComponents(
    new LabelBuilder().setLabel("Which days?").setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId("days").setRequired(false).setPlaceholder("Pick one, or type a date below").addOptions(days)),
    words("date", "Or a date", "One day, or several in a row", "e.g. 2/4 or 2/4-2/6"),
    words("times", "What time?", "In your own time. Empty is the whole day.", "e.g. 6pm-11pm"),
    words("note", "Note (optional)", "Shown next to these times", "e.g. at work, but I can sneak one in", { max: 300 }));
}
export const zoneModal = () => new ModalBuilder().setCustomId(`${SCHEDULE_PREFIX}zoned`).setTitle("Your timezone").addLabelComponents(
  words("zone", "City or timezone", "The nearest big city works best", "e.g. Chicago, Europe/Paris or EST", { required: true }));

/** The form's answers as buildEntry() options. */
export function readTimes(fields, kind) {
  const typed = (id) => fields.getTextInputValue(id).trim() || undefined, picked = fields.getStringSelectValues("days")?.[0], date = typed("date"), from = typed("times"), dated = DATED.some((d) => d.value === picked);
  if (date && dated) throw new Error("Pick today or tomorrow, or type a date, not both.");
  if (!date && !picked) throw new Error("Say which days: pick them from the list, or type a date.");
  return { kind, date: date ?? (dated ? picked : undefined), days: dated ? undefined : picked, from, allDay: !from, note: typed("note") };
}

/** `reply(sub, interaction, context, options, actor)` answers as the slash command does. */
export function createScheduleFlow({ reply }) {
  return {
    async component(interaction, { context: getContext, actor }) {
      const [action, kind] = interaction.customId.slice(SCHEDULE_PREFIX.length).split(":");
      if (KINDS[action]) return interaction.showModal(timesModal(action));
      if (action === "zone") return interaction.showModal(zoneModal());
      let sub, options;
      // Read the form first, so a slip in it is told without touching the card.
      if (action === "add" && KINDS[kind]) [sub, options] = [kind, readTimes(interaction.fields, kind)];
      else if (action === "zoned") [sub, options] = ["timezone", { zone: interaction.fields.getTextInputValue("zone").trim() }];
      else if (action === "remove") [sub, options] = ["schedule", { remove: interaction.values?.[0] }];
      else if (action !== "show") throw new Error("This card is from an older version of the bot. Run /gvg schedule again.");
      else [sub, options] = ["schedule", {}];
      if (action === "show") await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      else await interaction.deferUpdate();
      const done = await reply(sub, interaction, await getContext(), options, actor);
      // The card shows what is saved now, with what just happened above it.
      const context = sub === "schedule" ? await getContext() : await getContext({ fresh: true });
      const shown = sub === "schedule" ? done : await reply("schedule", interaction, context, {}, actor);
      await interaction.editReply({ ...textCard(shown), content: sub === "schedule" ? "" : done.split("\n").filter((l) => !/See everything with/.test(l)).join("\n"), components: scheduleButtons(context, context.actor.memberId) });
    },
  };
}
