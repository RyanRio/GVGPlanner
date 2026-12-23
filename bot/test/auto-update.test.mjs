import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIo, launcherSource, MAX_TRIES, runOnce, taskScript } from "../src/auto-update.mjs";
import { askInstance, claimInstance } from "../src/instance.mjs";

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);

/** A pretend computer: `broken` copies never connect. */
function fake({ state = {}, live = null, latest = NEW, broken = [], prepareError = null, migrations = [], commands = "v1" } = {}) {
  const calls = [];
  const io = {
    calls, state: { ...state }, live, latestSha: latest, broken, prepareError,
    log: (text) => calls.push(`log ${text}`),
    load: () => structuredClone(io.state),
    save: (s) => { io.state = structuredClone(s); },
    running: async () => io.live,
    latest: async () => io.latestSha,
    prepare: async (slot, sha) => { calls.push(`prepare ${slot} ${sha[0]}`); if (io.prepareError) throw new Error(io.prepareError); },
    newMigrations: () => migrations,
    start: async (slot) => { calls.push(`start ${slot}`); if (io.broken.includes(slot)) return false; io.live = { slot, root: slot, pid: 1, ready: true }; return true; },
    stop: async () => { calls.push("stop"); io.live = null; return true; },
    commandsHash: async () => commands,
    register: async (slot) => { calls.push(`register ${slot}`); },
    did: () => calls.filter((c) => !c.startsWith("log ")),
  };
  return io;
}
const current = { current: "a", sha: OLD, commands: "v1" };
const onA = { slot: "a", root: "a", pid: 1, ready: true };

test("first run: prepares copy a, starts it, registers the commands", async () => {
  const io = fake();
  await runOnce(io);
  assert.deepEqual(io.did(), ["prepare a b", "start a", "register a"]);
  assert.equal(io.state.current, "a");
  assert.equal(io.state.sha, NEW);
});

test("nothing new: nothing happens; a bot that isn't running is started", async () => {
  const io = fake({ state: current, live: onA, latest: OLD });
  await runOnce(io);
  assert.deepEqual(io.calls, []);
  io.live = null;
  await runOnce(io);
  assert.deepEqual(io.did(), ["start a"]);
});

test("a new commit is prepared before the running copy is stopped; unchanged commands aren't registered", async () => {
  const io = fake({ state: current, live: onA });
  await runOnce(io);
  assert.deepEqual(io.did(), ["prepare b b", "stop", "start b"]);
  assert.equal(io.state.current, "b");
});

test("changed commands are registered once", async () => {
  const io = fake({ state: current, live: onA, commands: "v2" });
  await runOnce(io);
  await runOnce(io);
  assert.equal(io.did().filter((c) => c === "register b").length, 1);
});

test("failed tests leave the running copy alone, and the commit is given up on after a few tries", async () => {
  const io = fake({ state: current, live: onA, prepareError: "tests failed" });
  for (let i = 0; i < MAX_TRIES + 2; i++) await runOnce(io);
  assert.deepEqual(io.did(), Array(MAX_TRIES).fill("prepare b b"));
  assert.equal(io.live.slot, "a");
  assert.equal(io.state.sha, OLD);
  io.prepareError = null;
  await runOnce(io, { byHand: true });
  assert.equal(io.state.sha, NEW);
});

test("a version that doesn't connect is replaced by the previous one", async () => {
  const io = fake({ state: current, live: onA, broken: ["b"] });
  await runOnce(io);
  assert.deepEqual(io.did(), ["prepare b b", "stop", "start b", "stop", "start a"]);
  assert.equal(io.live.slot, "a");
  assert.equal(io.state.current, "a");
});

test("new migrations hold the update until someone says they are applied", async () => {
  const io = fake({ state: current, live: onA, migrations: ["1_new.sql"] });
  await runOnce(io);
  await runOnce(io);
  assert.deepEqual(io.did(), ["prepare b b"]);
  await runOnce(io, { migrationsApplied: true });
  assert.equal(io.state.sha, NEW);
  assert.equal(io.state.held, null);
});

test("a copy started by hand, or a bot stopped by hand, is left alone", async () => {
  const io = fake({ state: current, live: { slot: null, root: "C:/work", pid: 9, ready: true } });
  await runOnce(io);
  const off = fake({ state: { ...current, stopped: true } });
  await runOnce(off);
  assert.deepEqual([...io.did(), ...off.did()], []);
});

test("one copy at a time: the second claim is refused, status and stop reach the first", async () => {
  const name = `rampardos-test-${process.pid}`;
  const path = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
  assert.equal(await askInstance("status", { path }), null);
  let stopped = false;
  const first = await claimInstance({ path, root: "here", onStop: () => { stopped = true; } });
  assert.equal(await claimInstance({ path }), null);
  assert.deepEqual(await askInstance("status", { path }), { pid: process.pid, root: "here", ready: false });
  first.ready();
  assert.equal((await askInstance("stop", { path })).ready, true);
  assert.equal(stopped, true);
  first.close();
  assert.equal(await askInstance("status", { path }), null);
});

test("the task and its launcher quote folders with spaces and apostrophes", () => {
  const home = "C:\\Ryan's stuff\\GVG";
  assert.match(launcherSource(home), /\["run", "--scheduled"\], "C:\\\\Ryan's stuff\\\\GVG"/);
  assert.match(taskScript(home, "C:\\node.exe"), /-Argument '--headless "C:\\node\.exe" "C:\\Ryan''s stuff/);
});

test("preparing a copy whose git setup was cut short never touches the working folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rampardos-auto-"));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
  const origin = join(dir, "origin");
  const home = join(dir, "home");
  try {
    mkdirSync(origin);
    git(origin, "init", "--quiet");
    writeFileSync(join(origin, "f.txt"), "one");
    git(origin, "add", ".");
    git(origin, "commit", "--quiet", "-m", "1");
    git(dir, "clone", "--quiet", origin, home);
    writeFileSync(join(origin, "f.txt"), "two");
    git(origin, "commit", "--quiet", "-am", "2");
    const before = git(home, "rev-parse", "--abbrev-ref", "HEAD");
    writeFileSync(join(home, "f.txt"), "my edit");
    const copy = join(home, "bot", "state", "auto", "a");
    mkdirSync(join(copy, ".git"), { recursive: true });
    // This small repository has no BattlePlanner submodule, so preparing ends there, after the checkout.
    await assert.rejects(createIo(home).prepare("a", git(origin, "rev-parse", "HEAD")), /submodule/);
    assert.equal(readFileSync(join(copy, "f.txt"), "utf8"), "two");
    assert.equal(readFileSync(join(home, "f.txt"), "utf8"), "my edit");
    assert.equal(git(home, "rev-parse", "--abbrev-ref", "HEAD"), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
