import type { CatalogPair } from "../types";

/** "Arc Kieran", "SS Red": the trainer with a short outfit prefix. */
export function shortLabel(pair: CatalogPair | undefined, fallback = "") {
  if (!pair) return fallback;
  const alt = pair.trainerAlt
    .replace("Arc Suit", "Arc").replace(/^Sygna Suit.*/, "SS").replace("Champion", "NC").replace("Special Costume", "SC")
    .replace(/Anniversary \d{4}/, "Anni").replace(/Holiday \d{4}/, "Hol").replace(/^Alt\.?.*/, "Alt");
  return `${alt ? `${alt} ` : ""}${pair.trainerName}`;
}
