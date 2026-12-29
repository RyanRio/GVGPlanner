// npm --prefix bot run preview:local -- --as <player or guest> <scene> [| <scene> ...]
// The bot against the local database of a rehearsal (docs/REHEARSAL.md): real handler, real database functions, no Discord. Saves what it says as
// text, HTML and pictures in exports/bot-local/. A scene is a command and what is pressed, picked or filled in after it:
//   "gvg next"    "gvg next > Report > {\"center\":\"0\",\"left\":\"0\",\"right\":\"0\"} > Confirm"    "gvg plan leader=1 from=1"    "gvg next > [Open a run]"
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { formHtml, messageHtml, page, problems } from "./discord.mjs";
import { localBot } from "./local-bot.mjs";
import { find } from "./world.mjs";

const args = process.argv.slice(2), at = args.indexOf("--as"), as = at < 0 ? "officer" : args.splice(at, 2)[1];
const { handsOf } = await localBot(), hands = handsOf(as);

const textOf = (m) => { const json = (x) => x?.toJSON?.() ?? x; return [m.content, ...(m.embeds ?? []).map(json).flatMap((e) => [e.title && `# ${e.title}`, e.description, ...(e.fields ?? []).map((f) => `${f.name}: ${f.value}`), e.footer?.text]),
  ...(m.components ?? []).map(json).map((r) => r.components.map((c) => `[${c.label ?? `${c.placeholder}: ${(c.options ?? []).map((o) => o.label).join(" / ")}`}]`).join(" "))].filter(Boolean).join("\n"); };
const shown = [];
for (const scene of args.join(" ").split("|").map((s) => s.trim()).filter(Boolean)) {
  const [command, ...steps] = scene.split(" > "), words = command.split(" "), options = Object.fromEntries(words.filter((w) => w.includes("=")).map((w) => { const [k, v] = w.split("="); return [k, /^\d$/.test(v) && k !== "leader" ? Number(v) : v === "true" ? true : v]; }));
  let now = await hands.command(words.filter((w) => !w.includes("=")).join(" "), options);
  for (const step of steps) {
    const menu = step.match(/^\[([^=\]]+)(?:=(.+))?\]$/);
    if (step.startsWith("{")) now = await hands.submit(now.form, JSON.parse(step));
    else if (menu) { const c = find(now.last, menu[1]); now = await hands.pick(c.custom_id, c.options.find((o) => !menu[2] || o.label.includes(menu[2]) || o.value === menu[2]).value); }
    else { const c = find(now.last, step); now = await hands.press(c.custom_id, c.label); }
  }
  console.log(`\n=== ${as}: ${scene}`);
  for (const m of now.sent) { console.log(textOf(m)); for (const p of problems(m)) { console.error(`✗ ${p}`); process.exitCode = 1; } }
  if (now.form) console.log(`(form) ${now.form.title}`);
  shown.push({ title: scene, html: now.sent.map(messageHtml).join("") + (now.form ? formHtml(now.form) : "") });
}
const out = fileURLToPath(new URL("../../exports/bot-local/", import.meta.url));
mkdirSync(out, { recursive: true });
const html = page(shown, { phone: true });
writeFileSync(`${out}${as}.html`, html);
try {
  const browser = await createRequire(import.meta.url)("playwright").chromium.launch(), tab = await browser.newPage({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 });
  await tab.setContent(html);
  await tab.screenshot({ path: `${out}${as}.png`, fullPage: true });
  await browser.close();
} catch { console.warn("No Playwright here, so only the HTML is written."); }
process.exit();
