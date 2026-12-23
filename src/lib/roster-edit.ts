// Editing a member's pair investment, SyncPairsTracker import/export, and pair search. Pure functions.
//
// Everything works on SyncPairsTracker's own value, "level|image|star|fav|exRole|grid" (pomasters/SyncPairsTracker,
// exportSelection/importSelection), so a roster survives the trip there and back:
//   level   0-9: move level 1-5, then superawakening 1-5
//   image   index into the pair's images, which also says its rarity (4★, 5★, EX)
//   star    unused for sync pairs; fav = 12 flags as three hex digits. Both are kept as they are.
//   exRole  1 = unlocked; grid 0-5 = +0 to +10 energy, at most one step per move level
import type { CatalogPair, ImportedPair } from "../types";

export const NEW_PAIR_VALUE = "0|0|0|000|0|0";
const VALUE = /^[0-9]\|\d{1,3}\|\d{1,3}\|[0-9A-F]{3}\|[01]\|[0-5]$/;
const KEY = /^\d+\|\d+(\|\d+)?$/;

/** A tracker value in its current six-part form, or null when it isn't one. Older exports lack the last parts. */
export function normalizeValue(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parts = raw.trim().split("|");
  if (parts.length < 2 || parts.length > 6) return null;
  const fill = NEW_PAIR_VALUE.split("|");
  const full = fill.map((d, i) => parts[i]?.trim() || d);
  full[3] = full[3]!.toUpperCase().padStart(3, "0");
  const value = full.join("|");
  return VALUE.test(value) ? value : null;
}

/** "EX", or the rarity number, of one of the pair's images. Pairs without images yet count up from their base rarity. */
function starOfImage(pair: CatalogPair, image: number): string {
  const path = pair.imagePaths?.[image];
  const named = path?.match(/_(\d|EX)\.png$/)?.[1];
  if (named) return named;
  const star = (pair.starRarity ?? 5) + image;
  return star >= 6 ? "EX" : String(star);
}

export function starOptions(pair: CatalogPair): string[] {
  const base = pair.starRarity ?? 5;
  const count = pair.imagePaths?.length || 7 - base;
  return [...new Set(Array.from({ length: count }, (_, i) => starOfImage(pair, i)))];
}

export interface PairInvestment {
  /** 1-5 = move level, 6-10 = 5/5 with superawakening 1-5. */
  level: number;
  /** "3", "4", "5" or "EX". */
  star: string;
  role: boolean;
  /** Grid energy steps, 0-5 (+0 to +10). */
  grid: number;
}

export function readValue(pair: CatalogPair, value: string): PairInvestment {
  const parts = value.split("|").map((p) => Number.parseInt(p, 10));
  return { level: parts[0]! + 1, star: starOfImage(pair, parts[1]!), role: parts[4] === 1, grid: parts[5]! };
}

export const maxLevel = (pair: CatalogPair) => (pair.superawakening === false ? 5 : 10);
export const maxGrid = (level: number) => Math.min(5, level);

/** The value with some investment changed. Keeps the tracker's rules: an EX role needs EX, energy is capped by move level. */
export function editValue(pair: CatalogPair, value: string, change: Partial<PairInvestment>): string {
  const parts = value.split("|");
  const next = { ...readValue(pair, value), ...change };
  if (change.star !== undefined && change.star !== starOfImage(pair, Number(parts[1]))) {
    const count = pair.imagePaths?.length || 7 - (pair.starRarity ?? 5);
    const withStar = (star: string) => Array.from({ length: count }, (_, i) => i).filter((i) => starOfImage(pair, i) === star);
    // Some pairs have several pictures per rarity (Scottie or Bettie); stay on the same one.
    const variant = withStar(starOfImage(pair, Number(parts[1]))).indexOf(Number(parts[1]));
    const target = withStar(change.star);
    if (target.length) parts[1] = String(target[Math.max(0, variant)] ?? target[0]);
  }
  parts[0] = String(next.level - 1);
  if (change.role !== undefined || change.star !== undefined) parts[4] = next.role && starOfImage(pair, Number(parts[1])) === "EX" ? "1" : "0";
  if (change.level !== undefined || change.grid !== undefined) parts[5] = String(Math.min(next.grid, maxGrid(next.level)));
  return parts.join("|");
}

/** A saved roster pair as a tracker value; rebuilt from the level and EX flag if the stored one is missing. */
export function savedValue(pair: CatalogPair, saved: Pick<ImportedPair, "rawValue" | "syncLevel" | "isEx">): string {
  return normalizeValue(saved.rawValue)
    ?? editValue(pair, NEW_PAIR_VALUE, { level: Math.max(1, Math.min(5, saved.syncLevel)), ...(saved.isEx ? { star: "EX" } : {}) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Unsaved changes
// ---------------------------------------------------------------------------------------------------------------------

/** Pair id -> new value, or null to remove the pair. Only real differences from the saved roster are kept. */
export type RosterDraft = ReadonlyMap<string, string | null>;
export type RosterValues = ReadonlyMap<string, string>;

export function rosterValues(pairs: ImportedPair[], catalog: ReadonlyMap<string, CatalogPair>): Map<string, string> {
  return new Map(pairs.flatMap((p) => { const pair = catalog.get(p.pairId); return pair ? [[p.pairId, savedValue(pair, p)] as const] : []; }));
}

export function setDraft(draft: RosterDraft, saved: RosterValues, pairId: string, value: string | null): Map<string, string | null> {
  const next = new Map(draft);
  if (value === (saved.get(pairId) ?? null)) next.delete(pairId);
  else next.set(pairId, value);
  return next;
}

export interface RosterRow { pair_id: string; raw_value: string | null; sync_level?: number; is_ex?: boolean }

export function rosterRow(pair: CatalogPair, value: string | null): RosterRow {
  if (value === null) return { pair_id: pair.pairId, raw_value: null };
  const inv = readValue(pair, value);
  return { pair_id: pair.pairId, raw_value: value, sync_level: Math.min(5, inv.level), is_ex: inv.star === "EX" };
}

// ---------------------------------------------------------------------------------------------------------------------
// SyncPairsTracker import and export
// ---------------------------------------------------------------------------------------------------------------------

export interface TrackerImport {
  payload: Record<string, string>;
  values: Map<string, string>;
  /** Ids this site's pair list doesn't have. Kept with the import, and given back by the next export. */
  unknown: string[];
  /** Pairs whose value couldn't be read; they are not imported. */
  unreadable: string[];
}

export function parseTrackerExport(text: string, catalog: ReadonlyMap<string, CatalogPair>): TrackerImport {
  let payload: unknown;
  try { payload = JSON.parse(text); } catch { throw new Error("That isn't a SyncPairsTracker code. In SyncPairsTracker, use Backup, then Export code (not Export as text)."); }
  const entries = payload && typeof payload === "object" && !Array.isArray(payload) ? Object.entries(payload) : [];
  if (!entries.length || !entries.every(([key, value]) => KEY.test(key) && typeof value === "string")) {
    throw new Error("That isn't a SyncPairsTracker code. In SyncPairsTracker, use Backup, then Export code.");
  }
  const out: TrackerImport = { payload: payload as Record<string, string>, values: new Map(), unknown: [], unreadable: [] };
  for (const [id, raw] of entries) {
    const value = normalizeValue(raw);
    if (!catalog.has(id)) out.unknown.push(id);
    else if (value) out.values.set(id, value);
    else out.unreadable.push(id);
  }
  return out;
}

export interface ImportDiff { added: string[]; changed: string[]; same: string[]; missing: string[] }

/** What an import does to the saved roster. `missing` = saved pairs that aren't in the import. */
export function importDiff(saved: RosterValues, imported: RosterValues): ImportDiff {
  const out: ImportDiff = { added: [], changed: [], same: [], missing: [] };
  for (const [id, value] of imported) {
    const old = saved.get(id);
    (old === undefined ? out.added : old === value ? out.same : out.changed).push(id);
  }
  for (const id of saved.keys()) if (!imported.has(id)) out.missing.push(id);
  return out;
}

/**
 * The code SyncPairsTracker's "Import code" reads. `lastImport` + `unknown` add back the pairs of the last import that this
 * site couldn't place, so nothing is lost on the way. The tracker ignores ids it doesn't list yet.
 */
export function trackerExport(values: RosterValues, unknown: string[] = [], lastImport: Record<string, unknown> = {}): string {
  const out: Record<string, string> = {};
  for (const id of unknown) { const value = normalizeValue(lastImport[id]); if (value) out[id] = value; }
  for (const [id, value] of values) out[id] = value;
  return JSON.stringify(Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))));
}

// ---------------------------------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------------------------------

/** Lower case, without accents or punctuation, so "poke" finds "Poké" and "ltsurge" and "lt surge" both find "Lt. Surge". */
export const searchText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f'’.]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * How well a pair matches the words typed; 0 = not at all. Every word has to match. Names match anywhere and rank first
 * (whole word, then start, then inside); type, role, region and scout match from the start of a word.
 */
export function searchScore(pair: CatalogPair, query: string): number {
  const words = searchText(query).split(" ").filter(Boolean);
  if (!words.length) return 1;
  const name = searchText(`${pair.trainerName} ${pair.trainerAlt} ${pair.pokemonName} ${pair.pokemonForm}`);
  const nameWords = name.split(" ");
  const joined = name.replaceAll(" ", "");
  const other = searchText(`${pair.type} ${pair.roleLabel} ${pair.exRoleLabel} ${pair.region} ${pair.acquisition}`).split(" ");
  let score = 0;
  for (const word of words) {
    const s = nameWords.includes(word) ? 4 : nameWords.some((w) => w.startsWith(word)) ? 3
      : joined.includes(word) ? 2 : other.some((w) => w.startsWith(word)) ? 1 : 0;
    if (!s) return 0;
    score += s;
  }
  return score;
}

export type Ownership = "all" | "owned" | "missing" | "changed";
export type RosterSort = "name" | "newest" | "highest" | "lowest";
export interface RosterFilter { query: string; ownership: Ownership; type: string; role: string; scout: string; sort: RosterSort }
export const NO_FILTER: RosterFilter = { query: "", ownership: "all", type: "", role: "", scout: "", sort: "name" };

/** Pairs to list. A role filter counts the EX role too. */
export function filterPairs(pairs: Iterable<CatalogPair>, filter: RosterFilter, values: RosterValues, draft: RosterDraft): CatalogPair[] {
  const hits: Array<{ pair: CatalogPair; score: number }> = [];
  for (const pair of pairs) {
    // A pair just added or removed stays in the list, so its investment can still be set or the click undone.
    const owned = values.has(pair.pairId);
    const edited = draft.has(pair.pairId);
    if (filter.ownership === "owned" && !owned && !edited) continue;
    if (filter.ownership === "missing" && owned && !edited) continue;
    if (filter.ownership === "changed" && !edited) continue;
    if (filter.type && pair.type !== filter.type) continue;
    if (filter.role && pair.roleCategory !== filter.role && pair.exRoleCategory !== filter.role) continue;
    if (filter.scout && pair.acquisition !== filter.scout) continue;
    const score = searchScore(pair, filter.query);
    if (score) hits.push({ pair, score });
  }
  const level = (p: CatalogPair) => { const v = values.get(p.pairId); return v ? Number(v[0]) + 1 : 0; };
  const order = (a: CatalogPair, b: CatalogPair) =>
    filter.sort === "newest" ? (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "")
      : filter.sort === "highest" ? level(b) - level(a)
        // Pairs that aren't owned have no level; they go last either way.
        : filter.sort === "lowest" ? (level(a) || 99) - (level(b) || 99) : 0;
  return hits.sort((a, b) => order(a.pair, b.pair) || b.score - a.score || a.pair.label.localeCompare(b.pair.label)).map((h) => h.pair);
}
