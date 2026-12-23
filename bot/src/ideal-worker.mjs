// Worker thread for /compare: loads BattlePlanner's engine and works out the comparison, so a slow team search never holds up the bot.
// workerData: { root, pairs: [{ id, partners: [id, id] | null }], setup } with SyncPairsTracker ids. Answers { rows } or { error }.
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { compareIdeal } from "../../shared/ideal-damage.mjs";

async function loadKit(root) {
  let engine;
  try {
    // BattlePlanner's sources import each other as ".js"; Node runs the ".ts" files themselves.
    registerHooks({
      resolve(specifier, context, next) {
        try {
          return next(specifier, context);
        } catch (error) {
          if (/^\.\.?\/.*\.js$/.test(specifier)) return next(specifier.replace(/\.js$/, ".ts"), context);
          throw error;
        }
      },
    });
    const files = ["scenario", "optimize-grid", "action-damage", "forms", "multistrike", "resolve-passives"];
    engine = Object.assign({}, ...(await Promise.all(files.map((f) => import(pathToFileURL(join(root, "src", "engine", `${f}.ts`)).href)))));
  } catch (error) {
    throw new Error(`This Node (${process.version}) can't load BattlePlanner's TypeScript; run the bot on Node 23.6 or newer. (${error?.code ?? error?.message ?? "import failed"})`);
  }
  if (!engine.optimizeGridForScore || !engine.circleMultiplier) throw new Error("The BattlePlanner checkout on the bot host is too old (git submodule update --init vendor/battleplanner).");
  const json = async (name) => JSON.parse(await readFile(join(root, "data", "normalized", name), "utf8"));
  const [{ pairs }, catalog] = await Promise.all([json("structured-pairs.json"), json("mechanics-catalog.json")]);
  return {
    engine, pairs,
    mechanics: { passives: engine.resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((g) => [g.abilityId, g.mechanic])) },
    passiveTexts: new Map(catalog.passives.map((p) => [p.id, p])),
  };
}

try {
  const kit = await loadKit(workerData.root);
  const byId = new Map(kit.pairs.map((p) => [p.trackerPairId, p]));
  const find = (id) => byId.get(id) ?? (() => { throw new Error(`No battle data for pair ${id} yet.`); })();
  const wanted = workerData.pairs.map((p) => ({ pair: find(p.id), partners: p.partners?.map(find) ?? null }));
  parentPort.postMessage({ rows: compareIdeal(kit, wanted, { setup: workerData.setup }) });
} catch (error) {
  parentPort.postMessage({ error: error?.message ?? "The comparison failed." });
}
