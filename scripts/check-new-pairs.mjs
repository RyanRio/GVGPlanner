// npm.cmd run check:new-pairs — compares BattlePlanner's pair data (from Brybry) with the absolutelypm datamine's text for
// every pair the pinned datamine lists (new since 2.71). Reads only; exits 1 when a pair differs or is missing.
import { compareWithDatamine, findDatamineEntry } from "./lib/pair-sources.mjs";
import { readBattlePlanner, readDataminePairs } from "./lib/pair-source-files.mjs";

const { pairs } = readBattlePlanner("structured-pairs.json");
const passives = new Map(readBattlePlanner("mechanics-catalog.json").passives.map((p) => [p.id, p.name]));
const entries = readDataminePairs();
if (!entries.length) process.exit(1);

const checked = new Set();
let different = 0;
for (const pair of pairs) {
  const names = [...pair.moves, ...(pair.syncMove ? [pair.syncMove] : [])].map((move) => move.name);
  const entry = findDatamineEntry(entries, { dexNumber: pair.trackerPairId.split("|")[0], pokemonName: pair.pokemonName }, names);
  // An older pair with the same trainer and Pokémon shares no move with the new one.
  if (!entry || !entry.moves.some((move) => names.includes(move.name))) continue;
  checked.add(entry);
  const differences = compareWithDatamine(entry, pair, pair.passiveSkillIds.map((id) => passives.get(id)));
  if (!differences.length) continue;
  different++;
  console.log(`${entry.version} ${pair.displayName}\n  ${differences.join("\n  ")}`);
}
const missing = entries.filter((entry) => !checked.has(entry));
for (const entry of missing) console.log(`${entry.version} No. ${entry.number} ${entry.title}: not in BattlePlanner's data`);
console.log(`${checked.size} of ${entries.length} datamined pairs compared: ${checked.size - different} agree, ${different} differ, ${missing.length} missing.`);
process.exitCode = different || missing.length ? 1 : 0;
