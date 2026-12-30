// Opens every page of the site harness at one width, saves pictures and lists layout problems (README.md here).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright"); // installed globally: set NODE_PATH to `npm root -g`
const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const flag = (name) => process.argv.includes(`--${name}`);
const role = arg("as", "member"), width = Number(arg("width", 390)), out = arg("out", ""), only = arg("only", "") && new RegExp(arg("only", ""));
if (out) mkdirSync(out, { recursive: true });
const phone = width <= 720;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width, height: phone ? 780 : 900 }, hasTouch: phone, isMobile: phone, colorScheme: flag("dark") ? "dark" : "light" });
const page = await context.newPage();
let failed = 0;
page.on("pageerror", (e) => { failed++; console.log("ERROR", e.message.slice(0, 300)); });
const said = new Set();
page.on("console", (m) => { const text = m.text().slice(0, 300); if (m.type() === "error" && !/ERR_|Failed to load/.test(text) && !said.has(text)) { said.add(text); console.log("console", text); } });
await page.goto(`http://localhost:${arg("port", 5199)}/scripts/site-harness/index.html?as=${role}`);
await page.waitForSelector("[data-view]", { timeout: 25000, state: "attached" });
await page.waitForTimeout(1500);

/** Runs in the page. */
const look = () => {
  const shown = (e) => e.offsetParent && e.getClientRects().length, style = (e) => getComputedStyle(e);
  const list = (found) => {
    const kinds = new Map();
    for (const e of found) {
      const key = e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "");
      const r = e.getBoundingClientRect(), kind = kinds.get(key) ?? { n: 0, text: `${Math.round(r.width)}x${Math.round(r.height)} "${(e.getAttribute("aria-label") || e.innerText || "").slice(0, 24).replace(/\n/g, "|")}"` };
      kind.n++; kinds.set(key, kind);
    }
    return [...kinds].map(([key, k]) => `${key} ×${k.n} ${k.text}`);
  };
  const all = [...document.querySelectorAll("#root *")].filter(shown);
  const clipped = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll|hidden|clip/.test(style(x).overflowX)) return true; return false; };
  return {
    height: document.documentElement.scrollHeight, over: document.documentElement.scrollWidth - innerWidth,
    wide: list(all.filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !clipped(e))).slice(0, 6),
    scroll: list(all.filter((e) => /auto|scroll/.test(style(e).overflowX) && e.scrollWidth > e.clientWidth + 2)),
    taps: list(all.filter((e) => e.matches("button,a[href],select,summary,input:not([type=hidden]),[role=button]")).filter((e) => {
      const r = ((e.matches("input[type=checkbox],input[type=radio]") && e.closest("label")) || e).getBoundingClientRect(); return r.height < 32 || r.width < 28; })),
    tiny: list(all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && parseFloat(style(e).fontSize) < 11)),
    cut: list(all.filter((e) => style(e).textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1)),
    zoom: matchMedia("(pointer: coarse)").matches ? list(all.filter((e) => e.matches("select,textarea,input:not([type=checkbox],[type=radio],[type=range],[type=file],[type=hidden])") && parseFloat(style(e).fontSize) < 16)) : [],
  };
};
const report = async (name) => {
  await page.waitForTimeout(600);
  if (out) await page.screenshot({ path: `${out}/${role}-${width}-${name}.png`, fullPage: true });
  const r = await page.evaluate(look);
  if (r.over > 0 || r.zoom.length) failed++;
  console.log(`\n## ${name}, ${r.height} px high${r.over > 0 ? `, ${r.over} px TOO WIDE` : ""}`);
  for (const k of ["wide", "scroll", "taps", "tiny", "cut", "zoom"]) if (r[k].length) console.log(`${k}: ${r[k].join("; ")}`);
};
const views = await page.$$eval("[data-view]", (found) => [...new Set(found.map((e) => e.dataset.view))]);
for (const view of views) {
  if (only && !only.test(view)) continue;
  try {
    // Phones keep some pages behind More, so the button may be hidden.
    await page.locator(`[data-view="${view}"]`).first().evaluate((e) => e.click());
    await page.waitForTimeout(800);
    const steps = page.locator(".stepper .step"), n = await steps.count();
    if (!n) { await report(view); continue; }
    for (let i = 0; i < n; i++) {
      const name = (await steps.nth(i).innerText()).replace(/^\d+|\W+/g, "-");
      await steps.nth(i).click();
      // A leader with teams.
      const leader = page.locator(".teams-workbench .panel-header select");
      if (i === 0 && await leader.count()) await leader.first().selectOption("3");
      await page.waitForTimeout(2200);
      await report(`${view}${name.startsWith("-") ? "" : "-"}${name}`);
    }
  } catch (e) { failed++; console.log("FAILED", view, e.message.slice(0, 300)); }
}
await browser.close();
if (flag("strict") && failed) { console.log(`\n${failed} problems`); process.exit(1); }
