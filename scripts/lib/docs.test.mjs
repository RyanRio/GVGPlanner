// The guides against the code: links, named files, npm scripts and commands that no longer exist.
//   npm.cmd run test:docs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const docs = ["README.md", "CLAUDE.md", "AGENTS.md", "bot/README.md", "bot/COMMANDS.md", ...readdirSync(path.join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
/** Made by a script or kept on one computer, so not in a fresh copy. */
const GENERATED = /^(exports|dist|public\/battle-data|mastersofdiscord|vendor|node_modules|supabase\/\.temp|bot\/state)(\/|$)|\.env|\.local\b/;
const problems = (check) => docs.flatMap((file) => check(file, read(file)).map((p) => `${file}: ${p}`));

test("links between the guides lead somewhere", () => {
  const anchor = (h) => h.toLowerCase().replace(/[^\p{L}\d\s-]/gu, "").trim().replace(/\s/g, "-");
  assert.deepEqual(problems((file, text) => [...text.matchAll(/\]\((?!https?:|mailto:)([^)\s]*)\)/g)].flatMap(([, link]) => {
    const [to, part] = link.split("#"), target = to ? path.join(path.dirname(file), to) : file;
    if (!existsSync(path.join(root, target))) return GENERATED.test(target) ? [] : [`no file ${link}`];
    if (!part) return [];
    return [...read(target).matchAll(/^#+ (.+)$/gm)].some(([, h]) => anchor(h) === part) ? [] : [`no heading ${link}`];
  })), []);
});

test("files named in the guides exist", () => {
  const FILE = /^(?:src|shared|scripts|bot|worker|docs|supabase|battle-engine|gym-roster-browser)\/[\w./-]+$/;
  assert.deepEqual(problems((file, text) => [...text.matchAll(/`([^`\s]+)`/g)].map(([, name]) => name).filter((name) => FILE.test(name) && !GENERATED.test(name) && !["", path.dirname(file)].some((from) => existsSync(path.join(root, from, name))))), []);
});

test("npm scripts named in the guides exist", () => {
  const scripts = { "": JSON.parse(read("package.json")).scripts, bot: JSON.parse(read("bot/package.json")).scripts, "../BattlePlanner": null, "gym-roster-browser": JSON.parse(read("gym-roster-browser/package.json")).scripts };
  assert.deepEqual(problems((_, text) => [...text.matchAll(/npm(?:\.cmd)?((?: --prefix [\w./-]+)?) run ([a-z][\w:-]*)/g)].flatMap(([whole, prefix, name]) => {
    const own = scripts[prefix.replace(" --prefix ", "")];
    return own && !own[name] ? [whole] : [];
  })), []);
});

test("every guide in docs/ is in the README's list", () => {
  const readme = read("README.md");
  assert.deepEqual(docs.filter((d) => d.startsWith("docs/") && !readme.includes(`(${d})`)), []);
});

test("the tool's guide has every command", () => {
  const guide = read("docs/AGENT-CLI.md"), tool = read("scripts/gvg-agent.ts");
  const commands = [...tool.matchAll(/^ {4}case "([a-z-]+)":/gm)].map((m) => m[1]);
  assert.ok(commands.length > 20);
  assert.deepEqual(commands.filter((c) => !guide.includes(`\`${c}\``)), []);
});

const bot = existsSync(path.join(root, "bot/node_modules")) ? false : "needs npm.cmd --prefix bot ci";
test("the bot's guide has every command and subcommand", { skip: bot }, async () => {
  const guide = read("bot/COMMANDS.md");
  const names = await botCommands();
  assert.ok(names.length > 20);
  assert.deepEqual(names.filter((n) => !guide.includes(n)), []);
});
async function botCommands() {
  const { allCommands } = await import("../../bot/src/commands.mjs");
  return allCommands.flatMap((c) => {
    const { name, options = [], type = 1 } = c.toJSON ? c.toJSON() : c;
    if (type !== 1) return [name];
    const subs = options.flatMap((o) => (o.type === 1 ? [`/${name} ${o.name}`] : o.type === 2 ? (o.options ?? []).map((s) => `/${name} ${o.name} ${s.name}`) : []));
    return subs.length ? subs : [`/${name}`];
  });
}
