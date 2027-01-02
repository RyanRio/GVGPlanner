// Pictures of a sync grid: the full one on a /gvg build card and the small ones on job and team pictures. Colors are the website
// editor's (src/styles.css --sg-*). `kit` is battle-data's grid(): { pair, cells: cellId → describeCell() }.
import { CELL_KIND_LABELS, gridState, hexLayout, hexPolygon } from "../../shared/sync-grid.mjs";
import { bold, clampText, INK, MUTED, pairIcon, svgPage, SURFACE, text } from "./card-kit.mjs";

const KIND = { stat: "#8fb67a", power: "#e08562", accuracy: "#d6b45a", passive: "#ad8bd6", effect: "#7fa8d2", learn: "#5fbfb9", other: "#a8a59b" };
const W = 1080, PAD = 14, HEX = 46;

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

/** The totals as fields of a card: on a phone nobody can read them in a picture. */
export const gridFields = ({ kit, cellIds, moveLevel }) => gridTotals(kit, cellIds, moveLevel).map(({ kind, items }) => {
  const value = items.join(" · ");
  return { name: CELL_KIND_LABELS[kind], value: value.length > 500 ? `${value.slice(0, 499)}…` : value };
});
/** What is wrong with a grid, counted instead of listed by cell number. `errors` are validateGrid()'s. */
export function gridProblems(errors) {
  const count = (pattern) => errors.filter((e) => pattern.test(e)).length, cells = (n) => `${n} cell${n === 1 ? "" : "s"}`;
  const level = count(/requires move level/), apart = count(/disconnected/), unknown = count(/^Unknown grid cell/);
  return [level && `${cells(level)} need${level === 1 ? "s" : ""} a higher move level`, apart && `${cells(apart)} ${apart === 1 ? "isn't" : "aren't"} connected to the center`, unknown && `${cells(unknown)} ${unknown === 1 ? "isn't" : "aren't"} on this grid any more`,
    ...errors.filter((e) => !/requires move level|disconnected|^Unknown grid cell/.test(e)).map((e) => e.replace(/\.$/, ""))].filter(Boolean).join(", ");
}
/** The full grid: only the hexes with their effects and cost, as big as they can be. */
export function gridSvg({ kit, cellIds, moveLevel }) {
  const size = Math.min(HEX, fitHex(kit.pair.grid, W, 1000)), drawing = gridDrawing(kit, cellIds, moveLevel, PAD, PAD, size);
  return svgPage(Math.ceil(drawing.width + 2 * PAD), Math.ceil(drawing.height + 2 * PAD), [drawing.svg]);
}

/** The full grid under the pair's name and what is played with it, for a picture that stands on its own. */
export function namedGridSvg({ kit, cellIds, moveLevel }, { name, about, icon = null }) {
  const size = Math.min(HEX, fitHex(kit.pair.grid, W, 1000)), top = 104, drawing = gridDrawing(kit, cellIds, moveLevel, PAD, top, size), width = Math.ceil(Math.max(drawing.width, 700) + 2 * PAD);
  return svgPage(width, Math.ceil(top + drawing.height + PAD), [pairIcon(PAD, PAD, 76, name, icon), text(PAD + 92, 48, 30, INK, clampText(name, 30, width - PAD * 2 - 92)[0], bold),
    text(PAD + 92, 80, 22, MUTED, clampText(about, 22, width - PAD * 2 - 92)[0]), `<g transform="translate(${((width - 2 * PAD - drawing.width) / 2).toFixed(1)} 0)">${drawing.svg}</g>`]);
}
