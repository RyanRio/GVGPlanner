// BattlePlanner's engine and data as shared/ideal-damage.mjs needs them. `root`: a BattlePlanner checkout.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadTypeScript } from "./ts-hooks.mjs";

export async function loadKit(root) {
  let engine;
  try {
    loadTypeScript(root);
    const files = ["scenario", "optimize-grid", "action-damage", "forms", "multistrike", "resolve-passives", "pair-moves", "move-uses"];
    engine = Object.assign({}, ...(await Promise.all(files.map((f) => import(pathToFileURL(join(root, "src", "engine", `${f}.ts`)).href)))));
  } catch (error) {
    throw new Error(`This Node (${process.version}) can't load BattlePlanner's TypeScript; run the bot on Node 23.6 or newer. (${error?.code ?? error?.message ?? "import failed"})`);
  }
  if (!engine.optimizeGridForScore || !engine.circleMultiplier || !engine.usesAroundSync) throw new Error("The BattlePlanner checkout on the bot host is too old (git submodule update --init vendor/battleplanner).");
  const json = async (name) => JSON.parse(await readFile(join(root, "data", "normalized", name), "utf8"));
  const [{ pairs }, catalog] = await Promise.all([json("structured-pairs.json"), json("mechanics-catalog.json")]);
  return {
    engine, pairs,
    mechanics: { passives: engine.resolvePassiveMechanics(catalog.passives), gridAbilities: new Map(catalog.gridAbilities.map((g) => [g.abilityId, g.mechanic])) },
    passiveTexts: new Map(catalog.passives.map((p) => [p.id, p])),
  };
}
