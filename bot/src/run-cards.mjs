// Cards for reporting runs: the one to check before saving, the saved report with Fix, Remove and Share, and a player's own reports.
// Cards of saved reports carry the report's id (`gvgrun:<action>:<report id>`), so they keep working after a restart; a draft's card
// carries its token (`gvgrun:<action>:<token>`) and expires with it.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, FileUploadBuilder, LabelBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { hpPercents, nameOfLeader, whatsNext } from "./battle-state.mjs";
import { mapWorkspace, memberName } from "./domain.mjs";
import { card, COLORS } from "./embeds.mjs";
import { JOBS_PREFIX } from "./pair-tiles.mjs";
import { comparisonLines, draftSetupBefore, draftTentative } from "./run.mjs";
import { rotationLine, rotationMenu, teamMenu, teamOf, teamText } from "./run-team.mjs";
import { isTeam } from "../../shared/report-rotations.mjs";
import { leavesText } from "../../shared/attempt-play-text.mjs";
import { EVENT_TICKETS } from "../../shared/ticket-rules.mjs";

export const RUN_PREFIX = "gvgrun:";
/** Actions on saved reports; every other one is about a draft. */
export const REPORT_ACTIONS = ["open", "fix", "fixed", "remove", "removeok", "share", "team", "teamset", "teamtyped", "moves", "moved"];
const SIDES = [["center", "Center"], ["left", "Left side"], ["right", "Right side"]];
const NONE = { parse: [] };
const button = (action, ref, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`${RUN_PREFIX}${action}:${ref}`).setLabel(label).setStyle(style);
const row = (...parts) => new ActionRowBuilder().addComponents(...parts);
const tickets = (n) => (n ? `${n} ticket${n === 1 ? "" : "s"}` : "tickets unknown");

/** One line per enemy: "▰▰▰▰▱▱▱▱▱▱ **41%** Center". An estimate gets a "~". */
export function hpBars(percent, estimated = []) {
  return SIDES.map(([key, label]) => {
    const p = percent?.[key];
    if (!Number.isFinite(p)) return `▱▱▱▱▱▱▱▱▱▱ **?** ${label}`;
    const full = p > 0 ? Math.min(10, Math.max(1, Math.round(p / 10))) : 0;
    return `${"▰".repeat(full)}${"▱".repeat(10 - full)} **${p === 0 ? "down" : `${estimated.includes(key) ? "~" : ""}${p}%`}** ${label}`;
  }).join("\n");
}

/** What about a run suggests a slip: more tickets than the event gives, a battle that is down already, or a circuit that can't be open. */
function doubts(draft, context, workspace, used) {
  if (draft.skipped) return [];
  const { leaderSlot, circuit } = draft.run, counted = workspace.reports.filter((r) => r.status === "completed" || r.status === "in_progress"), down = new Set(counted.filter((r) => r.cleared).map((r) => `${r.leader_slot}:${r.circuit}`));
  const spent = counted.filter((r) => r.memberId === draft.memberId && r.attemptId !== draft.attemptId).reduce((sum, r) => sum + r.tickets, 0) + (used ?? 0);
  const first = Math.min(...context.challenge.leaders.map((l) => { let c = 1; while (down.has(`${l.slot}:${c}`)) c++; return c; }));
  return [
    spent > EVENT_TICKETS && `This makes ${spent} tickets for ${memberName(context, draft.memberId)}. The event gives ${EVENT_TICKETS}.`,
    down.has(`${leaderSlot}:${circuit}`) && `${nameOfLeader(context, leaderSlot)} C${circuit} is already reported as cleared.`,
    // A planned one was meant; the plan can also be ahead of the reports.
    !draft.attemptId && !draft.lineup && circuit > first && `C${circuit} opens after C${circuit - 1}, but C${first} still has leaders standing in the reports.`,
  ].filter(Boolean);
}

/** What to check before a run is saved. */
export function runCard(draft, context) {
  // Typed runs rarely say the tickets, and the plan knows them. A skipped one has no result to check.
  const { run } = draft, warnings = (w) => !draft.skipped && (draft.source !== "quick" || !draft.attemptId || !/^Ticket count/.test(w)), workspace = mapWorkspace(context.workspace), leader = nameOfLeader(context, run.leaderSlot);
  const choice = draft.choices.find((c) => c.id === draft.attemptId);
  const tentative = draftTentative(draft, workspace, context.challenge.roundStats ?? []);
  const leaves = leavesText(choice?.attempt.play?.ends && { ...choice.attempt.play.ends, damage: undefined, hp: undefined }, context.challenge.leaders.find((l) => l.slot === run.leaderSlot)?.weakness ?? "");
  const dealt = run.damageFraction !== null && run.damageFraction !== undefined ? `dealt ${(run.damageFraction * 100).toFixed(1)}%${run.damage ? ` (${run.damage.toLocaleString("en-US")})` : ""}` : "";
  const cheerPair = draft.cheerPairs?.find((p) => p.pairId === draft.cheerPairId);
  const extra = [
    draft.cheer ? `Cheered by ${draft.cheerMemberId ? memberName(context, draft.cheerMemberId) : draft.cheer}${cheerPair ? ` with ${cheerPair.label ?? cheerPair.pairId}` : draft.cheerPairs?.length ? ", pick the pair below" : ""}` : "",
    // The next two only matter when somebody said so: otherwise they follow from the battle's reports, or nobody needs them.
    draft.setupOverride === null || draft.setupOverride === undefined ? "" : `Setup run before it: ${draftSetupBefore(draft, workspace) ? "yes" : "no"}`,
    draft.rotationText ? `Rotation: ${draft.rotationText}` : "", draft.note ? `Note: ${draft.note}` : "",
  ].filter(Boolean).join("\n");
  const embed = card({
    color: COLORS.check, title: `${leader} C${run.circuit}`,
    body: [memberName(context, draft.memberId), draft.skipped ? "skipped, 0 tickets" : tickets(run.tickets ?? choice?.attempt.tickets), `day ${draft.day}`, draft.skipped ? "" : dealt].filter(Boolean).join(" · "),
    fields: [
      ["HP left", draft.skipped ? "" : run.cleared ? "Every enemy is down. **Cleared!**" : hpBars(run.hpPercent, run.hpEstimated)],
      ["Counts as", choice ? `${draft.skipped ? "Skips the" : "The"} planned ${choice.attempt.purpose}${choice.report ? " you have in progress" : ""}`
        : draft.lineup ? `Group work for the opening lineup (${draft.lineup})` : `An unplanned ${draft.purpose ?? "attack"}`],
      ["The plan counts on it leaving", leaves && !draft.skipped ? `${leaves}\nIf you got less, say so under **Add details**.` : ""],
      ["Team", draft.skipped || !draft.known ? "" : [isTeam(teamOf(draft)) ? teamText(draft.known.catalog, teamOf(draft)) : "Not known. Pick it below, so the run counts for that team.", rotationLine(draft)].filter(Boolean).join("\n")],
      ["Details", draft.skipped ? "" : extra],
      ["⚠ Please check", [...run.warnings.filter(warnings), ...doubts(draft, context, workspace, run.tickets ?? choice?.attempt.tickets), ...(!draft.compare && tentative ? [`Saved, but not used for team damage: ${tentative.text}.`] : [])].map((w) => `- ${w}`).join("\n")],
      ["Compared with earlier runs", draft.compare ? comparisonLines(draft, context, workspace, draft.compare.templates, draft.compare.history).join("\n") : ""],
    ],
  });
  const rows = [];
  if (draft.choices.length)
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`${RUN_PREFIX}attempt:${draft.token}`).setPlaceholder("Which attempt was this?").addOptions([
      ...draft.choices.slice(0, 24).map((c) => ({ label: c.label.slice(0, 100), value: c.id, default: c.id === draft.attemptId })),
      ...(draft.skipped ? [] : [{ label: `Unplanned ${draft.purpose ?? "attack"}`, value: "unplanned", default: !draft.attemptId }]),
    ])));
  if (!draft.skipped && draft.known) {
    rows.push(teamMenu(`${RUN_PREFIX}ownteam:${draft.token}`, draft.teamChoices, teamOf(draft), draft.known.catalog));
    const which = rotationMenu(`${RUN_PREFIX}ownrotation:${draft.token}`, draft);
    if (which) rows.push(which);
  }
  if (!draft.skipped && draft.cheerPairs?.length > 1)
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`${RUN_PREFIX}cheerpair:${draft.token}`).setPlaceholder("Which pair cheered?").addOptions([
      ...draft.cheerPairs.map((p) => ({ label: String(p.label ?? p.pairId).slice(0, 100), value: p.pairId, default: p.pairId === draft.cheerPairId })),
      { label: "Pair unknown", value: "unknown", default: !draft.cheerPairId },
    ])));
  rows.push(row(button("confirm", draft.token, "Confirm & save", ButtonStyle.Success), button("cancel", draft.token, "Cancel"),
    ...(draft.skipped ? [] : [button("details", draft.token, extra ? "Change details" : "Add details")])));
  return { content: "**Check this run.** Nothing is saved yet.", embeds: [embed], components: rows, allowedMentions: NONE };
}

const field = (id, label, { value = "", placeholder = "", max = 100, long = false, required = false } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(required).setMaxLength(max);
  if (value !== "") t.setValue(String(value).slice(0, max));
  if (placeholder) t.setPlaceholder(placeholder);
  return row(t);
};
/** What nobody has to fill in. */
export function detailsModal(draft, workspace) {
  return new ModalBuilder().setCustomId(`${RUN_PREFIX}detailed:${draft.token}`).setTitle("Details (all optional)").addComponents(
    field("note", "Note for whoever goes next", { value: draft.note ?? "", placeholder: "e.g. Def is only −4, no rebuff", long: true, max: 800 }),
    field("setup", "Did a setup run go before yours? yes / no", { value: draftSetupBefore(draft, workspace) ? "yes" : "no", max: 5 }),
    field("rotation", "Moves you used, or the rotation's name", { value: draft.rotationText ?? "", long: true, max: 500 }),
  );
}
/** Puts the details form's answers on the draft. */
export function applyDetails(draft, workspace, value) {
  const setup = value("setup").trim().toLowerCase(), said = /^y/.test(setup) ? true : /^n/.test(setup) ? false : null;
  if (setup && said === null) throw new Error("Type yes or no for the setup run, then submit the details again.");
  if (said !== null && said !== draftSetupBefore(draft, workspace)) draft.setupOverride = said;
  draft.note = value("note").trim();
  draft.rotationText = value("rotation").trim() || null;
}

/** HP and tickets as a form, with a box per enemy so nobody has to know an order. `percent` fills it in. */
export function hpModal(customId, title, { percent = null, tickets: used = "", note = "" } = {}) {
  return new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, 45)).addComponents(
    ...SIDES.map(([key, label]) => field(key, `${label}: HP % left`, { value: percent?.[key] ?? "", placeholder: "0 if it is down", max: 6, required: true })),
    field("tickets", "Tickets used", { value: used, max: 1, required: true }),
    field("note", "Note for whoever goes next (optional)", { value: note, placeholder: "e.g. Def is only −4, no rebuff", long: true, max: 800 }),
  );
}
/** A results screenshot as a form: on a phone a lot easier than a command's attachment. */
export function shotModal(customId) {
  return new ModalBuilder().setCustomId(customId).setTitle("Report with a screenshot").addLabelComponents(
    new LabelBuilder().setLabel("The results screen").setDescription("The one with Score Details and the HP that is left")
      .setFileUploadComponent(new FileUploadBuilder().setCustomId("shot").setMinValues(1).setMaxValues(1).setRequired(true)),
    new LabelBuilder().setLabel("Note for whoever goes next (optional)")
      .setTextInputComponent(new TextInputBuilder().setCustomId("note").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(800).setPlaceholder("e.g. Def is only −4, no rebuff")));
}
/** Its answers: { url, note }. */
export function readShotModal(fields) {
  const file = [...(fields.getUploadedFiles("shot")?.values() ?? [])][0];
  if (!file || !String(file.contentType ?? "").startsWith("image/")) throw new Error("That isn't an image. Press Report with a screenshot again and pick the results screen.");
  return { url: file.url, note: fields.getTextInputValue("note").trim() };
}
/** The form's answers: { percent, tickets, note }. */
export function readHpModal(fields) {
  const percent = Object.fromEntries(SIDES.map(([key, label]) => {
    const typed = fields.getTextInputValue(key).trim().replace(",", ".").replace(/\s*%$/, ""), n = Number(typed);
    if (!typed || !(n >= 0 && n <= 100)) throw new Error(`${label}: give the HP that is left as a number from 0 to 100. Nothing was saved, so press the button again.`);
    return [key, n];
  }));
  const used = Number(fields.getTextInputValue("tickets").trim());
  if (![1, 2, 3].includes(used)) throw new Error("Tickets used must be 1, 2 or 3. Nothing was saved, so press the button again.");
  return { percent, tickets: used, note: fields.getTextInputValue("note").trim() };
}

const reportOf = (workspace, id) => workspace.reports.find((r) => r.id === id);
const STATUS = { in_progress: "in progress", skipped: "skipped", void: "removed" };
/** Notes the bot wrote itself say nothing new on a card. */
const ownNote = (notes) => String(notes ?? "").split(" · ").filter((n) => n && !/^(Quick report|Reported from screenshot|Skipped)$/.test(n)).join(" · ");

/** Whether the plan says with which moves it was played. */
const playedAsPlanned = (workspace, r) => {
  const planned = workspace.cells.flatMap((c) => c.attempts).find((a) => a.id === r.attemptId);
  return Boolean(planned?.play?.rotation || planned?.play?.own) && planned.team?.length === r.team.length && planned.team.every((id) => r.team.includes(id));
};
/** The menu for a saved report without a team. */
export const teamCard = (context, r, options, catalog) => ({ content: `Which team did you use on **${nameOfLeader(context, r.leader_slot)} C${r.circuit}**?`, embeds: [], allowedMentions: NONE,
  components: [teamMenu(`${RUN_PREFIX}teamset:${r.id}:${r.revision}`, options, r.team, catalog, { unknown: false }), row(button("open", r.id, "Back"))] });
export const movesModal = (context, r) => new ModalBuilder().setCustomId(`${RUN_PREFIX}moved:${r.id}:${r.revision}`).setTitle(`Moves: ${nameOfLeader(context, r.leader_slot)} C${r.circuit}`.slice(0, 45))
  .addComponents(field("moves", "The moves in order, or a link to a video", { value: r.rotation_text ?? "", placeholder: "e.g. Korrina buddy, Red sync, Red T4, ...", long: true, max: 500 }));

/** A saved report. `shared`: for everybody in the channel, without buttons. */
export function reportCard(context, reportId, { notice = "", shared = false } = {}) {
  const workspace = mapWorkspace(context.workspace), r = reportOf(workspace, reportId);
  if (!r) throw new Error("That report isn't in the current Gym Battle any more.");
  const removed = r.status === "void", done = r.status === "completed";
  const embed = card({
    color: removed || r.status === "skipped" ? COLORS.quiet : r.cleared ? COLORS.good : COLORS.info,
    title: `${r.cleared ? "🎉 " : ""}${nameOfLeader(context, r.leader_slot)} C${r.circuit}${r.cleared ? " cleared" : ""}`,
    body: [memberName(context, r.memberId), r.purpose, removed || r.status === "skipped" ? "" : tickets(r.tickets), `day ${r.day}`, STATUS[r.status] ? `**${STATUS[r.status]}**` : ""].filter(Boolean).join(" · "),
    fields: [
      ["HP left", done && !r.cleared ? hpBars(hpPercents(r.hp, context.challenge.roundStats ?? [], r.circuit)) : ""],
      ["Note", ownNote(r.notes)],
      [r.cleared ? "What's left" : "Next up", removed ? "" : whatsNext(context, workspace, r.leader_slot, r.circuit)],
    ],
  });
  const buttons = shared ? [] : [
    ...(done ? [button("share", r.id, "Share in this channel", ButtonStyle.Primary), button("fix", r.id, "Fix")] : []), ...(removed ? [] : [button("remove", r.id, "Remove")]),
    // Only what is missing is asked for. The moves of a run that was planned with a rotation are known.
    ...(!done ? [] : !isTeam(r.team) ? [button("team", r.id, "Add team")] : r.purpose === "attack" && !r.rotation_text && !playedAsPlanned(workspace, r) ? [button("moves", r.id, "Add moves")] : []),
    ...(r.memberId === context.actor?.memberId ? [new ButtonBuilder().setCustomId(`${JOBS_PREFIX}mine`).setLabel("My next jobs").setStyle(ButtonStyle.Secondary)] : [])];
  return { content: notice, embeds: [embed], components: buttons.length ? [row(...buttons)] : [], allowedMentions: NONE };
}
export const fixModal = (context, r) => hpModal(`${RUN_PREFIX}fixed:${r.id}:${r.revision}`, `Fix ${nameOfLeader(context, r.leader_slot)} C${r.circuit}`,
  { percent: hpPercents(r.hp, context.challenge.roundStats ?? [], r.circuit), tickets: r.tickets || "", note: ownNote(r.notes) });
export const removeCard = (context, r) => ({ content: `Remove your report of **${nameOfLeader(context, r.leader_slot)} C${r.circuit}**? Its tickets and its HP no longer count. You can report the run again.`,
  embeds: [], allowedMentions: NONE, components: [row(button("removeok", r.id, "Remove it", ButtonStyle.Danger), button("open", r.id, "Keep it"))] });

/** A player's reports, newest first, with a menu that opens one to fix, remove or share it. */
export function runsCard(context, memberId) {
  const runs = mapWorkspace(context.workspace).reports.filter((r) => r.memberId === memberId && r.status !== "void")
    .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? ""))).slice(0, 25);
  const what = (r) => `${nameOfLeader(context, r.leader_slot)} C${r.circuit}`;
  const how = (r) => [`day ${r.day}`, STATUS[r.status] ?? tickets(r.tickets), r.cleared ? "cleared" : ""].filter(Boolean).join(" · ");
  const embed = card({ title: `${memberName(context, memberId)}'s runs`, body: runs.map((r) => `${r.cleared ? "✅" : "▫️"} **${what(r)}** ${how(r)}`).join("\n") || "Nothing reported yet." });
  return { content: "", embeds: [embed], allowedMentions: NONE, components: runs.length ? [row(new StringSelectMenuBuilder().setCustomId(`${RUN_PREFIX}open:pick`).setPlaceholder("Open a run to fix, remove or share it")
    .addOptions(runs.map((r) => ({ label: what(r), description: how(r), value: r.id }))))] : [] };
}
