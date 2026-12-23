// Where the sync pair catalog comes from. Pure: no I/O.
// * Brybry, through BattlePlanner's data/normalized/pair-catalog.json: which pairs exist, their type, role, themes and dates.
// * SyncPairsTracker: the pair ids (saved rosters, teams and builds use them), its own names, icons, tags and scout names.
// * The absolutelypm datamine's Trainer.txt files: the scout of a pair the tracker lacks, and a second opinion on new pairs.

export const trackerPairId = (pair) => `${pair.dexNumber}|${pair.pokemonNumber}`;
const pairLabel = (pair) => `${pair.trainerName}${pair.trainerAlt ? ` (${pair.trainerAlt})` : ""} & ${pair.pokemonName}`;

/** Game facts where Brybry's data decides; names, forms and genders keep the tracker's wording. */
const GAME_FIELDS = ["pokemonType", "pokemonWeak", "syncPairRole", "syncPairRoleEX", "syncPairRarity", "syncPairSuperawakening"];

/** The tracker's wording for a scout, from the datamine's "Method" line. */
const METHODS = [["EX Master Fair", "EX Master Fair Scout"], ["EX Fair", "EX Fair Scout"], ["Arc Suit Fair", "Arc Suit Fair Scout"], ["Master Fair", "Master Fair Scout"],
  ["Poké Fair", "Poké Fair Scout"], ["Seasonal", "Seasonal Scout"], ["Variety", "Variety Scout"], ["Mix Scout", "Mix Scout"], ["Special Costume", "Special Costume Scout"],
  ["Spotlight", "Spotlight Scout / General Pool"], ["Gym Scout", "Gym Scout"], ["Lodge", "Trainer Lodge Exchange"], ["BP Challenge", "Battle Points Exchange"],
  ["Training Ticket", "Training Ticket Exchange"], ["Academy Event", "Event Reward"], ["Mission Reward", "Event Reward"]];
export const scoutFromMethod = (method) => METHODS.find(([text]) => method?.includes(text))?.[1] ?? null;

/** The scout from the game's own codes, where they are specific enough (2 is a Poké, Master or Arc Suit Fair; 7 an EX or EX Master Fair). */
const SCOUT_BY_EXCLUSIVITY = { 1: "Spotlight Scout / General Pool", 3: "Seasonal Scout", 4: "Special Costume Scout", 5: "Variety Scout", 6: "Mix Scout" };
export const scoutFromGame = (pair) => pair.scoutMethod === 4 ? "Gym Scout" : pair.scoutMethod !== 1 ? null
  : pair.exclusivity === 2 && pair.trainerAlt === "Arc Suit" ? "Arc Suit Fair Scout" : SCOUT_BY_EXCLUSIVITY[pair.exclusivity] ?? null;

/** Pairs in one datamine Trainer.txt: scout, moves with level 1 power, passives and level 200 stats. */
export function parseDataminePairs(text, version = "") {
  return text.split(/^(?=No\. \d+ .+ & )/m).slice(1).flatMap((block) => {
    const head = block.match(/^No\. (\d+) (.+)/);
    // The list at the top of the file has headings only.
    if (!/Moves Details/.test(block)) return [];
    const [base] = block.split(/^📌/m);
    const moves = [...base.matchAll(/^(?:Move \d|Sync Move): (.+)\r?\n([\s\S]*?)(?=\r?\n\r?\n)/gm)]
      .map((m) => ({ name: m[1].trim(), power: Number(m[2].match(/^Power: (\d+)/m)?.[1] ?? 0) }));
    const stats = base.match(/^Lv\. 200\r?\nHP : (\d+) \| Attack : (\d+) \| Defense : (\d+) \| Sp\. Atk : (\d+) \| Sp\. Def : (\d+) \| Speed : (\d+)/m);
    return [{ version, number: head[1].padStart(3, "0"), title: head[2].trim(), method: block.match(/^Method: (.+)/m)?.[1].trim() ?? "",
      moves, passives: [...base.matchAll(/^Passive \d[^:\n]*: (.+)/gm)].map((m) => m[1].trim()), stats: stats ? stats.slice(1).map(Number) : null }];
  });
}

const words = (text) => String(text ?? "").replace(/[’']/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** The datamine entry for a pair: same trainer number and Pokémon; with several, the one sharing most moves. */
export function findDatamineEntry(entries, pair, moveNames = []) {
  const own = new Set(moveNames.map(words));
  const shared = (entry) => entry.moves.filter((move) => own.has(words(move.name))).length;
  return entries.filter((entry) => entry.number === pair.dexNumber && words(entry.title).includes(`& ${words(pair.pokemonName)}`))
    .sort((a, b) => shared(b) - shared(a))[0] ?? null;
}

/**
 * The catalog's pairs in the tracker's format: every tracker pair, with Brybry's game facts, plus the pairs only Brybry has.
 * Throws before anything is written when the two give a pair different ids: saved teams would point at the wrong pair.
 * @returns {{ pairs: object[], added: string[], changed: string[], unknownScout: string[] }}
 */
export function mergePairSources(trackerPairs, catalogPairs, datamineEntries = []) {
  const byTrainer = new Map(catalogPairs.map((pair) => [pair.trainerId, pair]));
  const trackerCount = new Map();
  for (const pair of trackerPairs) trackerCount.set(pair.trainerId, (trackerCount.get(pair.trainerId) ?? 0) + 1);
  const ids = new Set(trackerPairs.map(trackerPairId));
  const added = [], changed = [], unknownScout = [], problems = [];
  const pairs = trackerPairs.map((listed) => {
    const game = trackerCount.get(listed.trainerId) === 1 ? byTrainer.get(listed.trainerId) : null;
    if (!game) return listed;
    if (trackerPairId(game) !== trackerPairId(listed)) problems.push(`${pairLabel(listed)} is ${trackerPairId(game)} in BattlePlanner, but SyncPairsTracker uses ${trackerPairId(listed)}`);
    const merged = { ...listed };
    for (const field of GAME_FIELDS) {
      if (merged[field] === game[field]) continue;
      changed.push(`${pairLabel(listed)}: ${field} ${JSON.stringify(merged[field])} → ${JSON.stringify(game[field])}`);
      merged[field] = game[field];
    }
    if ([...merged.themes].sort().join() !== [...game.themes].sort().join()) {
      changed.push(`${pairLabel(listed)}: themes ${merged.themes.join(", ")} → ${game.themes.join(", ")}`);
      merged.themes = game.themes;
    }
    return merged;
  });
  for (const game of catalogPairs) {
    if (trackerCount.has(game.trainerId)) continue;
    const id = trackerPairId(game);
    if (ids.has(id)) { problems.push(`${pairLabel(game)} is ${id} in BattlePlanner, which SyncPairsTracker uses for another pair`); continue; }
    ids.add(id);
    const { scoutMethod: _method, exclusivity: _exclusivity, ...pair } = game;
    const scout = scoutFromMethod(findDatamineEntry(datamineEntries, game)?.method) ?? scoutFromGame(game);
    if (!scout) unknownScout.push(pairLabel(game));
    pairs.push({ ...pair, syncPairAcquisition: scout ?? "Unknown", images: [], tags: [] });
    added.push(id);
  }
  if (problems.length) {
    throw new Error(`Pair ids do not match SyncPairsTracker; nothing was written.\n  ${problems.join("\n  ")}\n`
      + "Move saved teams, builds and pair picks to the tracker's id, then import BattlePlanner's pairs again.");
  }
  return { pairs, added, changed, unknownScout };
}

/** Differences between a pair's battle data and the datamine's text; empty when they agree. */
export function compareWithDatamine(entry, pair, passiveNames) {
  const differences = [];
  const moves = [...pair.moves, ...(pair.syncMove ? [pair.syncMove] : [])];
  for (const listed of entry.moves) {
    const move = moves.find((candidate) => words(candidate.name) === words(listed.name));
    if (!move) differences.push(`move "${listed.name}" is only in the datamine`);
    else if (move.basePower !== listed.power) differences.push(`${listed.name}: power ${move.basePower}, datamine ${listed.power}`);
  }
  const own = new Set(passiveNames.map(words));
  for (const name of entry.passives) if (!own.has(words(name))) differences.push(`passive "${name}" is only in the datamine`);
  const max = pair.stats.maxLevel;
  const stats = [max.hp, max.attack, max.defense, max.specialAttack, max.specialDefense, max.speed];
  if (entry.stats && entry.stats.join() !== stats.join()) differences.push(`level 200 stats ${stats.join("/")}, datamine ${entry.stats.join("/")}`);
  return differences;
}
