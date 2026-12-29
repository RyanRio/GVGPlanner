// Sync pair lookup for /gvg build and /gvg team: autocomplete choices and typed names → SyncPairsTracker
// canonical ids. Values sent to the bot are always ids; names are only matched when someone types them
// (modals have no autocomplete), and an ambiguous name is refused with the candidates.
import { buildLabel } from "../../shared/team-fielding.mjs";

const squash = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9|]+/g, " ").trim();
const tokensOf = (q) => squash(q).split(" ").filter(Boolean);
const matches = (pair, tokens) => {
  const label = squash(pair.full ?? pair.label);
  return tokens.every((t) => label.includes(t) || pair.id === t);
};

/**
 * Autocomplete for a pair: the member's own pairs first (with their roster build, e.g. "5EXR"), then every other
 * pair. `owned` is the roster [{ pairId, syncLevel, isEx, rawValue }].
 */
export function pairChoices(catalog, owned, query, { ownedLabel = "on roster" } = {}) {
  const tokens = tokensOf(query);
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const mine = (owned ?? [])
    .map((r) => ({ pair: byId.get(r.pairId), roster: r }))
    .filter((x) => x.pair && matches(x.pair, tokens))
    .sort((a, b) => a.pair.label.localeCompare(b.pair.label));
  const ownedIds = new Set(mine.map((x) => x.pair.id));
  const rest = catalog.filter((p) => !ownedIds.has(p.id) && matches(p, tokens));
  return [
    ...mine.map(({ pair, roster }) => ({ name: `${pair.label} · ${ownedLabel} ${buildLabel(roster)}`, value: pair.id })),
    ...rest.map((p) => ({ name: p.label, value: p.id })),
  ].slice(0, 25).map((c) => ({ ...c, name: c.name.slice(0, 100) }));
}

/** A typed pair (id or name) → its catalog entry; ambiguous or unknown names throw with suggestions. */
export function resolvePairRef(catalog, text) {
  const raw = String(text ?? "").trim();
  if (!raw) throw new Error("Type a sync pair.");
  const byId = catalog.find((p) => p.id === raw);
  if (byId) return byId;
  const exact = catalog.filter((p) => squash(p.label) === squash(raw) || squash(p.full) === squash(raw));
  if (exact.length === 1) return exact[0];
  const tokens = tokensOf(raw);
  const found = tokens.length ? catalog.filter((p) => matches(p, tokens)) : [];
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`No sync pair matches "${raw}".`);
  const shown = found.slice(0, 6).map((p) => p.label).join("; ");
  throw new Error(`"${raw}" matches ${found.length} pairs (${shown}${found.length > 6 ? "; …" : ""}). Be more specific.`);
}

/** A comma/newline separated list of pairs → ids (duplicates dropped). */
export function resolvePairList(catalog, text) {
  const ids = String(text ?? "")
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => resolvePairRef(catalog, s).id);
  return [...new Set(ids)];
}

/** Autocomplete for a comma-separated pair list: completes the last entry, keeping the ones before it. */
export function pairListChoices(catalog, typed) {
  const parts = String(typed ?? "").split(",");
  const last = parts.pop();
  const before = parts.map((p) => p.trim()).filter(Boolean);
  const prefix = before.length ? `${before.join(", ")}, ` : "";
  return pairChoices(catalog, [], last)
    .map((c) => ({ name: `${prefix}${c.name}`, value: `${prefix}${c.name}` }))
    .filter((c) => c.value.length <= 100);
}

/** A pair's name without the form the tracker adds: "Ball Guy (Sygna Suit) & Electrode Regional Form Dynamax" is one pair to a player. */
export const withoutForm = (label) => String(label).replace(/( (Other Form|Regional Form|Dynamax|Gigantamax|Terastallization|Mega Evolution))+$/, "");

/** The trainer alone, "Red (1996)", unless another pair has the same one: then "Red & Snorlax". */
export function shortPair(catalog, id, label = pairLabel(catalog, id)) {
  const trainer = (l) => String(l).split(" & ")[0].replace(/\s+/g, " ").trim(), mine = trainer(label);
  return catalog.length && !catalog.some((p) => p.id !== id && trainer(p.label) === mine) ? mine : String(label).replace(/\s+/g, " ").trim();
}

export const pairLabel = (catalog, id) => catalog.find((p) => p.id === id)?.label ?? id;
