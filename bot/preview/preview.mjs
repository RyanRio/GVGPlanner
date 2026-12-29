// npm --prefix bot run preview [-- <part of a name>] [--as ann|officer|guest|stranger] [--before]
// Runs the bot's answers through the real handler with a made-up gym (world.mjs), shows them as Discord does on a computer and a phone
// (exports/bot-preview/*.png and *.html), and lists what Discord would refuse. Needs Playwright for the pictures; the HTML comes anyway.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createBattleData } from "../src/battle-data.mjs";
import { formHtml, messageHtml, page, problems } from "./discord.mjs";
import { SCENES } from "./scenes.mjs";
import { createWorld } from "./world.mjs";

const args = process.argv.slice(2), flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const as = flag("--as"), before = args.includes("--before"), wanted = args.filter((a) => !a.startsWith("--")).join(" ").toLowerCase();
const out = fileURLToPath(new URL("../../exports/bot-preview/", import.meta.url));
mkdirSync(out, { recursive: true });

const battle = createBattleData({});
const shown = await Promise.all(Object.entries(SCENES).filter(([title]) => title.includes(wanted)).map(async ([title, scene]) => {
  const world = createWorld({ as: as ?? scene.as, stage: before ? "before" : scene.stage, battle });
  const { last, sent, form } = await scene.run(world);
  const messages = scene.all ? sent : [last].filter(Boolean);
  for (const m of messages) for (const p of problems(m)) { console.error(`✗ ${title}: ${p}`); process.exitCode = 1; }
  return { title, html: messages.map(messageHtml).join("") + (form ? formHtml(form) : "") };
}));
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { console.warn("No Playwright here, so only the HTML is written."); }
const browser = await chromium?.launch();
await Promise.all([false, true].map(async (phone) => {
  const name = phone ? "phone" : "desktop", html = page(shown, { phone });
  writeFileSync(`${out}${name}.html`, html);
  if (!browser) return;
  // A few tabs side by side: most of the time goes into the pictures.
  const left = [...shown];
  await Promise.all(Array.from({ length: Math.min(3, shown.length) }, async () => {
    const tab = await browser.newPage({ viewport: { width: phone ? 390 : 760, height: 800 }, deviceScaleFactor: 2 });
    await tab.setContent(html);
    for (let block = left.shift(); block; block = left.shift()) await tab.locator(`[id="${block.title.replace(/\W+/g, "-")}"]`).screenshot({ path: `${out}${block.title.replace(/\W+/g, "-")}.${name}.png` });
  }));
}));
await browser?.close();
console.log(`${shown.length} answers in ${out}`);
