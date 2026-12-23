// /compare: damage of pairs under ideal conditions, as a picture. The rules are in shared/ideal-damage.mjs (docs/IDEAL-DAMAGE.md), the
// numbers come from BattlePlanner's engine in a worker thread (ideal-worker.mjs), the picture from compare-card.mjs.
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { SlashCommandBuilder } from "discord.js";
import { DEFAULT_SETUP, SETUP_LIMITS } from "../../shared/ideal-damage.mjs";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { compareSvg, compareText, loadIcons, renderPng } from "./compare-card.mjs";
import { postPublicly } from "./fun.mjs";
import { pairChoices, pairListChoices, resolvePairList, resolvePairRef } from "./pairs.mjs";

export const COMPARE_COMMAND = "compare";
const PAIRS = [1, 2, 3, 4];
const TIMEOUT_MS = 120_000;

const knob = (name, key, description) => (o) =>
  o.setName(name).setDescription(`${description} (default ${DEFAULT_SETUP[key]})`).setMinValue(SETUP_LIMITS[key][0]).setMaxValue(SETUP_LIMITS[key][1]);
const compareCommand = new SlashCommandBuilder()
  .setName(COMPARE_COMMAND)
  .setDescription("Compare pairs' damage with everything prepared: best team, field, circles and buffs")
  .setDMPermission(false);
for (const i of PAIRS)
  compareCommand.addStringOption((o) => o.setName(`pair${i}`).setDescription(i === 1 ? "Sync pair (type to search)" : "Another sync pair").setRequired(i === 1).setAutocomplete(true).setMaxLength(100));
compareCommand
  .addStringOption((o) => o.setName("attack").setDescription("What to compare (default: sync move)").addChoices({ name: "Sync move", value: "sync" }, { name: "Strongest move", value: "move" }))
  .addIntegerOption(knob("sync_buffs", "syncBuffs", "Sync buffs"))
  .addIntegerOption(knob("up_next", "next", "Sync Move (or Physical/Special Moves) ↑ Next"))
  .addIntegerOption(knob("rebuff", "rebuff", "Type rebuff ranks on the target before the team's own"))
  .addIntegerOption(knob("gear", "gear", "Gear's damage boost in %"))
  .addIntegerOption(knob("gear_stat", "gearStat", "Gear's Atk or Sp. Atk"))
  .addIntegerOption(knob("cheer", "cheer", "Cheer from an earlier player in %; Pomatools uses 50"))
  .addIntegerOption(knob("awakening", "awakening", "Superawakening level where a pair has it"));
for (const i of PAIRS)
  compareCommand.addStringOption((o) => o.setName(`team${i}`).setDescription(`Two partners for pair${i}, comma-separated (default: its best team)`).setAutocomplete(true).setMaxLength(100));
compareCommand.addBooleanOption((o) => o.setName("post").setDescription("Post it publicly in this channel (default: only you see it)"));
export { compareCommand };

/** Runs the comparison in its own thread. */
export function runComparison(request, { root = findBattlePlannerRoot(fileURLToPath(new URL("../../", import.meta.url))), timeoutMs = TIMEOUT_MS } = {}) {
  if (!root) return Promise.reject(new Error("No BattlePlanner checkout on the bot host (git submodule update --init vendor/battleplanner)."));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./ideal-worker.mjs", import.meta.url), { workerData: { ...request, root } });
    const timer = setTimeout(() => finish(reject, new Error("The comparison took too long. Try fewer pairs, or choose their teams.")), timeoutMs);
    const finish = (settle, value) => { clearTimeout(timer); settle(value); void worker.terminate(); };
    worker.once("message", (m) => (m.error ? finish(reject, new Error(m.error)) : finish(resolve, m.rows)));
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", () => finish(reject, new Error("The comparison stopped unexpectedly.")));
  });
}

/** Command options → { pairs, setup }; names are matched as in /gvg team. */
export function compareRequest(options, catalog) {
  const pairs = PAIRS.flatMap((i) => {
    if (!options[`pair${i}`]) {
      if (options[`team${i}`]) throw new Error(`team${i} needs pair${i}.`);
      return [];
    }
    const { id, label } = resolvePairRef(catalog, options[`pair${i}`]);
    const partners = options[`team${i}`] ? resolvePairList(catalog, options[`team${i}`]) : null;
    if (partners && (partners.length !== 2 || partners.includes(id))) throw new Error(`Choose two different partners for ${label}.`);
    return [{ id, partners }];
  });
  // The same pair twice is fine with different teams.
  if (new Set(pairs.map((p) => JSON.stringify(p))).size !== pairs.length) throw new Error("Choose different pairs, or give the same pair different teams.");
  const setup = { attack: options.attack ?? DEFAULT_SETUP.attack };
  for (const [key, option] of Object.entries({ syncBuffs: "sync_buffs", next: "up_next", rebuff: "rebuff", gear: "gear", gearStat: "gear_stat", cheer: "cheer", awakening: "awakening" })) setup[key] = options[option] ?? DEFAULT_SETUP[key];
  return { pairs, setup };
}

export function createCompareFlow(backend, { run = runComparison, icons = loadIcons, render = renderPng } = {}) {
  // One at a time: a team search keeps a processor core busy for seconds.
  let last = Promise.resolve();
  const queued = (job) => { const next = last.then(job, job); last = next.catch(() => {}); return next; };
  return {
    async autocomplete(focus) {
      if (/^pair[1-4]$/.test(focus.name)) return pairChoices(await backend.pairCatalog(), [], focus.value);
      if (/^team[1-4]$/.test(focus.name)) return pairListChoices(await backend.pairCatalog(), focus.value);
      return [];
    },
    async command(interaction, options) {
      const catalog = await backend.pairCatalog();
      const request = compareRequest(options, catalog);
      const rows = await queued(() => run(request));
      const summary = compareText(rows);
      let files = [];
      try {
        const images = await icons(rows.map((r) => [r.pairId, catalog.find((p) => p.id === r.pairId)?.image]));
        files = [{ attachment: await render(compareSvg(rows, images)), name: "compare.png", description: summary.replaceAll("*", "").slice(0, 1000) }];
      } catch (error) {
        console.error(`/compare picture failed: ${error?.message ?? error}`);
      }
      const content = files.length ? "" : summary.slice(0, 1990);
      if (options.post) await postPublicly(interaction, content, "Posted the comparison.", files);
      else await interaction.editReply({ content, files, allowedMentions: { parse: [] } });
    },
  };
}
