// Pictures of a sync grid: the full one on a /gvg build card and the small ones on job and team pictures. Colors are the website
// editor's (src/styles.css --sg-*). `kit` is battle-data's grid(): { pair, cells: cellId → describeCell() }.
import { CELL_KIND_LABELS, gridState, hexLayout, hexPolygon } from "../../shared/sync-grid.mjs";
import { bold, clampText, INK, MUTED, svgPage, SURFACE, text, wrapText } from "./card-kit.mjs";

const KIND = { stat: "#8fb67a", power: "#e08562", accuracy: "#d6b45a", passive: "#ad8bd6", effect: "#7fa8d2", learn: "#5fbfb9", other: "#a8a59b" };
const W = 1080, PAD = 40, HEX = 46;

/** The grid as a group with its top left corner at x, y: { svg, width, height }. Labels only when the hexes are big enough to read. */
export function gridDrawing(kit, cellIds, moveLevel, x, y, size) {
  const state = gridState(kit.pair, cellIds, moveLevel);
  const layout = hexLayout(kit.pair.grid, size);
  const labels = size >= 30;
  const parts = layout.points.map(({ cell, cx, cy }) => {
    const about = kit.cells.get(cell.cellId);
    const color = KIND[about?.kind] ?? KIND.other;
    const on = state.active.has(cell.cellId), problem = state.problems.has(cell.cellId);
    const hex = `<polygon points="${hexPolygon(cx, cy, size * 0.93)}" fill="${on ? color : "none"}" stroke="${problem ? "#e5484d" : color}" stroke-width="${problem ? size / 10 : Math.max(1, size / 24)}" ${on ? "" : 'stroke-opacity="0.35"'}/>`;
    if (!labels) return hex;
    const ink = on ? SURFACE : MUTED;
    const lines = [...(about?.lines ?? ["?"]), cell.energyCost ? `${cell.energyCost}` : "free"];
    const top = cy - ((lines.length - 1) * size * 0.32) / 2 + size * 0.09;
    return hex + lines.map((line, i) => text(cx.toFixed(1), (top + i * size * 0.32).toFixed(1), i === lines.length - 1 ? size * 0.24 : size * 0.27, ink, line, `text-anchor="middle" ${on ? bold : ""}`)).join("");
  });
  return { svg: `<g transform="translate(${(x - layout.minX).toFixed(1)} ${(y - layout.minY).toFixed(1)})">${parts.join("")}</g>`, width: layout.width, height: layout.height };
}

/** Hex size at which a grid fits a box. */
export function fitHex(grid, width, height) {
  const one = hexLayout(grid, 1);
  return Math.min(width / one.width, height / one.height);
}

/** What the active cells add up to: [{ kind, items: ["Moonblast: power +12", "Healthy Healing 1 ×2"] }]. */
export function gridTotals(kit, cellIds, moveLevel) {
  const { active } = gridState(kit.pair, cellIds, moveLevel);
  const groups = new Map();
  for (const cell of kit.pair.grid) {
    const about = active.has(cell.cellId) ? kit.cells.get(cell.cellId) : null;
    if (!about) continue;
    const sum = ["stat", "power", "accuracy"].includes(about.kind) ? /^(.*) \+(\d+)$/.exec(about.title) : null;
    const group = groups.get(about.kind) ?? groups.set(about.kind, new Map()).get(about.kind);
    const key = sum ? sum[1] : about.title;
    const entry = group.get(key) ?? { sum: 0, count: 0 };
    group.set(key, { sum: entry.sum + Number(sum?.[2] ?? 0), count: entry.count + 1 });
  }
  return ["passive", "effect", "learn", "power", "accuracy", "stat", "other"].filter((k) => groups.has(k)).map((kind) => ({
    kind, items: [...groups.get(kind)].map(([name, { sum, count }]) => (sum ? `${name} +${sum}` : count > 1 ? `${name} ×${count}` : name)),
  }));
}

/** The full grid: title, hexes with their effects and cost, and the totals. */
export function gridSvg({ kit, cellIds, moveLevel, title, subtitle }) {
  const out = [text(PAD, 58, 28, INK, clampText(title, 28, W - 2 * PAD)[0], bold), text(PAD, 88, 18, MUTED, clampText(subtitle, 18, W - 2 * PAD)[0])];
  const size = Math.min(HEX, fitHex(kit.pair.grid, W - 2 * PAD, 1000));
  const drawing = gridDrawing(kit, cellIds, moveLevel, 0, 104, size);
  out.push(`<g transform="translate(${((W - drawing.width) / 2).toFixed(1)} 0)">${drawing.svg}</g>`);
  let y = 104 + drawing.height + 30;
  for (const { kind, items } of gridTotals(kit, cellIds, moveLevel)) {
    out.push(`<rect x="${PAD}" y="${y - 13}" width="15" height="15" rx="3" fill="${KIND[kind]}"/>`, text(PAD + 24, y, 17, INK, CELL_KIND_LABELS[kind], bold));
    for (const line of wrapText(items.join(" · "), 17, W - 2 * PAD - 150)) { out.push(text(PAD + 150, y, 17, INK, line)); y += 25; }
    y += 7;
  }
  out.push(text(PAD, y + 4, 15, MUTED, "Filled = selected or free. The small number is the energy cost."));
  return svgPage(W, Math.ceil(y + 30), out);
}
