// A member's jobs (/gvg next and the "My jobs & builds" button on posted plans): a picture of their next attacks, each pair with a build
// that's ready to use, and a dropdown that opens the build so they can make it their own. Custom ids: `gvgj1:<action>[:<member slug>]`.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { reportMatchesTeam, savedTeamFor } from "../../shared/damage-chain.mjs";
import { bold, clampText, GRID, INK, loadIcons, MUTED, renderPng, svgPage, text, WARN, wrapText } from "./card-kit.mjs";
import { truncate } from "./domain.mjs";
import { buildSelect, drawTiles, JOBS_PREFIX, loadTiles, TILE_HEIGHT, tileText } from "./pair-tiles.mjs";

export { JOBS_PREFIX };
const W = 1080, PAD = 40;
/** Jobs drawn in the picture; the reply lists the others. */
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
const jobTitle = (job) => `${job.leader} C${job.circuit} #${job.number}`;
const ticketText = (job) => `${job.tickets} ticket${job.tickets === 1 ? "" : "s"}`;
const jobLine = (job) => `**${jobTitle(job)}** ${purposeText(job).toLowerCase()} · ${job.tickets}t · ${job.when}`;

/** `jobs`: [{ leader, weakness, circuit, number, purpose, tickets, when, warn, rule, notes: [text], team: [pair id] }]; `tiles` from loadTiles(). */
export function jobsSvg({ title, subtitle, jobs, tiles, icons = new Map() }) {
  const out = [text(PAD, 60, 30, INK, clampText(title, 30, W - 2 * PAD)[0], bold), text(PAD, 90, 18, MUTED, subtitle)];
  let y = 120;
  for (const job of jobs) {
    out.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${y}" y2="${y}" stroke="${GRID}"/>`);
    y += 40;
    out.push(text(PAD, y, 25, INK, jobTitle(job), bold), text(W - PAD, y, 19, job.warn ? WARN : INK, `${ticketText(job)} · ${job.when}`, `text-anchor="end" ${bold}`));
    y += 27;
    out.push(text(PAD, y, 17, MUTED, [purposeText(job), job.weakness ? `weak to ${job.weakness}` : "", job.rule].filter(Boolean).join(" · ")));
    y += 25;
    for (const note of job.notes) for (const line of clampText(note, 16, W - 2 * PAD, 2)) { out.push(text(PAD, y, 16, INK, line)); y += 23; }
    y -= 8;
    if (job.team.length) { out.push(drawTiles(job.team.map((id) => tiles.get(id)).filter(Boolean), PAD, y, W - 2 * PAD, icons)); y += TILE_HEIGHT; }
    else { out.push(text(PAD, y + 16, 17, WARN, "No team picked for this job yet.")); y += 40; }
  }
  const gym = jobs.some((job) => job.team.some((id) => tiles.get(id)?.ready?.source === "gym"));
  const legend = `${gym ? "Gym build = the gym's build, fitted to your move level. " : ""}Open a build from the menu below to see every cell${gym ? ", or to make it your own" : ""}.`;
  for (const line of wrapText(legend, 15, W - 2 * PAD)) { out.push(text(PAD, y + 14, 15, MUTED, line)); y += 21; }
  return svgPage(W, y + 24, out);
}

export function createJobsFlow({ backend, battle, builds, show, icons = loadIcons, render = renderPng }) {
  /** Picture of `jobs` for a member, as Discord files + dropdown; both empty when something it needs is missing. */
  async function picture({ memberSlug, name, day, jobs }) {
    try {
      const drawn = jobs.slice(0, DRAWN);
      const templates = await backend.teams().catch(() => []) ?? [];
      const tiles = await loadTiles({ backend, battle }, memberSlug, jobs.flatMap((j) => j.team));
      const withNotes = drawn.map((job) => {
        const note = teamNoteFor(job.attempt, templates).trim();
        return { ...job, notes: note && !job.notes.some((n) => n.toLowerCase().includes(note.toLowerCase())) ? [...job.notes, note] : job.notes };
      });
      const select = buildSelect(memberSlug, [...tiles.values()]);
      const components = select ? [select] : [];
      try {
        const images = await icons([...new Set(drawn.flatMap((j) => j.team))].map((id) => [id, tiles.get(id)?.image]));
        const svg = jobsSvg({ title: `${name}'s next jobs`, subtitle: `Day ${day} · ${jobs.length} job${jobs.length === 1 ? "" : "s"} left in the plan`, jobs: withNotes, tiles, icons: images });
        const alt = drawn.map((j) => `${jobTitle(j)}, ${purposeText(j)}, ${ticketText(j)}, ${j.when}: ${j.team.map((id) => `${tiles.get(id).name} (${tileText(tiles.get(id))})`).join("; ") || "no team yet"}`).join(". ");
        return { files: [{ attachment: await render(svg), name: "jobs.png", description: alt.slice(0, 1000) }], components };
      } catch (error) {
        console.error(`Jobs picture failed: ${error?.message ?? error}`);
        return { files: [], components };
      }
    } catch (error) {
      console.error(`Jobs with builds unavailable: ${error?.message ?? error}`);
      return { files: [], components: [] };
    }
  }

  return {
    /** Answer a deferred interaction with `head` (tickets, attacks in progress) and the member's open jobs. */
    async reply(interaction, { head, memberSlug, name, day, jobs }) {
      const { files, components } = jobs.length ? await picture({ memberSlug, name, day, jobs }) : { files: [], components: [] };
      const rest = files.length ? jobs.slice(DRAWN) : jobs;
      const lines = rest.slice(0, LISTED).map(jobLine);
      if (rest.length > LISTED) lines.push(`…and ${rest.length - LISTED} more in the planner.`);
      const list = !jobs.length ? "\n**Upcoming**\nNo pending attempts." : lines.length ? `\n**${files.length ? "After these" : "Upcoming"}**\n${lines.join("\n")}` : "";
      await interaction.editReply({ content: truncate(head + list), files, components, allowedMentions: { parse: [] } });
    },
    /** "My jobs & builds" on a posted plan, and the build dropdown. Both answer privately and leave the message as it is. */
    async component(interaction, { context: getContext }) {
      const [action, memberSlug] = interaction.customId.slice(JOBS_PREFIX.length).split(":");
      if (!["mine", "build"].includes(action)) throw new Error("This card is from an older version of the bot. Run /gvg next again.");
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const context = await getContext();
      if (action === "mine") await show(interaction, context);
      else await builds.open(interaction, context, { memberSlug, pairId: interaction.values?.[0] });
    },
  };
}
