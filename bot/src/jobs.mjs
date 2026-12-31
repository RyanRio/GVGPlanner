// A member's jobs (/gvg next and the "My jobs & builds" button on posted plans): a card per attack with what to do and a picture of its
// pairs, each with the rotation's grid (else the build that's ready to use), and a dropdown that opens it. Custom ids: `gvgj1:<action>[:<member slug>]`.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { reportMatchesTeam, savedTeamFor } from "../../shared/damage-chain.mjs";
import { loadIcons, renderPng } from "./card-kit.mjs";
import { truncate } from "./domain.mjs";
import { card, COLORS } from "./embeds.mjs";
import { hpModal, readHpModal, readShotModal, shotModal } from "./run-cards.mjs";
import { buildSelect, JOBS_PREFIX, jobTiles, loadTiles, stripSvg, tileText } from "./pair-tiles.mjs";
import { shortPair } from "./pairs.mjs";

export { JOBS_PREFIX };
/** Jobs with a card of their own; the others are listed. */
export const DRAWN = 3;
const LISTED = 8;

/** The saved team's own notes for an attempt: the team its notes name, else the one its pairs match. */
export function teamNoteFor(attempt, templates) {
  const named = templates.find((t) => t.name.trim().toLowerCase() === String(attempt.notes ?? "").trim().toLowerCase() && reportMatchesTeam(t, attempt.team));
  return (named ?? savedTeamFor(attempt.team ?? [], attempt.purpose, templates))?.notes ?? "";
}

/** The button for posted plans, or [] in a channel where the bot wouldn't answer it. */
export function jobsButton(config, channelId) {
  if (!config.allowAllChannels && !config.channelIds?.includes(channelId)) return [];
  return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${JOBS_PREFIX}mine`).setLabel("My jobs & builds").setStyle(ButtonStyle.Primary))];
}

const purposeText = (job) => ({ setup: "Setup", cheer: "Cheer" })[job.purpose] ?? "Attack";
const jobTitle = (job) => `${job.leader} C${job.circuit}`;
const ticketText = (job) => `${job.tickets} ticket${job.tickets === 1 ? "" : "s"}`;
const jobLine = (job) => `**${jobTitle(job)}** ${purposeText(job).toLowerCase()} · ${ticketText(job)} · ${job.when}`;

const button = (action, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`${JOBS_PREFIX}${action}`).setLabel(label).setStyle(style);
/** Reporting without a job's own button, which works for every run. */
export const reportButtons = () => [button("shot", "Report with a screenshot"), button("runs", "My reported runs")];
/** What the start card offers. On a phone a button is a lot easier than a command. */
export const startButtons = () => [new ActionRowBuilder().addComponents(button("mine", "My jobs", ButtonStyle.Primary), button("ask", "Report a run", ButtonStyle.Success), button("plan", "Today's plan"), button("online", "Who's on"), button("rotations", "Rotations"))];

/** Buttons for the jobs shown: report one, or read its moves. Only for the player whose jobs they are. */
export function jobButtons(jobs) {
  // Two jobs on one battle are told apart by what they are.
  const twice = (job) => jobs.filter((j) => jobTitle(j) === jobTitle(job)).length > 1;
  const name = (job) => `${jobTitle(job)}${twice(job) ? ` ${purposeText(job).toLowerCase()}` : ""}`.slice(0, 60);
  const one = (action, label, style) => (job) => {
    const id = `${JOBS_PREFIX}${action}:${job.slot}:${job.circuit}:${job.tickets}:${job.attempt.id}`;
    return id.length > 100 ? [] : [new ButtonBuilder().setCustomId(id).setLabel(`${label} ${name(job)}`).setStyle(style(job))];
  };
  const report = jobs.flatMap(one("report", "Report", (job) => (job.ready ? ButtonStyle.Success : ButtonStyle.Secondary)));
  const moves = jobs.filter((job) => job.hasMoves).flatMap(one("moves", "Moves:", () => ButtonStyle.Primary));
  return [report, moves].filter((r) => r.length).map((r) => new ActionRowBuilder().addComponents(...r));
}

/** A job as a card. Everything to read is text: a picture is too small for it on a phone. `job` as showJobs() makes it. */
export function jobCard(job, { team = [], picture = null } = {}) {
  const [state, ...more] = job.status.split(" · ");
  const pairs = team.length ? `**Team** ${team.join(", ")}` : job.play ? "Any team that does this is fine." : "No team picked for this job yet.";
  const embed = card({
    color: job.ready ? COLORS.good : COLORS.check, title: `${job.ready ? "🟢" : "⏳"} ${jobTitle(job)} · ${purposeText(job).toLowerCase()} · ${ticketText(job)}`,
    body: [[job.weakness ? `${job.weakness} weak` : "", job.rule, `${job.warn && !job.when.includes("⚠") ? "⚠ " : ""}${job.when}`].filter(Boolean).join(" · "),
      `**${state}**${more.length ? ` · ${more.join(" · ")}` : ""}`, job.play ? `▸ **${job.play}**` : "", job.expects ? `Before it, the enemies should have ${job.expects}` : "",
      ...job.notes.map((n) => `> ${n.length > 300 ? `${n.slice(0, 299)}…` : n}`), pairs].filter(Boolean).join("\n"),
  });
  return picture ? embed.setImage(`attachment://${picture}`) : embed;
}

/** Every build once: a pair that two jobs' rotations have different grids for is there twice, each with its job. */
function differentTiles(jobs, teams) {
  const seen = new Map();
  teams.forEach((team, i) => team.forEach((tile) => {
    const { build, source } = tile.ready ?? {}, key = [tile.pairId, ...(source === "rotation" ? [...build.gridCellIds].sort().concat(build.luckySkillId ?? "") : [])].join();
    if (!seen.has(key)) seen.set(key, source === "rotation" ? { ...tile, job: jobTitle(jobs[i]) } : tile);
  }));
  return [...seen.values()];
}

export function createJobsFlow({ backend, battle, builds, show, showRuns, moves, jobGrid, report, menu = {}, icons = loadIcons, render = renderPng }) {
  /** The cards of `jobs` for a member, each with a picture of its pairs, and the dropdown that opens a build. Without the builds or the pictures the cards still say what to do. */
  async function cards(memberSlug, jobs) {
    const drawn = jobs.slice(0, DRAWN), files = [];
    let tiles = new Map(), teams = [], select = null, templates = [], images = new Map(), catalog = [];
    try {
      [templates, tiles, catalog] = await Promise.all([backend.teams().then((t) => t ?? [], () => []), loadTiles({ backend, battle }, memberSlug, jobs.flatMap((j) => j.team)), backend.pairCatalog()]);
      teams = await Promise.all(jobs.map((j) => jobTiles(battle, tiles, j)));
      select = buildSelect(memberSlug, differentTiles(jobs, teams));
      images = await icons([...new Set(drawn.flatMap((j) => j.team))].map((id) => [id, tiles.get(id)?.image]));
    } catch (error) {
      console.error(`Jobs with builds unavailable: ${error?.message ?? error}`);
    }
    const embeds = await Promise.all(drawn.map(async (job, i) => {
      const note = teamNoteFor(job.attempt, templates).trim(), team = teams[i] ?? [], name = `job${i + 1}.png`;
      const notes = note && !job.notes.some((n) => n.toLowerCase().includes(note.toLowerCase())) ? [...job.notes, note.replace(/\s+/g, " ")] : job.notes;
      let picture = null;
      if (team.length) try {
        files.push({ attachment: await render(stripSvg(team, images)), name, description: `${jobTitle(job)}: ${team.map((t) => `${t.name} (${tileText(t)})`).join("; ")}`.slice(0, 1000) });
        picture = name;
      } catch (error) {
        console.error(`Jobs picture failed: ${error?.message ?? error}`);
      }
      return jobCard({ ...job, notes }, { team: job.team.map((id) => shortPair(catalog, id, tiles.get(id)?.name ?? job.labels?.[id])), picture });
    }));
    return { embeds, files, components: select ? [select] : [] };
  }

  return {
    /** Answer a deferred interaction with `head` (tickets, attacks in progress) and the member's open jobs. `mine`: they are the presser's own. */
    async reply(interaction, { head, memberSlug, name, day, jobs, mine }) {
      const { embeds, files, components } = await cards(memberSlug, jobs);
      const rest = jobs.slice(DRAWN), lines = rest.slice(0, LISTED).map(jobLine);
      if (rest.length > LISTED) lines.push(`…and ${rest.length - LISTED} more. \`/gvg plan mine:True\` shows them by day.`);
      if (lines.length) embeds.push(card({ title: "After these", body: lines.join("\n"), color: COLORS.quiet }));
      const own = mine ? [...jobButtons(jobs.slice(0, DRAWN)), ...components, new ActionRowBuilder().addComponents(...reportButtons())] : components;
      await interaction.editReply({ content: truncate([head, jobs.length ? "" : "No jobs left for you in the plan."].filter(Boolean).join("\n")), embeds, files, components: own, allowedMentions: { parse: [] } });
    },
    /** "My jobs & builds" on a posted plan, and what is under a member's own jobs. They answer privately and leave the message as it is. */
    async component(interaction, { context: getContext }) {
      const [action, ...rest] = interaction.customId.slice(JOBS_PREFIX.length).split(":");
      const [slot, circuit, tickets, ...id] = rest, job = { slot: Number(slot), circuit: Number(circuit), tickets, attemptId: id.join(":") };
      // Discord only takes a form as the first answer, so nothing is loaded before it.
      if (action === "report") {
        await interaction.showModal(hpModal(`${JOBS_PREFIX}reported:${rest.join(":")}`, interaction.component?.label ?? "Report your run", { tickets }));
        return;
      }
      if (action === "shot") {
        await interaction.showModal(shotModal(`${JOBS_PREFIX}shotsent`));
        return;
      }
      // The pages of a private plan replace each other.
      if (action === "page") {
        await interaction.deferUpdate();
        await menu.page(interaction, await getContext(), rest);
        return;
      }
      if (!["mine", "build", "runs", "moves", "reported", "shotsent", "ask", "plan", "online", "rotations"].includes(action)) throw new Error("This card is from an older version of the bot. Run /gvg next again.");
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const typed = action === "reported" ? readHpModal(interaction.fields) : action === "shotsent" ? readShotModal(interaction.fields) : null, context = await getContext();
      if (action === "mine") await show(interaction, context);
      else if (action === "runs") await showRuns(interaction, context);
      else if (action === "moves") await moves(interaction, context, job);
      else if (action === "reported") await report(interaction, context, { ...job, ...typed });
      else if (action === "shotsent") await menu.shot(interaction, context, typed);
      else if (menu[action]) await menu[action](interaction, context);
      else {
        const [attemptId, pairId] = String(interaction.values?.[0] ?? "").split("~");
        if (pairId) await builds.showRotation(interaction, context, { memberSlug: rest[0], pairId, ...(await jobGrid(context, attemptId, pairId)) });
        else await builds.open(interaction, context, { memberSlug: rest[0], pairId: attemptId });
      }
    },
  };
}
