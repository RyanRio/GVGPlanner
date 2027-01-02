// The damage engine as the site's own code takes it (BattleKit in src/lib/battle-engine.ts), from BattlePlanner's files instead of the
// network. For worker threads, after loadTypeScript (ts-hooks.mjs). `root`: a BattlePlanner checkout. `dataDir`: public/battle-data, only
// needed for gear.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const cantLoad = (error) => new Error(`This Node (${process.version}) can't load the planner's TypeScript; run the bot on Node 23.6 or newer. (${error?.code ?? error?.message ?? "import failed"})`);

export async function loadSiteKit({ root, dataDir = null, engine, buildPairCrosswalk }) {
  const json = async (name) => JSON.parse(await readFile(join(root, "data", "normalized", name), "utf8"));
  const [{ pairs }, catalog] = await Promise.all([json("structured-pairs.json"), json("mechanics-catalog.json")]);
  const byId = new Map(pairs.map((p) => [p.id, p]));
  let gear = null;
  return {
    engine, index: pairs, manifest: {},
    mechanics: { passives: engine.resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((g) => [g.abilityId, g.mechanic])) },
    crosswalk: (ids) => buildPairCrosswalk(ids, pairs),
    loadPair: async (id) => byId.get(id),
    gearCatalog: async () => (dataDir ? (gear ??= readFile(join(dataDir, "gear-catalog.json"), "utf8").then((raw) => engine.loadGearCatalog(JSON.parse(raw)),
      () => { throw new Error("No gear catalog on the bot host: run npm.cmd run battle:data."); })) : null),
  };
}
