// A member's jobs (/gvg next and the "My jobs & builds" button on posted plans): a picture of their next attacks, each pair with a build
// that's ready to use, and a dropdown that opens the build so they can make it their own. Custom ids: `gvgj1:<action>[:<member slug>]`.
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { reportMatchesTeam, savedTeamFor } from "../../shared/damage-chain.mjs";
import { bold, clampText, GRID, INK, loadIcons, MUTED, renderPng, svgPage, text, WARN, wrapText } from "./card-kit.mjs";
import { truncate } from "./domain.mjs";
import { hpModal, readHpModal } from "./run-cards.mjs";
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
const jobTitle = (job) => `${job.leader} C${job.circuit}`;
const ticketText = (job) => `${job.tickets} ticket${job.tickets === 1 ? "" : "s"}`;
const jobLine = (job) => `**${jobTitle(job)}** ${purposeText(job).toLowerCase()} · ${ticketText(job)} · ${job.when}`;
/** A job's lines when there is no picture that says it. */
const jobDetails = (job) => [`${jobLine(job)}`, `   ${job.ready ? "🟢" : "⏳"} ${job.status}`, ...[job.play, job.expects && `Before it, the enemies should have ${job.expects}`].filter(Boolean).map((t) => `   ▸ ${t}`)].join("\n");
const READY = "#8fd19e";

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

/** `jobs`: [{ leader, weakness, circuit, number, purpose, tickets, when, warn, ready, status, play, expects, rule, notes: [text], team: [pair id] }]; `tiles` from loadTiles(). */
export function jobsSvg({ title, subtitle, jobs, tiles, icons = new Map() }) {
  const out = [text(PAD, 60, 30, INK, clampText(title, 30, W - 2 * PAD)[0], bold), text(PAD, 90, 18, MUTED, subtitle)];
  let y = 120;
  for (const job of jobs) {
    out.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${y}" y2="${y}" stroke="${GRID}"/>`);
    y += 40;
    out.push(text(PAD, y, 25, INK, jobTitle(job), bold), text(W - PAD, y, 19, job.warn ? WARN : INK, `${ticketText(job)} · ${job.when}`, `text-anchor="end" ${bold}`));
    y += 27;
    out.push(text(PAD, y, 17, MUTED, [purposeText(job), job.weakness ? `weak to ${job.weakness}` : "", job.rule].filter(Boolean).join(" · ")));
    y += 26;
    if (job.status) { out.push(text(PAD, y, 18, job.ready ? READY : WARN, clampText(job.status, 18, W - 2 * PAD)[0], bold)); y += 26; }
    if (job.play) for (const line of clampText(job.play, 18, W - 2 * PAD, 2)) { out.push(text(PAD, y, 18, INK, line, bold)); y += 25; }
    if (job.expects) for (const line of clampText(`Before it, the enemies should have ${job.expects}`, 16, W - 2 * PAD, 2)) { out.push(text(PAD, y, 16, MUTED, line)); y += 23; }
    for (const note of job.notes) for (const line of clampText(note, 16, W - 2 * PAD, 2)) { out.push(text(PAD, y, 16, INK, line)); y += 23; }
    y -= 8;
    if (job.team.length) { out.push(drawTiles(job.team.map((id) => tiles.get(id)).filter(Boolean), PAD, y, W - 2 * PAD, icons)); y += TILE_HEIGHT; }
    else { out.push(text(PAD, y + 16, 17, WARN, job.play ? "No team picked: any team that does this is fine." : "No team picked for this job yet.")); y += 40; }
  }
  const gym = jobs.some((job) => job.team.some((id) => tiles.get(id)?.ready?.source === "gym"));
  const legend = `${gym ? "Gym build = the gym's build, fitted to your move level. " : ""}Open a build from the menu below to see every cell${gym ? ", or to make it your own" : ""}.`;
  for (const line of wrapText(legend, 15, W - 2 * PAD)) { out.push(text(PAD, y + 14, 15, MUTED, line)); y += 21; }
  return svgPage(W, y + 24, out);
}

export function createJobsFlow({ backend, battle, builds, show, showRuns, moves, report, icons = loadIcons, render = renderPng }) {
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
        const svg = jobsSvg({ title: `${name}'s next jobs`, subtitle: `Day ${day} · ${jobs.length} job${jobs.length === 1 ? "" : "s"} left`, jobs: withNotes, tiles, icons: images });
        const alt = drawn.map((j) => `${jobTitle(j)}, ${purposeText(j)}, ${ticketText(j)}, ${j.when}${j.status ? `, ${j.status}` : ""}${j.play ? `, ${j.play}` : ""}: ${j.team.map((id) => `${tiles.get(id).name} (${tileText(tiles.get(id))})`).join("; ") || "no team yet"}`).join(". ");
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
    /** Answer a deferred interaction with `head` (tickets, attacks in progress) and the member's open jobs. `mine`: they are the presser's own. */
    async reply(interaction, { head, memberSlug, name, day, jobs, mine }) {
      const { files, components } = jobs.length ? await picture({ memberSlug, name, day, jobs }) : { files: [], components: [] };
      const drawn = jobs.slice(0, DRAWN), rest = jobs.slice(DRAWN);
      const lines = rest.slice(0, LISTED).map(jobLine);
      if (rest.length > LISTED) lines.push(`…and ${rest.length - LISTED} more in the planner.`);
      const text = [head, !jobs.length ? "No jobs left for you in the plan." : files.length ? "" : drawn.map(jobDetails).join("\n"), lines.length ? `**After these**\n${lines.join("\n")}` : ""].filter(Boolean).join("\n");
      const own = mine ? [...jobButtons(drawn), new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${JOBS_PREFIX}runs`).setLabel("My reported runs").setStyle(ButtonStyle.Secondary))] : [];
      await interaction.editReply({ content: truncate(text), embeds: [], files, components: [...own.slice(0, -1), ...components, ...own.slice(-1)], allowedMentions: { parse: [] } });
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
      if (!["mine", "build", "runs", "moves", "reported"].includes(action)) throw new Error("This card is from an older version of the bot. Run /gvg next again.");
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const typed = action === "reported" ? readHpModal(interaction.fields) : null, context = await getContext();
      if (action === "mine") await show(interaction, context);
      else if (action === "runs") await showRuns(interaction, context);
      else if (action === "moves") await moves(interaction, context, job);
      else if (action === "reported") await report(interaction, context, { ...job, ...typed });
      else await builds.open(interaction, context, { memberSlug: rest[0], pairId: interaction.values?.[0] });
    },
  };
}
