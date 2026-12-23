// The /compare picture: one block per pair with its damage against the cap. SVG text is laid out here and drawn to PNG by resvg with the
// bundled Inter fonts, so it looks the same on every bot host.
import { fileURLToPath } from "node:url";
import { DAMAGE_CAP, setupText, typeName } from "../../shared/ideal-damage.mjs";

const ICONS = "https://pomasters.github.io/SyncPairsTracker/";
const FONTS = ["Inter-Regular.otf", "Inter-SemiBold.otf"].map((f) => fileURLToPath(new URL(`../assets/fonts/${f}`, import.meta.url)));
const INK = "#efefef", MUTED = "#9c9c9c", SURFACE = "#191919", GRID = "#303030", BAR = "#338ced", BAR_RANGE = "#1757ac", WARN = "#fbb315";
const W = 1080, PAD = 40, BAR_X = 190, BAR_END = 712, VALUE_X = 732;

const tidy = (s) => String(s).replace(/\s+/g, " ").trim();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (value) => Math.round(value).toLocaleString("en-US");
const millions = (value) => `${(value / 1e6).toFixed(value < 1e6 ? 2 : 1)}M`;
const text = (x, y, size, fill, content, extra = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(content)}</text>`;
const bold = 'font-weight="600"';

/** Lines of at most `width` pixels, by Inter's average letter width. */
export function wrapText(content, size, width) {
  const max = Math.floor(width / (size * 0.53));
  const lines = [""];
  for (const word of String(content).split(" ")) {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length > max) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

/** What a result means, in the two lines beside its bar. */
export function resultText(result) {
  if (result.always) return { value: n(DAMAGE_CAP), note: `always caps (${millions(result.min)}–${millions(result.max)} before the cap)` };
  const share = `${Math.round((result.max / DAMAGE_CAP) * 100)}% of the cap`;
  const buffs = result.buffsToCap === null ? "no safe cap by 60 buffs" : `always caps from ${result.buffsToCap} buffs`;
  return { value: `${n(result.min)}–${n(Math.min(result.max, DAMAGE_CAP))}`, note: `${result.can ? "can cap" : share}, ${buffs}` };
}
/** The bars of one attack: [label, result]. A move the pair's own sync doesn't change needs only one. */
export function barsOf(row) {
  if (row.attack.kind === "sync") return [["First sync", row.first], ["Later syncs", row.later]];
  if (row.first && row.later && row.first.min === row.later.min && row.first.max === row.later.max) return [["Any time", row.first]];
  return [["Before own sync", row.first], ["After own sync", row.later]].filter(([, result]) => result);
}
const attacksIn = (row) => [row, ...(row.others ?? [])];
const attackText = ({ attack }) => [attack.name, `${typeName(attack.typeId)} ${attack.category}`, ...(attack.kind === "move" ? [`${attack.power} power`] : []), ...(attack.notes ?? [])].join(" · ");
const gridText = (row) => (row.grid.length ? `Grid: ${[...new Set(row.grid)].join(", ")}.` : "");
const boostsText = (row) => (row.boosts?.length ? `Power boosts: ${row.boosts.map((b) => `${b.name} +${b.percent}%`).join(", ")}.` : "");
export const teamText = (row) => `With ${row.team.map((p) => `${tidy(p.name)} (${p.gives.length ? p.gives.join(", ") : "boosts"})`).join(" and ")}`;
export const sourceText = { chosen: "team you chose", known: "usual team", found: "best team found" };
const incompleteText = (row) => `Not counted: ${row.incomplete.join(", ")}. The real damage may differ.`;
export const compareTitle = (rows) => `Ideal ${rows[0].attack.kind === "sync" ? "sync" : "move"} damage`;

/** Card as SVG. `icons`: pair id → image data URI; pairs without one get their initials. */
export function compareSvg(rows, icons = new Map()) {
  const top = Math.max(DAMAGE_CAP * 1.06, ...rows.flatMap(attacksIn).flatMap(barsOf).map(([, result]) => result.max));
  const x = (value) => BAR_X + (value / top) * (BAR_END - BAR_X);
  const capX = x(DAMAGE_CAP);
  const out = [text(PAD, 62, 32, INK, compareTitle(rows), bold), text(PAD, 92, 18, MUTED, "One hit, fully prepared. Bars run from the lowest to the highest damage roll.")];
  out.push(text(capX, 128, 16, MUTED, `Cap ${n(DAMAGE_CAP)}`, 'text-anchor="middle"'));
  let y = 144;
  for (const row of rows) {
    const cy = y + 32;
    const icon = icons.get(row.pairId);
    if (icon) out.push(`<image x="${PAD}" y="${y}" width="64" height="64" href="${icon}"/>`);
    else {
      const initials = row.name.replace(/\(.*?\)/g, "").split("&").map((s) => s.trim().split(" ").at(-1)?.[0] ?? "").join("");
      out.push(`<circle cx="${PAD + 32}" cy="${cy}" r="31" fill="${GRID}"/>`, text(PAD + 32, cy + 8, 22, INK, initials, `text-anchor="middle" ${bold}`));
    }
    out.push(text(PAD + 80, y + 28, 24, INK, tidy(row.name), bold));
    out.push(text(PAD + 80, y + 54, 17, MUTED, `${row.attack.kind === "sync" ? `${attackText(row)} · ` : ""}${row.awakening ? `superawakening ${row.awakening}` : "no superawakening"}`));
    y += 84;
    const isMove = row.attack.kind === "move";
    const lines = (facts) => { for (const line of facts.filter(Boolean).flatMap((f) => wrapText(f, 16, W - 2 * PAD))) { out.push(text(PAD, y, 16, MUTED, line)); y += 23; } };
    for (const one of attacksIn(row)) {
      if (isMove) { out.push(text(PAD, y + 12, 18, INK, attackText(one), bold)); y += 28; }
      const start = y;
      for (const [label, result] of barsOf(one)) {
        const mid = y + 20, said = resultText(result), min = x(result.min), max = x(result.max);
        out.push(text(PAD, mid + 6, 17, INK, label));
        out.push(`<rect x="${BAR_X}" y="${mid - 10}" width="${Math.max(6, max - BAR_X)}" height="20" rx="4" fill="${BAR_RANGE}"/>`);
        out.push(`<rect x="${BAR_X}" y="${mid - 10}" width="${Math.max(4, min - BAR_X)}" height="20" rx="4" fill="${BAR}"/>`);
        out.push(text(VALUE_X, mid - 1, 19, INK, said.value, bold), text(VALUE_X, mid + 19, 14.5, MUTED, said.note));
        y += 48;
      }
      out.push(`<line x1="${BAR_X}" x2="${BAR_X}" y1="${start}" y2="${y - 8}" stroke="#474747"/>`);
      out.push(`<line x1="${capX}" x2="${capX}" y1="${start - 4}" y2="${y - 4}" stroke="${INK}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
      y += 22;
      if (isMove) { lines([[boostsText(one), gridText(one)].filter(Boolean).join(" ")]); y += 8; }
    }
    lines([`${teamText(row)}, ${sourceText[row.source]}.`, `Active${isMove && barsOf(row).at(-1)[0] === "After own sync" ? " after own sync" : ""}: ${row.conditions.join(", ")}.${isMove ? "" : ` ${gridText(row)}`}`.trimEnd(), isMove ? "" : boostsText(row)]);
    if (row.incomplete.length) {
      out.push(`<path d="M${PAD + 8} ${y - 13}l8 14h-16z" fill="${WARN}"/>`);
      for (const line of wrapText(incompleteText(row), 16, W - 2 * PAD - 26)) { out.push(text(PAD + 26, y, 16, INK, line)); y += 23; }
    }
    y += 4;
    out.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${y}" y2="${y}" stroke="${GRID}"/>`);
    y += 26;
  }
  y += 4;
  out.push(text(PAD, y, 16, INK, "Everyone gets", bold));
  y += 24;
  for (const line of wrapText(`${setupText(rows[0].setup).join(" · ")}.`, 15, W - 2 * PAD)) { out.push(text(PAD, y, 15, MUTED, line)); y += 21; }
  const height = y + 14;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" font-family="Inter"><rect width="${W}" height="${height}" fill="${SURFACE}"/>${out.join("")}</svg>`;
}

/** The same facts as text: the picture's alt text, and the reply when the picture can't be drawn. */
export function compareText(rows) {
  return [`**${compareTitle(rows)}** (cap ${n(DAMAGE_CAP)})`, ...rows.map((row) => {
    const attacks = attacksIn(row).flatMap((one) => [...(one.attack.kind === "move" ? [`_${attackText(one)}_`] : []), ...barsOf(one).map(([label, r]) => { const t = resultText(r); return `${label}: ${t.value}, ${t.note}`; })]);
    return [`**${tidy(row.name)}**`, ...attacks, teamText(row), ...(row.incomplete.length ? [incompleteText(row)] : [])].join("\n");
  })].join("\n\n");
}

const iconCache = new Map();
/** Pair icons as data URIs; a missing or slow icon is left out. `paths`: [pair id, tracker image path]. */
export async function loadIcons(paths, { fetcher = fetch, timeoutMs = 4000 } = {}) {
  const found = await Promise.all(paths.map(async ([id, path]) => {
    if (!/^icons\/[^:]*$/.test(path ?? "") || path.includes("..")) return null;
    if (!iconCache.has(path)) {
      try {
        const response = await fetcher(ICONS + path.split("/").map(encodeURIComponent).join("/"), { signal: AbortSignal.timeout(timeoutMs) });
        const type = response.headers.get("content-type")?.split(";")[0] ?? "";
        if (!response.ok || !/^image\/(png|jpeg|webp)$/.test(type)) return null;
        iconCache.set(path, `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`);
      } catch {
        return null;
      }
    }
    return [id, iconCache.get(path)];
  }));
  return new Map(found.filter(Boolean));
}

/** SVG → PNG at double size. */
export async function renderPng(svg) {
  const { Resvg } = await import("@resvg/resvg-js");
  return Buffer.from(new Resvg(svg, { fitTo: { mode: "zoom", value: 2 }, font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());
}
