// Worker thread for /rotation: plays saved rotations with the site's own code (src/lib/max-rotation.ts) and writes them as text
// (src/lib/rotation-text.ts), so the bot and "Copy as text" on the site say the same.
// workerData: { root, runs: [{ pairIds, tickets, shared, recipe, weakness, attack }], builds, names: pair id → trainer }. Answers { texts } or { error }.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { DEFAULT_TICKETS } from "../../shared/challenge-export.mjs";
import { loadTypeScript } from "./ts-hooks.mjs";

const { root, runs, builds, names } = workerData;

async function loadSite() {
  loadTypeScript(root);
  try {
    const [engine, { playAtMax }, { rotationText }, { readRecipe }, { buildPairCrosswalk }] = await Promise.all([
      import("../../battle-engine/entry.ts"), import("../../src/lib/max-rotation.ts"), import("../../src/lib/rotation-text.ts"), import("../../src/lib/rotation-replay.ts"), import("../../src/lib/battle-engine-bridge.ts"),
    ]);
    return { engine, playAtMax, rotationText, readRecipe, buildPairCrosswalk };
  } catch (error) {
    throw new Error(`This Node (${process.version}) can't load the planner's TypeScript; run the bot on Node 23.6 or newer. (${error?.code ?? error?.message ?? "import failed"})`);
  }
}

/** The site's BattleKit (src/lib/battle-engine.ts) from BattlePlanner's own files. */
async function loadKit({ engine, buildPairCrosswalk }) {
  const json = async (name) => JSON.parse(await readFile(join(root, "data", "normalized", name), "utf8"));
  const [{ pairs }, catalog] = await Promise.all([json("structured-pairs.json"), json("mechanics-catalog.json")]);
  const byId = new Map(pairs.map((p) => [p.id, p]));
  return {
    engine, index: pairs, manifest: {},
    mechanics: { passives: engine.resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((g) => [g.abilityId, g.mechanic])) },
    crosswalk: (ids) => buildPairCrosswalk(ids, pairs),
    loadPair: async (id) => byId.get(id),
    gearCatalog: async () => null,
  };
}

/** The order and its boosts don't depend on the enemy's numbers, so any enemy with the right weakness will do. */
function anyBattle(weakness) {
  const unit = (position) => ({ position, hp: null, attack: 300, defense: 100, specialAttack: 300, specialDefense: 100, speed: 300, weakness, focus: null, passives: [], adjustments: [], damageReduction: null });
  return { circuit: 1, slot: 1, rule: null, units: [unit("center"), unit("sides")] };
}

try {
  const site = await loadSite();
  const kit = await loadKit(site);
  const texts = [];
  let last = null;
  for (const { pairIds, tickets, shared, recipe: stored, weakness, attack } of runs) {
    const read = site.readRecipe(stored);
    // The order doesn't depend on gear either, and the bot reads no gear catalog.
    const recipe = read && { ...read, gear: undefined, next: read.next?.map((a) => ({ ...a, gear: undefined })) };
    if (!recipe) throw new Error("This rotation was saved without its steps. Open it on the site and save it again.");
    // The attacks of a chain come in order, and each goes on from the one before.
    const source = { pairIds, tickets, shared, team: null, saved: { recipe }, attack: attack ?? 0, before: attack ? last : null };
    last = source;
    const run = await site.playAtMax(source, {
      battles: [anyBattle(weakness)], slot: 1, circuit: 1, ticketTable: DEFAULT_TICKETS, leaderType: weakness, cheer: false, noGear: true,
      access: { builds, gearSets: [], teamGear: [] }, catalog: { byId: new Map(pairIds.map((id) => [id, { label: names[id] ?? id }])) },
    }, kit);
    texts.push(site.rotationText(run, (id) => names[id] ?? id));
  }
  parentPort.postMessage({ texts });
} catch (error) {
  parentPort.postMessage({ error: error?.message ?? "The rotation couldn't be played." });
}
