// Drawing pieces shared by the bot's pictures (/compare, /gvg next, /gvg build, /gvg team): colors, text, icons, and SVG → PNG by
// resvg with the bundled Inter fonts, so a picture looks the same on every bot host.
import { fileURLToPath } from "node:url";

const ICONS = "https://pomasters.github.io/SyncPairsTracker/";
const FONTS = ["Inter-Regular.otf", "Inter-SemiBold.otf"].map((f) => fileURLToPath(new URL(`../assets/fonts/${f}`, import.meta.url)));
export const INK = "#efefef", MUTED = "#9c9c9c", SURFACE = "#191919", GRID = "#303030", WARN = "#fbb315";

export const tidy = (s) => String(s).replace(/\s+/g, " ").trim();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const text = (x, y, size, fill, content, extra = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(content)}</text>`;
export const bold = 'font-weight="600"';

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

/** `content` on at most `max` lines; the last one ends in "…" when text is left over. */
export function clampText(content, size, width, max = 1) {
  const lines = wrapText(content, size, width);
  const chars = Math.floor(width / (size * 0.53));
  const cut = (line, more) => (more || line.length > chars ? `${line.slice(0, Math.max(1, chars - 1)).trimEnd()}…` : line);
  return lines.slice(0, max).map((line, i) => cut(line, i === max - 1 && lines.length > max));
}

/** A pair's round icon, or its initials when there is no icon. */
export function pairIcon(x, y, size, name, icon) {
  if (icon) return `<image x="${x}" y="${y}" width="${size}" height="${size}" href="${icon}"/>`;
  const initials = tidy(name).replace(/\(.*?\)/g, "").split("&").map((s) => s.trim().split(" ").at(-1)?.[0] ?? "").join("");
  return `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2 - 1}" fill="${GRID}"/>${text(x + size / 2, y + size * 0.625, Math.round(size * 0.34), INK, initials, `text-anchor="middle" ${bold}`)}`;
}

/** Everything drawn so far as one picture. */
export const svgPage = (width, height, parts) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Inter"><rect width="${width}" height="${height}" fill="${SURFACE}"/>${parts.join("")}</svg>`;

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
