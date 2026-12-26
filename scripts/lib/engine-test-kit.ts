// The battle kit of src/lib/battle-engine.ts for tests: the engine's sources and public/battle-data, read from disk.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BattleKit, EngineIndexPair, EnginePair } from "../../src/lib/battle-engine";
import { buildPairCrosswalk } from "../../src/lib/battle-engine-bridge";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";

const root = findBattlePlannerRoot();
const dataDir = join("public", "battle-data");
export const skip = root && existsSync(join(dataDir, "manifest.json")) ? false : "needs a BattlePlanner checkout and npm.cmd run battle:data";
const json = (file: string) => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

export async function testKit(): Promise<BattleKit> {
  const mod = (file: string) => import(pathToFileURL(join(root!, "src", file)).href);
  const parts = await Promise.all(["action-damage", "battle-state", "pair-mechanics", "resolve-passives", "grid", "gear", "battle-session", "proc-chance"].map((f) => mod(`engine/${f}.ts`)).concat(mod("search/rotation-search.ts"), mod("search/rotation-builds.ts"), mod("search/gauge-gain.ts"), mod("search/turn-order.ts"), mod("domain/lucky-skills.ts"), mod("domain/gear.ts")));
  const engine = Object.assign({ available: true }, ...parts.map((p) => ({ ...p })));
  const index = json("index.json") as EngineIndexPair[];
  const raw = json("mechanics.json");
  const mechanics = { passives: engine.resolvePassiveMechanics(raw.passives), gridAbilities: new Map(raw.gridAbilities.map((g: { abilityId: string; mechanic: unknown }) => [g.abilityId, g.mechanic])) };
  return {
    engine, index, manifest: json("manifest.json"), mechanics, gaugeGain: engine.gaugeGains(mechanics, raw.passives),
    passiveNames: new Map(), passiveTexts: new Map(), gridMechanics: new Map(),
    crosswalk: (ids) => buildPairCrosswalk(ids, index),
    loadPair: async (id) => json(`pairs/${id}.json`) as EnginePair,
    gearCatalog: async () => engine.loadGearCatalog(json("gear-catalog.json")),
  };
}
