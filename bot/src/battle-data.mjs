// BattlePlanner pieces /gvg build needs on the bot host: the PoMaTools link decoder, grid validation and the lucky
// skill list (BattlePlanner's own TypeScript, loaded with Node's built-in type stripping, Node 23.6+), plus the
// generated per-pair grids in public/battle-data (npm.cmd run battle:data). The pair crosswalk is the planner's
// buildPairCrosswalk (src/lib/battle-engine-bridge.ts), so GVGPlanner and the bot join pairs the same way.
// Nothing loads until first use; when something is missing the bot keeps working and says why (links are then
// stored without being decoded).
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { describeCell, gridTextMoves } from "../../shared/sync-grid.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export function createBattleData({ battleDataDir = "", root = repoRoot, importer = (file) => import(pathToFileURL(file).href) } = {}) {
  const dataDir = resolve(root, battleDataDir || join("public", "battle-data"));
  let kit = null;
  const pairs = new Map();

  async function load() {
    kit ??= (async () => {
      const bp = findBattlePlannerRoot(root);
      if (!bp) throw new Error("No BattlePlanner checkout on the bot host (git submodule update --init vendor/battleplanner).");
      let engine;
      try {
        const [link, grid, lucky, bridge] = await Promise.all([
          importer(join(bp, "src", "importers", "pomatools-link.ts")),
          importer(join(bp, "src", "engine", "grid.ts")),
          importer(join(bp, "src", "domain", "lucky-skills.ts")),
          importer(join(root, "src", "lib", "battle-engine-bridge.ts")),
        ]);
        engine = { decode: link.decodePomaToolsSnapshot, validate: grid.validateGridSelection, energyLimit: grid.gridEnergyLimit, luckySkillsFor: lucky.luckySkillsFor, crosswalk: bridge.buildPairCrosswalk };
      } catch (error) {
        throw new Error(`This Node (${process.version}) can't load BattlePlanner's TypeScript; run the bot on Node 23.6 or newer. (${error?.code ?? error?.message ?? "import failed"})`);
      }
      let index;
      try {
        index = JSON.parse(await readFile(join(dataDir, "index.json"), "utf8"));
      } catch {
        throw new Error("No battle data on the bot host: run npm.cmd run battle:data (or set RAMPARDOS_BATTLE_DATA_DIR).");
      }
      return { ...engine, index };
    })();
    kit.catch(() => { kit = null; });
    return kit;
  }

  /** The BattlePlanner pair (grid in PoMaTools order) for a GVGPlanner pair id. */
  async function enginePair(gvgId) {
    const k = await load();
    const engineId = k.crosswalk([gvgId], k.index).byGvgId.get(gvgId);
    if (!engineId) throw new Error("This pair has no battle data, so its grid can't be checked.");
    if (!pairs.has(engineId))
      pairs.set(engineId, readFile(join(dataDir, "pairs", `${encodeURIComponent(engineId)}.json`), "utf8").then(JSON.parse));
    try {
      return await pairs.get(engineId);
    } catch {
      pairs.delete(engineId);
      throw new Error("This pair's battle data file is missing; run npm.cmd run battle:data on the bot host.");
    }
  }

  let gearKit = null;
  /** BattlePlanner's gear code (domain/gear.ts, engine/gear.ts) and the gear catalog from the battle data. */
  async function loadGear() {
    gearKit ??= (async () => {
      const k = await load();
      const bp = findBattlePlannerRoot(root);
      let domain, engine;
      try {
        [domain, engine] = await Promise.all([importer(join(bp, "src", "domain", "gear.ts")), importer(join(bp, "src", "engine", "gear.ts"))]);
      } catch (error) {
        throw new Error(`This BattlePlanner checkout has no gear model yet (or Node can't load it): ${error?.code ?? error?.message ?? "import failed"}.`);
      }
      let raw;
      try {
        raw = JSON.parse(await readFile(join(dataDir, "gear-catalog.json"), "utf8"));
      } catch {
        throw new Error("No gear catalog on the bot host: run npm.cmd run battle:data.");
      }
      return { ...engine, catalog: domain.loadGearCatalog(raw), index: k.index, crosswalk: k.crosswalk };
    })();
    gearKit.catch(() => { gearKit = null; });
    return gearKit;
  }

  let gridTexts = null;
  /** What each grid cell does (mechanics.json): { mechanics: abilityId → mechanic, passives: id → { name, description } }. */
  function loadGridTexts() {
    gridTexts ??= readFile(join(dataDir, "mechanics.json"), "utf8").then((raw) => {
      const { gridAbilities, passives, moveNames } = JSON.parse(raw);
      return {
        mechanics: new Map(gridAbilities.map((g) => [g.abilityId, g.mechanic])),
        passives: new Map(passives.map((p) => [p.id, { name: p.name, description: p.description }])),
        moveNames,
      };
    });
    gridTexts.catch(() => { gridTexts = null; });
    return gridTexts;
  }

  return {
    /** A pair's sync grid for pictures: { pair, cells: cellId → describeCell() }. Throws (with a reason) when unavailable. */
    async grid(pairId) {
      const [pair, texts] = await Promise.all([enginePair(pairId), loadGridTexts()]);
      const moves = gridTextMoves(pair, texts.moveNames);
      return { pair, cells: new Map(pair.grid.map((c) => [c.cellId, describeCell(texts.mechanics.get(c.abilityId), moves, texts.passives)])) };
    },
    /**
     * Gear tools: { catalog, resolvePairGear, teamGearSetProblems, gearConditionText, allowedThemeIds, allowedEffectIds,
     * skillStatPool, pairRef(gvgId) → { typeId, teamSkills } | null }. Throws (with a reason) when unavailable.
     */
    async gear() {
      const g = await loadGear();
      return {
        ...g,
        pairRef(gvgId) {
          const engineId = g.crosswalk([gvgId], g.index).byGvgId.get(gvgId);
          const entry = engineId ? g.index.find((p) => p.id === engineId) : null;
          return entry?.themeIds ? { typeId: entry.typeId, teamSkills: entry.themeIds.map((themeId) => ({ themeId })) } : null;
        },
      };
    },
    /** Lucky skills the pair can have, its own cookies' first: [{ id, name, cookie?, description }]; [] when BattlePlanner isn't loadable. */
    async luckySkills(pairId) {
      try {
        const [k, pair, { passives }] = await Promise.all([load(), enginePair(pairId), loadGridTexts()]);
        return k.luckySkillsFor(pair).map((s) => ({ ...s, description: passives.get(s.id)?.description ?? "" }));
      } catch {
        return [];
      }
    },
    /**
     * Grid check for a build: { energy, limit, valid, errors } or { unavailable: reason }. Uses the build's move
     * level, else the roster's, else 5 (like the planner's build editor).
     */
    async checkGrid(pairId, cellIds, moveLevel) {
      try {
        const k = await load();
        const pair = await enginePair(pairId);
        const ml = Math.min(5, Math.max(1, moveLevel || 5));
        const result = k.validate(pair, cellIds, ml);
        return { energy: result.energy, limit: k.energyLimit(ml), valid: result.valid, errors: result.errors, moveLevel: ml };
      } catch (error) {
        return { unavailable: error.message };
      }
    },
    /** Decode a PoMaTools link for one pair: { snapshots, pair }. Errors carry `unavailable` when the bot host can't decode at all. */
    async decodeLink(pairId, link) {
      let k, pair;
      try {
        k = await load();
        pair = await enginePair(pairId);
      } catch (error) {
        throw Object.assign(new Error(error.message), { unavailable: true });
      }
      return { snapshots: k.decode(link), pair };
    },
  };
}
