// Pairs from a datamine that SyncPairsTracker does not list yet (scripts/data/early-sync-pairs.json, in the tracker's own
// format). They let teams and the damage check use a pair before the tracker updates. Pure: no I/O.
//
// Pair identity stays SyncPairsTracker's. An early id is written by hand following the tracker's numbering
// (trainer number | Pokédex number, plus |2 when that trainer already has a pair with the same Pokémon), so the tracker's own
// row replaces the early one under the same id. If the tracker chooses another id, this throws: saved teams and builds would
// still point at the early id, so that has to be resolved before the catalog is written.

export const trackerPairId = (pair) => `${pair.dexNumber}|${pair.pokemonNumber}`;

/**
 * @returns {{ pairs: object[], added: string[], adopted: string[] }} the tracker's pairs plus the early ones it lacks;
 * `adopted` = early entries the tracker now lists under the same id.
 */
export function mergeEarlyPairs(trackerPairs, earlyPairs) {
  const byTrainer = new Map(trackerPairs.map((p) => [p.trainerId, p]));
  const byId = new Map(trackerPairs.map((p) => [trackerPairId(p), p]));
  const added = [];
  const adopted = [];
  const problems = [];
  const pairs = [...trackerPairs];
  for (const early of earlyPairs) {
    const id = trackerPairId(early);
    const label = `${early.trainerName}${early.trainerAlt ? ` (${early.trainerAlt})` : ""} & ${early.pokemonName}`;
    const listed = byTrainer.get(early.trainerId);
    if (listed) {
      if (trackerPairId(listed) === id) adopted.push(id);
      else problems.push(`${label} was added early as ${id}, but SyncPairsTracker uses ${trackerPairId(listed)}`);
      continue;
    }
    if (byId.has(id)) {
      const other = byId.get(id);
      problems.push(`${label} was added early as ${id}, which is ${other.trainerName} & ${other.pokemonName}`);
      continue;
    }
    byId.set(id, early);
    pairs.push(early);
    added.push(id);
  }
  if (problems.length) {
    throw new Error(`Early pair ids do not match SyncPairsTracker; nothing was written.\n  ${problems.join("\n  ")}\n`
      + "Move saved teams, builds and pair picks to the tracker's id, then correct scripts/data/early-sync-pairs.json.");
  }
  return { pairs, added, adopted };
}
