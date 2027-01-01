// Versions of saved rotations, for the site and the bot. Saved rotations are never changed in the database. Saving one again adds a row
// that names the rotation it belongs to (its line), and the newest row counts. A line is "saved:<id of its first row>", or the name a
// shared rotation was given with its first row.
export const lineOf = (sim) => sim.recipe?.line ?? `saved:${sim.id}`;

/** Every line's versions, newest first. */
export function rotationVersions(saved) {
  const lines = new Map();
  for (const sim of [...saved].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const line = lineOf(sim);
    lines.set(line, [...(lines.get(line) ?? []), sim]);
  }
  return lines;
}

/** What makes a rotation the gym's everywhere: as its newest version says, or the last one that does. */
export const sharedOf = (versions) => versions.find((v) => v.recipe?.shared)?.recipe.shared ?? null;

/** Names a rotation in the list, whichever leader it is under: a chain's runs are one. */
export const rotationId = (line, shared) => (shared ? `shared:${shared.chain}` : line);

/** Made for the Damage Challenge (src/lib/damage-challenge.ts), so it isn't one of any Gym Battle. */
export const isDamageChallengeRotation = (sim) => sim.recipe?.shared?.mode === "dc";
/** The line of the rotation it was made from in the other mode; null when it is its own. Only the first version has to say it. */
export const madeFromOf = (versions) => versions.find((v) => v.recipe?.from)?.recipe.from ?? null;

const RUN_LABELS = { first: "First run", next: "Next runs", only: "" };
export const runLabel = (shared) => (shared ? RUN_LABELS[shared.run] : "");
/** A chain's first run comes before the one repeated after it. */
export const runOrder = (shared) => (shared?.run === "next" ? 1 : 0);
