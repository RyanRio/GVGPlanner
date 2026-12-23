// Reads the files pair-sources.mjs works on: BattlePlanner's pair data and the pinned datamine.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findBattlePlannerRoot } from "./battleplanner-root.mjs";
import { parseDataminePairs } from "./pair-sources.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export function readBattlePlanner(name) {
  const root = findBattlePlannerRoot(repoRoot);
  const file = root && join(root, "data", "normalized", name);
  if (!file || !existsSync(file)) throw new Error(`BattlePlanner's ${name} is missing${root ? ` in ${root}` : ""}. Run: git submodule update --init vendor/battleplanner`);
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Every pair in the pinned datamine, oldest version first; empty (with a warning) when the submodule is not set up. */
export function readDataminePairs() {
  const repo = join(repoRoot, "vendor", "pokemas-datamine");
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (!existsSync(join(repo, ".git"))) {
    console.warn("The datamine is not set up (npm.cmd run datamine:sync), so new pairs are not checked against it.");
    return [];
  }
  return git("ls-tree", "-r", "--name-only", "HEAD").split("\n").filter((path) => /(^|\/)[^/]*Trainer\.txt$/.test(path))
    .flatMap((path) => parseDataminePairs(git("show", `HEAD:${path}`), path.split("/")[0]));
}
