// Refreshes the cached Legendary Gauntlet data (public/gauntlet/lg.json) from the community solo sheet.
//   npm.cmd run gauntlet:sync                       download the sheet's xlsx export (cached in exports/gauntlet/) and rebuild
//   npm.cmd run gauntlet:sync -- --cached           reuse exports/gauntlet/lg.xlsx instead of downloading
//   npm.cmd run gauntlet:sync -- --xlsx <file>      parse a workbook you downloaded yourself
// Labels the script cannot tie to a SyncPairsTracker pair are listed at the end; fix them by adding
// "<sheet label>": "<pair id>" to scripts/lib/gauntlet-overrides.json and re-running with --cached.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as XLSX from "xlsx";
import { parseGauntletWorkbook, type TrackerPair } from "./lib/gauntlet-sheet";

const SHEET_ID = "1iDfxrZ9AMQCrSaZDuT0yripAln8QH1QQP9r0g56ANhI";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const url = option("url") ?? `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`;
const cachePath = resolve(root, "exports/gauntlet/lg.xlsx");
const outPath = resolve(root, option("out") ?? "public/gauntlet/lg.json");
const catalogPath = resolve(root, option("catalog") ?? "../GauntletPlanner/SyncPairsTracker/js/syncpairs.json");
const overridesPath = resolve(root, "scripts/lib/gauntlet-overrides.json");

async function workbookBytes() {
  const local = option("xlsx") ?? (flag("cached") ? cachePath : null);
  if (local) {
    console.log(`Reading ${local}`);
    return readFile(local);
  }
  console.log("Downloading the sheet (about 50 MB)...");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}. Is the sheet still shared by link?`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, bytes);
  console.log(`Cached ${cachePath}`);
  return bytes;
}

const catalog = (JSON.parse((await readFile(catalogPath, "utf8")).replace(/^﻿/, "")) as { SYNCPAIRS: TrackerPair[] }).SYNCPAIRS;
const overrides = existsSync(overridesPath) ? (JSON.parse(await readFile(overridesPath, "utf8")) as Record<string, string | string[]>) : {};
const wb = XLSX.read(await workbookBytes(), { type: "buffer", cellFormula: false, cellHTML: false, cellNF: false, cellStyles: false });
const { data, report } = parseGauntletWorkbook(wb, { catalog, overrides, source: { url: `https://docs.google.com/spreadsheets/d/${SHEET_ID}`, fetchedAt: new Date().toISOString() } });

await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(data));

console.log(`\n${data.source.lgName}: ${data.bosses.length} bosses, ${data.solos.length} solos kept.`);
console.log(`Current LG: ${data.bosses.filter((b) => b.inCurrentLG).map((b) => b.name).join(", ") || "none flagged"}`);
console.log(`Labels with solos: ${report.labels}; tied to a pair: ${report.resolved}; unresolved: ${report.unresolved.length}; rows dropped for a mismatched grid link: ${report.dropped}`);
for (const boss of report.bosses) console.log(`  ${boss.name.padEnd(12)} ${String(boss.solos).padStart(5)} solos, ${boss.unmatched} unmatched`);
if (report.unresolved.length) console.log(`\nUnresolved labels (solos): ${report.unresolved.map((u) => `${u.label} (${u.solos})`).join("; ")}`);
console.log(`\nWrote ${outPath}`);
