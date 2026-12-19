// Parses the community "Legendary Arena Solos & Info" workbook into the cached GauntletData (public/gauntlet/lg.json).
// Pure apart from the workbook argument, so the tests feed it small in-memory workbooks.
import * as XLSX from "xlsx";
import type { BossBar, BossIntel, BossStatRow, GauntletBoss, GauntletData, GauntletSolo } from "../../src/lib/gauntlet";

export interface TrackerPair {
  trainerId: string;
  dexNumber: string;
  trainerName: string;
  trainerAlt: string;
  pokemonNumber: string;
  pokemonName: string;
  pokemonForm?: string[];
  syncPairAcquisition: string;
  releaseDate: number;
}

export const trackerPairId = (pair: Pick<TrackerPair, "dexNumber" | "pokemonNumber">) => `${pair.dexNumber}|${pair.pokemonNumber}`;

const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

// ---------------------------------------------------------------------------------------------------------------------
// Sheet label -> SyncPairsTracker pair
// ---------------------------------------------------------------------------------------------------------------------

/** A PoMa Tools grid link: `#/pairs/<trainer>/<pokemon>?s=3&l=140&r=5&p=0&a=<lucky>&g=<grid>`. */
export function parseGridLink(url: string | null | undefined) {
  const m = String(url ?? "").match(/pairs\/(\d+)\/(\d+)(?:\?([^#]*))?/);
  if (!m) return null;
  const params = new URLSearchParams(m[3] ?? "");
  const level = Number(params.get("l"));
  return { trainer: Number(m[1]), pokemon: Number(m[2]), level: Number.isFinite(level) && level > 0 ? level : null };
}

/** Trainer number inside a PoMa Tools link/tracker id: tracker ids are `10` + 3-digit trainer + 2-digit costume + ... */
const linkTrainer = (n: number) => Math.floor(n / 100);
const trackerTrainer = (pair: TrackerPair) => Math.floor(Number(pair.trainerId.slice(2, 7)) / 100);
const linkPokemon = (n: number) => Math.floor(n / 100);

function altCodes(alt: string): string[] {
  if (!alt) return [];
  const a = alt.replace(/[’‘]/g, "'");
  let m = a.match(/^Sygna Suit(?: \(([^)]+)\))?$/);
  if (m) return [m[1] ? `SS${m[1][0]!.toUpperCase()}` : "SS"];
  m = a.match(/^Anniversary (\d{4})$/);
  if (m) return ["Anni", `Anni ${m[1]}`];
  m = a.match(/^(New Year's|Fall|Holiday|Summer|Spring|Palentine's) \d{4}$/);
  if (m) return [m[1] === "New Year's" ? "NY" : m[1]!];
  if (a === "Arc Suit") return ["Arc"];
  if (a === "Special Costume") return ["SC"];
  if (a === "Special Costume 2") return ["SC 2"];
  if (a === "Dojo Uniform") return ["Dojo"];
  return [a];
}

const ACQUISITION_CODES: Array<[RegExp, string]> = [
  [/Trainer Lodge/i, "Lodge"],
  [/Battle Points/i, "BP"],
  [/Training Ticket/i, "DC"],
  [/Event Reward/i, "Event"],
  [/Mix Scout/i, "Mix"],
  [/Variety Scout/i, "Variety"],
  [/Gym Scout/i, "Gym"],
  [/Special Costume Scout/i, "SC"],
];
const acquisitionCode = (acq: string) => ACQUISITION_CODES.find(([re]) => re.test(acq))?.[1] ?? "";

export function parseLabel(label: string) {
  const player = label.match(/^(Player)\s*&\s*(.+)$/);
  if (player) return { trainer: player[1]!, pokemon: player[2]!.trim(), code: "", extra: "" };
  const m = label.match(/^(.*?)\s*\(([^)]*)\)\s*(?:\(([^)]*)\))?\s*$/);
  if (m) return { trainer: m[1]!.trim(), pokemon: "", code: m[2]!.trim(), extra: (m[3] ?? "").trim() };
  return { trainer: label.trim(), pokemon: "", code: "", extra: "" };
}

export interface LabelEvidence { label: string; links: Set<string> }
export interface Resolution { /** More than one id only for twin pairs the sheet can't tell apart (same trainer, costume and Pokémon). */ pairIds: string[]; score: number }

/**
 * Ties sheet labels ("Cynthia (SSA)") to catalog pairs. Signals: the PoMa Tools grid links the sheet carries for the same
 * label (trainer + Pokémon), and the label's code against the pair's costume/acquisition. The pair must be a clear
 * winner; otherwise the label is left unresolved (or settled by a hand-written override).
 */
export function resolveLabels(evidence: LabelEvidence[], catalog: TrackerPair[], overrides: Record<string, string | string[]> = {}) {
  const byTrainer = new Map<string, TrackerPair[]>();
  for (const pair of catalog) (byTrainer.get(norm(pair.trainerName)) ?? byTrainer.set(norm(pair.trainerName), []).get(norm(pair.trainerName))!).push(pair);
  const validIds = new Set(catalog.map(trackerPairId));
  const resolved = new Map<string, Resolution>();
  const unresolved: string[] = [];

  for (const { label, links } of evidence) {
    const override = overrides[label];
    if (override) {
      const ids = Array.isArray(override) ? override : [override];
      for (const id of ids) if (!validIds.has(id)) throw new Error(`Override for "${label}" names an unknown pair id ${id}.`);
      resolved.set(label, { pairIds: ids, score: 99 });
      continue;
    }
    const { trainer, pokemon, code, extra } = parseLabel(label);
    let candidates = byTrainer.get(norm(trainer)) ?? [];
    if (pokemon) candidates = candidates.filter((p) => norm(p.pokemonName) === norm(pokemon) || norm(`${p.pokemonName} ${(p.pokemonForm ?? []).join(" ")}`) === norm(pokemon));
    if (!candidates.length) { unresolved.push(label); continue; }

    const linked = new Set<string>();
    for (const key of links) {
      const [a, b] = key.split("/").map(Number) as [number, number];
      for (const pair of candidates) if (trackerTrainer(pair) === linkTrainer(a) && Number(pair.pokemonNumber.split("|")[0]) === linkPokemon(b)) linked.add(trackerPairId(pair));
    }

    const rankInKind = (pair: TrackerPair, kind: string) => {
      const same = candidates.filter((p) => acquisitionCode(p.syncPairAcquisition) === kind).sort((x, y) => x.releaseDate - y.releaseDate);
      return same.findIndex((p) => trackerPairId(p) === trackerPairId(pair)) + 1;
    };
    const numbered = code.match(/^(.*\D)\s+(\d)$/);
    const codeBase = numbered ? numbered[1]!.trim() : code;
    const wantedRank = numbered ? Number(numbered[2]) : 1;

    const scored = candidates.map((pair) => {
      let score = 0;
      if (linked.has(trackerPairId(pair))) score += linked.size === 1 ? 5 : 4;
      const acq = acquisitionCode(pair.syncPairAcquisition);
      if (!code) {
        if (pokemon) score += 3;
        else if (!pair.trainerAlt && !acq) score += 2;
        else if (candidates.length === 1) score += 2;
      } else {
        let codeScore = 0;
        if (pair.trainerAlt) {
          if (altCodes(pair.trainerAlt).includes(code)) codeScore = 3;
          else if (numbered && altCodes(pair.trainerAlt).includes(codeBase)) codeScore = 1;
        }
        if (acq && (acq === code || acq === codeBase)) {
          const ranked = numbered || rankInKind(pair, acq) > 1 ? rankInKind(pair, acq) === wantedRank : true;
          codeScore = Math.max(codeScore, ranked ? (pair.trainerAlt ? 2 : 3) : 0);
        }
        if (code === "Academy" && /Event Reward/i.test(pair.syncPairAcquisition)) codeScore = Math.max(codeScore, 1);
        score += codeScore;
      }
      if (extra && /rapid/i.test(extra) && pair.pokemonNumber.includes("|")) score += 1;
      if (extra && /single/i.test(extra) && !pair.pokemonNumber.includes("|")) score += 1;
      return { pair, score };
    }).sort((a, b) => b.score - a.score);

    const top = scored[0];
    if (!top || top.score < 2) { unresolved.push(label); continue; }
    const tied = scored.filter((s) => s.score === top.score);
    const twins = tied.every((s) => s.pair.trainerAlt === top.pair.trainerAlt && s.pair.pokemonName === top.pair.pokemonName && s.pair.pokemonNumber.split("|")[0] === top.pair.pokemonNumber.split("|")[0]);
    if (tied.length > 1 && !twins) { unresolved.push(label); continue; }
    resolved.set(label, { pairIds: tied.map((s) => trackerPairId(s.pair)), score: top.score });
  }

  // One pair can't be two labels: keep the better-supported label.
  const owners = new Map<string, string>();
  for (const [label, res] of [...resolved].sort((a, b) => b[1].score - a[1].score)) {
    res.pairIds = res.pairIds.filter((id) => !owners.has(id));
    if (!res.pairIds.length) { resolved.delete(label); unresolved.push(label); continue; }
    for (const id of res.pairIds) owners.set(id, label);
  }
  return { resolved, unresolved };
}

// ---------------------------------------------------------------------------------------------------------------------
// Workbook
// ---------------------------------------------------------------------------------------------------------------------

type Rows = Array<Array<string | number | null>>;
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/\r/g, "").trim());
const sheetRows = (ws: XLSX.WorkSheet): Rows => XLSX.utils.sheet_to_json<Array<string | number | null>>(ws, { header: 1, defval: null });
const bossDisplayName = (sheetName: string) => sheetName.replace(/[^\p{L}\p{N} ]/gu, "").trim();

function cellTarget(ws: XLSX.WorkSheet, r: number, c: number): string | null {
  const cell = ws[XLSX.utils.encode_cell({ r, c })] as (XLSX.CellObject & { l?: { Target?: string } }) | undefined;
  return cell?.l?.Target ?? null;
}

export interface BossSheet { name: string; sheet: string; inCurrentLG: boolean; soloCount: number; solos: Array<Omit<GauntletSolo, "b" | "p"> & { label: string; link: string | null }> }

export function parseBossSheet(ws: XLSX.WorkSheet, sheet: string): BossSheet {
  const rows = sheetRows(ws);
  const merges = ws["!merges"] ?? [];
  const mergedTop = (r: number, c: number) => {
    for (const m of merges) if (c >= m.s.c && c <= m.e.c && r >= m.s.r && r <= m.e.r) return rows[m.s.r]?.[m.s.c] ?? null;
    return null;
  };
  const cellText = (r: number, c: number) => text(rows[r]?.[c] ?? mergedTop(r, c));
  const flag = cellText(1, 8);
  const countCell = Number(rows[1]?.[2]);
  const solos: BossSheet["solos"] = [];
  for (let r = 3; r < rows.length; r++) {
    const label = cellText(r, 1);
    if (!label || /^sync pair$/i.test(label)) continue;
    const ml = cellText(r, 3);
    if (!ml) continue;
    const link = cellTarget(ws, r, 5);
    const grid = parseGridLink(link);
    solos.push({
      label, ml, lv: grid?.level ?? (Number(cellText(r, 4)) || null), grid: link, lucky: cellText(r, 6), src: cellText(r, 7),
      vid: cellTarget(ws, r, 7), diff: cellText(r, 8), note: cellText(r, 9), link,
    });
  }
  return { name: bossDisplayName(sheet), sheet, inCurrentLG: flag !== "" && !/not in/i.test(flag), soloCount: Number.isFinite(countCell) ? countCell : 0, solos };
}

// --- "LAs Info": stats, mitigation and the fight's bars --------------------------------------------------------------

export function parseBossIntel(rows: Rows, bossName: string): BossIntel | null {
  const starts: number[] = [];
  rows.forEach((row, i) => { if (typeof row[0] === "string" && row[0].trim() && text(rows[i + 2]?.[2]) === "Stats") starts.push(i); });
  const start = starts.find((i) => letters(text(rows[i]![0])) === letters(bossName));
  if (start === undefined) return null;
  const end = starts.find((i) => i > start) ?? rows.length;

  const stats: BossStatRow[] = [];
  const statuses: BossIntel["statuses"] = [];
  let syncMove: BossIntel["syncMove"] = null;
  let weakness: string[] = [];
  let r = start + 3;
  for (; r < end && text(rows[r]?.[2]); r++) {
    const row = rows[r]!;
    const stat = text(row[2]);
    const bars = [row[3], row[4], row[5]].map(text);
    if (/^weakness$/i.test(stat)) weakness = bars.filter(Boolean);
    else stats.push({ stat, bars, mitigation: text(row[6]) });
    const label = text(row[7]);
    if (label === "Sync move") syncMove = { type: text(row[8]), power: "", category: "" };
    else if (/power$/i.test(label) && syncMove) { syncMove.power = label; syncMove.category = text(row[8]); }
    else if (label) statuses.push({ status: label, mitigation: text(row[8]) });
  }

  let special = "";
  const bars: BossBar[] = [];
  let bar: BossBar | null = null;
  let mode: "skills" | "start" | "half" | null = null;
  for (; r < end; r++) {
    const row = rows[r] ?? [];
    const head = text(row[0]);
    const body = text(row[2]);
    if (/^special fight effect$/i.test(head)) { special = text(rows[r + 1]?.[0]); r++; continue; }
    const barMatch = head.match(/^Bar (\d)$/i);
    if (barMatch) { bar = { summary: "", skills: [], start: [], startMoves: "", half: [], halfMoves: "" }; bars.push(bar); mode = null; continue; }
    if (!bar) continue;
    if (/^skills$/i.test(head)) mode = "skills";
    else if (/^summary$/i.test(head)) { bar.summary = body; mode = null; continue; }
    else if (/^bar start$/i.test(head)) mode = "start";
    else if (/^half bar$/i.test(head)) mode = "half";
    else if (head) mode = null;
    if (!body && !text(row[6])) continue;
    if (mode === "skills" && body) bar.skills.push(body);
    else if (mode === "start") { if (body) bar.start.push(body); if (text(row[6])) bar.startMoves = text(row[6]); }
    else if (mode === "half") { if (body) bar.half.push(body); if (text(row[6])) bar.halfMoves = text(row[6]); }
  }
  return { stats, statuses, syncMove, special, bars, weakness };
}

export interface ParseOptions {
  catalog: TrackerPair[];
  overrides?: Record<string, string>;
  source: { url: string; fetchedAt: string };
}

export function parseGauntletWorkbook(wb: XLSX.WorkBook, options: ParseOptions): { data: GauntletData; report: { labels: number; resolved: number; dropped: number; unresolved: Array<{ label: string; solos: number }>; bosses: Array<{ name: string; solos: number; unmatched: number }> } } {
  const names = wb.SheetNames;
  const lgSheet = names.find((n) => /LG\s*\d+/i.test(n));
  const lgName = lgSheet?.match(/LG\s*\d+/i)?.[0].replace(/\s+/g, "").toUpperCase() ?? "LG";
  const nav = names.find((n) => /navigation/i.test(n));
  if (!nav) throw new Error("The workbook has no Navigation sheet.");
  const navRows = sheetRows(wb.Sheets[nav]!);
  const bossNames: string[] = [];
  for (let c = 3; c < (navRows[1]?.length ?? 0); c++) {
    const name = text(navRows[1]![c]).split("\n")[0]!.trim();
    if (!name || /^total$/i.test(name)) break;
    bossNames.push(name);
  }
  if (!bossNames.length) throw new Error("Could not read the boss list from the Navigation sheet.");

  const infoSheet = names.find((n) => /las info/i.test(n));
  const infoRows = infoSheet ? sheetRows(wb.Sheets[infoSheet]!) : [];
  const parsed: BossSheet[] = [];
  const bosses: GauntletBoss[] = [];
  for (const name of bossNames) {
    const sheet = names.find((n) => letters(n) === letters(name) && !/old/i.test(n));
    if (!sheet) throw new Error(`No sheet for boss ${name}.`);
    const boss = parseBossSheet(wb.Sheets[sheet]!, sheet);
    boss.name = name;
    parsed.push(boss);
    bosses.push({ name, soloCount: boss.soloCount, inCurrentLG: boss.inCurrentLG, intel: infoRows.length ? parseBossIntel(infoRows, name) : null });
  }

  const evidence = new Map<string, Set<string>>();
  for (const boss of parsed) for (const solo of boss.solos) {
    const links = evidence.get(solo.label) ?? evidence.set(solo.label, new Set()).get(solo.label)!;
    const g = parseGridLink(solo.link);
    if (g) links.add(`${g.trainer}/${g.pokemon}`);
  }
  const { resolved, unresolved } = resolveLabels([...evidence].map(([label, links]) => ({ label, links })), options.catalog, options.overrides);

  const byId = new Map(options.catalog.map((pair) => [trackerPairId(pair), pair]));
  let dropped = 0;
  const solos: GauntletSolo[] = [];
  const unmatched = new Map<string, number>();
  const perBoss: Array<{ name: string; solos: number; unmatched: number }> = [];
  parsed.forEach((boss, b) => {
    let missed = 0;
    for (const solo of boss.solos) {
      const res = resolved.get(solo.label);
      if (!res) { missed++; unmatched.set(solo.label, (unmatched.get(solo.label) ?? 0) + 1); continue; }
      const { label: _label, link: _link, ...rest } = solo;
      // A grid link that names a different trainer/Pokémon than the label is a typo in the sheet: drop that row.
      const g = parseGridLink(solo.link);
      const ids = res.pairIds.filter((id) => {
        const pair = byId.get(id);
        if (!g || !pair || pair.trainerName === "Player") return true;
        return trackerTrainer(pair) === linkTrainer(g.trainer) && Number(pair.pokemonNumber.split("|")[0]) === linkPokemon(g.pokemon);
      });
      if (!ids.length) { dropped++; continue; }
      for (const p of ids) solos.push({ b, p, ...rest });
    }
    perBoss.push({ name: boss.name, solos: boss.solos.length, unmatched: missed });
  });
  const unmatchedList = [...unmatched].map(([label, count]) => ({ label, solos: count })).sort((a, b) => b.solos - a.solos || a.label.localeCompare(b.label));
  return {
    data: { version: 1, source: { ...options.source, lgName }, bosses, solos, unmatched: unmatchedList },
    report: { labels: evidence.size, resolved: resolved.size, dropped, unresolved: unmatchedList, bosses: perBoss },
  };
}
