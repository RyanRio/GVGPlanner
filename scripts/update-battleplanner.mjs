// Regenerate BattlePlanner's battle data, commit + push it there, then pin vendor/battleplanner to that commit here.
//   npm.cmd run battleplanner:update                  preview: regenerate + check in ../BattlePlanner, show what would be committed
//   npm.cmd run battleplanner:update -- --apply       also commit + push BattlePlanner, then pin and commit here (no push here)
// Options:
//   --fetch        download the latest brybry game data first (otherwise re-import the files already downloaded)
//   --all          also commit BattlePlanner changes outside the generated data (specs, engine edits); without it the
//                  script stops when such changes exist, so a data commit never depends on uncommitted code
//   --skip-check   skip BattlePlanner's build + tests (not recommended)
//   --pin-only     skip regeneration; just pin vendor/battleplanner to BattlePlanner's pushed HEAD
// The BattlePlanner checkout is BATTLEPLANNER_DEV, else the sibling ../BattlePlanner (never vendor/: that is the pin).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Report failures as a message, not a stack trace (a failed command has already printed its own output).
for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, (e) => { console.error(`\nbattleplanner:update: ${e?.message ?? e}`); process.exit(1); });

const args = new Set(process.argv.slice(2));
const known = ["--apply", "--fetch", "--all", "--skip-check", "--pin-only"];
for (const a of args) if (!known.includes(a)) throw new Error(`Unknown option ${a}. Options: ${known.join(" ")}`);
const apply = args.has("--apply");

const repo = process.cwd();
const bp = resolve(process.env.BATTLEPLANNER_DEV ?? join(repo, "..", "BattlePlanner"));
const vendor = join(repo, "vendor", "battleplanner");
if (!existsSync(join(bp, "src", "engine", "action-damage.ts"))) throw new Error(`No BattlePlanner checkout at ${bp} (set BATTLEPLANNER_DEV).`);
if (!existsSync(join(vendor, ".git"))) throw new Error("vendor/battleplanner isn't initialised: git submodule update --init vendor/battleplanner");

// Paths the import pipeline and web build write; everything else counts as a code change.
const GENERATED = ["data/normalized", "data/gear", "dist-web"];

const run = (cmd, argv, cwd, opts = {}) => {
  console.log(`$ ${cmd} ${argv.join(" ")}${cwd === repo ? "" : `   (in ${cwd})`}`);
  return execFileSync(cmd, argv, { cwd, stdio: opts.capture ? ["ignore", "pipe", "inherit"] : "inherit", encoding: "utf8", shell: process.platform === "win32" && cmd === "npm" });
};
const git = (cwd, ...argv) => execFileSync("git", ["-C", cwd, ...argv], { encoding: "utf8" }).trim();
const npm = (script) => run("npm", ["run", script], bp);
// Porcelain lines are "XY path"; read them untrimmed (a leading space is part of the status).
const changes = (cwd) => execFileSync("git", ["-C", cwd, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" })
  .split(/\r?\n/).filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, "").replace(/^"|"$/g, ""));
const isGenerated = (path) => GENERATED.some((g) => path === g || path.startsWith(`${g}/`));

// Preconditions: BattlePlanner on a branch that tracks a remote; no stray code changes unless --all.
const branch = git(bp, "rev-parse", "--abbrev-ref", "HEAD");
if (branch === "HEAD") throw new Error("BattlePlanner is on a detached HEAD; check out its main branch first.");
const upstream = (() => { try { return git(bp, "rev-parse", "--abbrev-ref", "@{u}"); } catch { return null; } })();
if (!upstream) throw new Error(`BattlePlanner's branch ${branch} has no upstream to push to.`);
const codeChanges = changes(bp).filter((p) => !isGenerated(p));
if (codeChanges.length && !args.has("--all")) {
  throw new Error(`BattlePlanner has changes outside the generated data:\n  ${codeChanges.join("\n  ")}\nCommit them first, or re-run with --all to commit them with the data.`);
}
const hereStaged = git(repo, "diff", "--cached", "--name-only");
if (apply && hereStaged) throw new Error(`GVGPlanner has staged changes; commit or unstage them first:\n  ${hereStaged.split(/\r?\n/).join("\n  ")}`);

if (!args.has("--pin-only")) {
  if (args.has("--fetch")) npm("fetch:brybry");
  // Order matters: the brybry import rewrites the pairs, the next steps add to them.
  for (const script of ["import:brybry", "import:superawakening", "import:forms", "import:mechanics", "build:web"]) npm(script);
  if (!args.has("--skip-check")) npm("check");
}

const pending = changes(bp);
const report = (() => { try { return JSON.parse(git(bp, "show", "HEAD:data/normalized/structured-import-report.json")); } catch { return {}; } })();
const now = (() => { try { return JSON.parse(readFileSync(join(bp, "data", "normalized", "structured-import-report.json"), "utf8")); } catch { return {}; } })();
console.log(`\nBattlePlanner (${branch} → ${upstream}): ${pending.length ? `${pending.length} changed file(s)` : "no changes"}; game data ${report.sourceVersion ?? "?"} → ${now.sourceVersion ?? "?"}`);
if (pending.length) console.log(execFileSync("git", ["-C", bp, "status", "--short", "--untracked-files=all"], { encoding: "utf8" }).trimEnd().split(/\r?\n/).slice(0, 40).map((l) => `  ${l}`).join("\n"));
const unpushed = Number(git(bp, "rev-list", "--count", `${upstream}..HEAD`));
if (unpushed) console.log(`  + ${unpushed} local commit(s) not pushed yet (they are pushed with --apply).`);

if (!apply) {
  console.log("\nPREVIEW ONLY. Re-run with --apply to commit + push BattlePlanner and pin vendor/battleplanner here.");
  process.exit(0);
}

if (pending.length) {
  if (args.has("--all")) git(bp, "add", "-A");
  else git(bp, "add", "-A", "--", ...GENERATED);
  const message = `Regenerate battle data${now.sourceVersion ? ` (game data ${now.sourceVersion})` : ""}`;
  run("git", ["-C", bp, "commit", "-m", message], repo);
}
if (pending.length || unpushed) run("git", ["-C", bp, "push"], repo);
const sha = git(bp, "rev-parse", "HEAD");

// Pin: fetch from the remote (proves the commit is pushed and clonable), check it out, regenerate public/battle-data.
const pinned = git(vendor, "rev-parse", "HEAD");
if (pinned === sha) {
  console.log(`\nvendor/battleplanner is already at ${sha.slice(0, 7)}; nothing to pin.`);
  process.exit(0);
}
run("git", ["-C", vendor, "fetch", "origin"], repo);
run("git", ["-C", vendor, "checkout", "--detach", sha], repo);
run("node", ["scripts/build-battle-data.mjs"], repo);
run("git", ["commit", "-m", `Pin BattlePlanner to ${sha.slice(0, 7)}${now.sourceVersion ? ` (game data ${now.sourceVersion})` : ""}`, "--", "vendor/battleplanner"], repo);
console.log(`\nPinned vendor/battleplanner ${pinned.slice(0, 7)} → ${sha.slice(0, 7)} and committed here (not pushed).`);
