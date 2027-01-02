// A rotation's timeline as pictures, like the site's (src/RotationTimeline.tsx): a card per stretch between two enemy attacks, with its
// moves side by side, what each one used and changed, the enemies' health and what everyone has at its end. `attack` comes from
// rotation-share-worker.mjs. A long one is split between cards, because Discord shows a tall picture very small.
import { bold, clampText, GRID, INK, MUTED, pairIcon, svgPage, SURFACE, text, WARN } from "./card-kit.mjs";

const W = 1240, PAD = 20, GAP = 10, CARD = "#232323", TILE = "#2c2c2c", SYNC = "#35304a", NEW = "#8fd19e", HP = "#4f9d69", HP_BACK = "#3a3a3a";
/** Tiles side by side, and the height from which a picture goes on in another one. */
const COLUMNS = 4, MOST = 1500;
const CHIPS = 6;

/** Width of a text in Inter, by kinds of letters; a little more than it takes. */
export const widthOf = (content, size) => [...String(content)].reduce((w, c) => w + (/[ .,:;'’!|ilIjtfr()−-]/.test(c) ? 0.36 : /[MWmw%]/.test(c) ? 0.9 : /[A-Z0-9+]/.test(c) ? 0.68 : 0.58), 0) * size;

/** Lines of { name, chips } one after another, each name followed by its chips, on as many lines as they need: { svg, height }. */
function chipFlow(lines, x, y, width, icons, size = 16) {
  const height = size + 9, out = [];
  let cx = x, top = y;
  const fit = (w) => { if (cx > x && cx + w > x + width) { cx = x; top += height + 3; } };
  for (const { name, chips } of lines) chips.forEach(({ icons: list = [], text: content, state }, i) => {
    const shown = list.filter((address) => icons.has(address)), label = clampText(content, size, width - 30)[0], w = shown.length * (size + 4) + widthOf(label, size) + 12;
    if (i === 0 && name) {
      // A name never stands alone at the end of a line, unless its first chip has no room beside it.
      const wide = widthOf(name, size - 2) + 6;
      if (cx > x) cx += 8;
      fit(wide + w);
      out.push(text(cx.toFixed(1), top + size + 1, size - 2, MUTED, name));
      cx += wide;
    }
    fit(w);
    out.push(`<rect x="${cx.toFixed(1)}" y="${top}" width="${w.toFixed(1)}" height="${height - 1}" rx="6" fill="${GRID}"/>`);
    shown.forEach((address, k) => out.push(`<image x="${(cx + 5 + k * (size + 4)).toFixed(1)}" y="${top + 4}" width="${size}" height="${size}" href="${icons.get(address)}"/>`));
    out.push(text((cx + 6 + shown.length * (size + 4)).toFixed(1), top + size + 1, size, state === "new" ? NEW : state === "ended" ? MUTED : INK, label, state === "ended" ? 'text-decoration="line-through"' : ""));
    cx += w + 5;
  });
  return { svg: out.join(""), height: top - y + height };
}
const few = (chips, most = CHIPS) => (chips.length > most ? [...chips.slice(0, most), { text: `+${chips.length - most}` }] : chips);

/** One move: { svg(height), height }. */
function tileBlock(tile, x, y, width, icons, pairs) {
  const out = [], inner = width - 20, left = x + 10;
  let at = y + 10;
  const line = (content, size, color, extra) => { out.push(text(left, at + size, size, color, content, extra)); at += size + 6; };
  if (tile.lost) line("Flinch: attack lost", 16, WARN, bold);
  const pair = pairs.get(tile.pairId) ?? { name: "?" }, names = clampText(`${tile.sync ? "Sync: " : ""}${tile.move}`, 18, inner - 62, 3), top = at;
  out.push(pairIcon(left, top, 52, pair.name, pair.icon));
  names.forEach((l, i) => out.push(text(left + 62, top + 17 + i * 22, 18, INK, l, bold)));
  let side = top + 17 + names.length * 22;
  if (tile.on) { out.push(text(left + 62, side, 16, MUTED, `on ${tile.on}`)); side += 20; }
  at = Math.max(top + 58, side - 8);
  if (tile.figure) out.push(text(left, at + 20, 21, tile.problem ? WARN : INK, tile.figure, bold));
  if (tile.countdown !== null) out.push(text(x + width - 10, at + 20, 16, MUTED, `CD ${tile.countdown}`, 'text-anchor="end"'));
  at += 32;
  const flow = (lines) => { if (!lines.length) return; const f = chipFlow(lines.map((l) => ({ ...l, chips: few(l.chips) })), left, at, inner, icons); out.push(f.svg); at += f.height + 5; };
  if (tile.used.length) flow([{ name: "Used", chips: tile.used }]);
  if (tile.downed.length) line(`${tile.downed.join(", ")} down`, 17, WARN, bold);
  flow(tile.changes);
  for (const n of tile.notes) for (const l of clampText(n, 15, inner, 3)) line(l, 15, MUTED);
  return { height: at - y + 4, svg: (height) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" fill="${tile.sync ? SYNC : TILE}"/>${out.join("")}` };
}

/** The enemies' health next to each other. */
function healthBars(health, y) {
  const width = (W - 4 * PAD - 2 * GAP) / 3;
  return health.map((e, i) => {
    const x = 2 * PAD + i * (width + GAP);
    return `${text(x, y + 16, 16, MUTED, e.label)}${text(x + width, y + 16, 16, e.down ? WARN : INK, e.text, `text-anchor="end" ${bold}`)}`
      + (e.share === null ? "" : `<rect x="${x}" y="${y + 23}" width="${width}" height="8" rx="4" fill="${HP_BACK}"/>${!e.down && e.share > 0 ? `<rect x="${x}" y="${y + 23}" width="${Math.max(4, width * Math.min(1, e.share)).toFixed(1)}" height="8" rx="4" fill="${HP}"/>` : ""}`);
  }).join("");
}
const HEALTH = 40;

function stateBlock(state, y, icons) {
  if (!state.length) return { svg: "", height: 0 };
  const { svg, height } = chipFlow(state.map((l) => ({ ...l, chips: few(l.chips, 10) })), 2 * PAD, y, W - 4 * PAD, icons);
  return { svg, height: height + 4 };
}

/** A part of the timeline at y = 0: { svg, height }. */
function startBlock({ countdown, health, state }, icons) {
  const s = stateBlock(state, 88, icons);
  return { svg: `${text(2 * PAD, 30, 20, INK, "Start", bold)}${text(2 * PAD + 70, 30, 18, MUTED, `Sync CD ${countdown}`)}${healthBars(health, 42)}${s.svg}`, height: 92 + s.height };
}
function rowBlock(row, number, icons, pairs) {
  const out = [], width = (W - 4 * PAD - (COLUMNS - 1) * GAP) / COLUMNS;
  let y = 0;
  if (row.enemies) { out.push(`<line x1="${PAD}" x2="${W - PAD}" y1="18" y2="18" stroke="#6b3a3a"/><rect x="${W / 2 - widthOf(row.enemies, 17) / 2 - 12}" y="4" width="${widthOf(row.enemies, 17) + 24}" height="28" fill="${SURFACE}"/>${text(W / 2, 24, 17, "#e08b8b", row.enemies, 'text-anchor="middle"')}`); y = 40; }
  const top = y;
  y += 34;
  out.push(text(2 * PAD, y - 6, 21, INK, String(number), bold), text(2 * PAD + 36, y - 6, 17, MUTED, `Sync CD ${row.countdown.join(" → ")} · Sync buffs ${row.buffs[0] === row.buffs[1] ? row.buffs[1] : row.buffs.join(" → ")}`), text(W - 2 * PAD, y - 6, 21, INK, row.damage, `text-anchor="end" ${bold}`));
  y += 6;
  for (let i = 0; i < row.tiles.length; i += COLUMNS) {
    const tiles = row.tiles.slice(i, i + COLUMNS).map((t, k) => tileBlock(t, 2 * PAD + k * (width + GAP), y, width, icons, pairs)), height = Math.max(...tiles.map((t) => t.height));
    out.push(...tiles.map((t) => t.svg(height)));
    y += height + GAP;
  }
  out.push(healthBars(row.health, y));
  y += HEALTH + 4;
  if (row.state.length) { const s = stateBlock(row.state, y, icons); out.push(s.svg); y += s.height; }
  y += 8;
  return { svg: `<rect x="${PAD}" y="${top}" width="${W - 2 * PAD}" height="${y - top}" rx="14" fill="${CARD}"/>${out.join("")}`, height: y + GAP };
}

/** Every icon address in it. */
export const iconsOf = ({ start, rows }) => [...start.state, ...rows.flatMap((r) => [...r.state, ...r.tiles.flatMap((t) => [{ chips: t.used }, ...t.changes])])].flatMap((l) => l.chips.flatMap((c) => c.icons ?? []));

const sameState = (a, b) => JSON.stringify(a.map((l) => [l.name, l.chips.map((c) => c.text)])) === JSON.stringify(b.map((l) => [l.name, l.chips.map((c) => c.text)]));

/** `title` and `about` stand above the first picture. `pairs`: pair id → { name, icon }, `icons`: effect icon address → data URI. */
export function timelineSvgs({ timeline }, { title, about, pairs, icons = new Map() }) {
  const names = clampText(title, 28, W - 2 * PAD, 2), head = { svg: names.map((l, i) => text(PAD, 40 + i * 34, 28, INK, l, bold)).join("") + text(PAD, 32 + names.length * 34, 19, MUTED, clampText(about, 19, W - 2 * PAD)[0]), height: 48 + names.length * 34 };
  const pages = [[head, startBlock(timeline.start, icons)]];
  timeline.rows.forEach((full, r) => {
    // What everyone has is only said again when it changed.
    const before = r ? timeline.rows[r - 1].state : timeline.start.state, row = sameState(before, full.state) ? { ...full, state: [] } : full;
    const block = rowBlock(row, r + 1, icons, pairs), page = pages.at(-1);
    if (r > 0 && page.reduce((h, b) => h + b.height, 0) + block.height > MOST) pages.push([block]); else page.push(block);
  });
  return pages.map((blocks) => {
    let y = PAD / 2;
    const parts = blocks.map((b) => { const at = y; y += b.height; return `<g transform="translate(0 ${at})">${b.svg}</g>`; });
    return svgPage(W, Math.ceil(y + PAD / 2), parts);
  });
}
