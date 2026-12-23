// Keeps the bot running and up to date with main (bot/README.md, "Automatic start and updates").
//   npm.cmd --prefix bot run auto -- <install | uninstall | status | run | stop | start>
// A Windows scheduled task does one `run` at sign-in and every 15 minutes. It never touches the folder you work in:
// the code runs from two copies under bot/state/auto (a and b). A new version is built and tested in the idle copy,
// then the bot is switched over; if it doesn't connect, the previous copy is started again.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { askInstance, claimInstance, UPDATER_PIPE } from "./instance.mjs";

export const TASK_NAME = "Rampardos bot";
export const EVERY_MINUTES = 15;
/** A commit that keeps failing is left alone after this many tries, until main moves or `run` is used by hand. */
export const MAX_TRIES = 3;
const MIGRATIONS = "supabase/migrations";
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const short = (sha) => sha.slice(0, 7);

/**
 * One pass. `io` does the real work (see createIo) so the order of the steps can be tested.
 * `byHand`: started by a person, so retry a commit that was given up on.
 * `migrationsApplied`: the person says the new database migrations are already on the hosted project.
 */
export async function runOnce(io, { byHand = false, migrationsApplied = false } = {}) {
  const state = io.load();
  const save = (changes) => io.save(Object.assign(state, changes));
  if (state.stopped) return io.log("Stopped by hand; use `start` to turn the bot back on.");

  let running = await io.running();
  if (running && !running.slot) return io.log(`A copy started by hand is running from ${running.root} (process ${running.pid}); leaving it alone.`);
  if (!running && state.current) {
    io.log(`The bot isn't running; starting ${state.current} (${short(state.sha)}).`);
    if (await io.start(state.current)) running = await io.running();
    else io.log("It didn't connect. Trying again at the next check.");
  }

  const target = await io.latest();
  if (target !== state.sha) {
    const tries = state.failed?.sha === target ? state.failed.tries : 0;
    if (tries >= MAX_TRIES && !byHand) return;
    if (state.held === target && !migrationsApplied) return;
    const next = state.current === "a" ? "b" : "a";
    const fail = (why) => {
      save({ failed: { sha: target, tries: tries + 1 } });
      io.log(`Update to ${short(target)} failed (try ${tries + 1}): ${why}${state.current ? ` Staying on ${short(state.sha)}.` : ""}`);
    };
    io.log(`Preparing ${short(target)} in copy ${next}.`);
    try {
      await io.prepare(next, target);
    } catch (error) {
      return fail(error.message);
    }
    const added = state.current ? io.newMigrations(state.current, next) : [];
    if (added.length && !migrationsApplied) {
      save({ held: target });
      return io.log(`Holding ${short(target)}: it adds database migrations (${added.join(", ")}). Apply them to the hosted project, then use \`run --migrations-applied\`.`);
    }
    if (running && !(await io.stop())) return fail("the running copy didn't stop.");
    if (!(await io.start(next))) {
      await io.stop();
      if (state.current && !(await io.start(state.current))) io.log("The previous version didn't connect either. Trying again at the next check.");
      return fail("the new version didn't connect.");
    }
    save({ current: next, sha: target, failed: null, held: null });
    io.log(`Now running ${short(target)}.`);
  }

  // Commands are registered only when their definitions changed, and only from a version that is live.
  const commands = await io.commandsHash(state.current);
  if (commands !== state.commands) {
    await io.register(state.current);
    save({ commands });
    io.log("Registered the changed commands with Discord.");
  }
}

export function createIo(home) {
  const stateDir = join(home, "bot", "state");
  const auto = join(stateDir, "auto");
  const stateFile = join(auto, "auto.json");
  const logFile = join(auto, "auto.log");
  const slotDir = (slot) => join(auto, slot);
  mkdirSync(auto, { recursive: true });

  const log = (text) => {
    console.log(text);
    if (existsSync(logFile) && statSync(logFile).size > 1_000_000) renameSync(logFile, `${logFile}.old`);
    appendFileSync(logFile, `${new Date().toISOString()} ${text}\n`);
  };
  // npm is a .cmd file on Windows, which needs a shell; every argument here is a constant.
  const exec = (file, args, { cwd = home, env = {}, minutes = 5 } = {}) =>
    new Promise((ok, fail) => {
      const viaShell = file === "npm";
      execFile(viaShell ? [file, ...args].join(" ") : file, viaShell ? [] : args, {
        cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", ...env },
        encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: minutes * 60_000, windowsHide: true, shell: viaShell,
      }, (error, stdout, stderr) => {
        if (!error) return ok(stdout);
        const tail = `${stdout}\n${stderr}`.trim().split(/\r?\n/).filter((l) => /not ok|✖|error|fatal/i.test(l)).slice(-5).join(" | ");
        fail(new Error(`\`${file} ${args.join(" ")}\` failed. ${tail}`));
      });
    });
  const botEnv = { RAMPARDOS_STATE_DIR: stateDir, RAMPARDOS_ENV_FILE: join(home, "bot", ".env") };
  const running = async () => {
    const found = await askInstance();
    return found && { ...found, slot: ["a", "b"].find((s) => samePath(found.root, slotDir(s))) ?? null };
  };

  return {
    log,
    running,
    load: () => {
      try { return JSON.parse(readFileSync(stateFile, "utf8")); } catch (error) {
        if (error.code === "ENOENT") return {};
        throw error;
      }
    },
    save: (state) => {
      writeFileSync(`${stateFile}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
      renameSync(`${stateFile}.tmp`, stateFile);
    },
    latest: async () => {
      const sha = (await exec("git", ["ls-remote", "origin", "refs/heads/main"], { minutes: 1 })).split(/\s/)[0];
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Couldn't read main from GitHub.");
      return sha;
    },
    /** Build `sha` in a copy: code, BattlePlanner, packages, battle data, tests. */
    prepare: async (slot, sha) => {
      const cwd = slotDir(slot);
      const origin = (await exec("git", ["remote", "get-url", "origin"])).trim();
      // Every time, not just the first: it repairs a copy whose setup was cut short. In a broken copy git would
      // otherwise use the repository around it, your working folder, and the forced checkout would undo your edits.
      mkdirSync(cwd, { recursive: true });
      await exec("git", ["init", "--quiet"], { cwd });
      if ((await exec("git", ["rev-parse", "--show-prefix"], { cwd })).trim()) throw new Error(`${cwd} isn't its own git repository.`);
      await exec("git", ["config", "remote.origin.url", origin], { cwd });
      await exec("git", ["fetch", "--quiet", "--depth", "1", "origin", sha], { cwd });
      await exec("git", ["checkout", "--quiet", "--force", "--detach", sha], { cwd });
      await exec("git", ["submodule", "update", "--init", "--force", "--depth", "1", "vendor/battleplanner"], { cwd });
      const lock = createHash("sha256").update(readFileSync(join(cwd, "bot", "package-lock.json"))).digest("hex");
      const marker = join(cwd, "bot", "node_modules", ".rampardos-lock");
      if (!existsSync(marker) || readFileSync(marker, "utf8") !== lock) {
        await exec("npm", ["ci", "--no-audit", "--no-fund"], { cwd: join(cwd, "bot") });
        writeFileSync(marker, lock);
      }
      await exec(process.execPath, ["scripts/build-battle-data.mjs"], { cwd, env: { BATTLEPLANNER_ROOT: "vendor/battleplanner" } });
      await exec("npm", ["test"], { cwd: join(cwd, "bot"), minutes: 10 });
    },
    newMigrations: (from, to) => {
      const list = (slot) => readdirNames(join(slotDir(slot), MIGRATIONS));
      const have = new Set(list(from));
      return list(to).filter((f) => !have.has(f));
    },
    /** Start a copy and wait up to a minute for it to connect to Discord. */
    start: async (slot) => {
      const out = openSync(join(auto, `bot-output-${slot}.log`), "w");
      const child = spawn(process.execPath, ["src/index.mjs"], {
        cwd: join(slotDir(slot), "bot"), env: { ...process.env, ...botEnv }, detached: true, stdio: ["ignore", out, out], windowsHide: true,
      });
      closeSync(out);
      let exited = false;
      child.once("exit", () => { exited = true; });
      child.once("error", () => { exited = true; });
      child.unref();
      for (const end = Date.now() + 60_000; Date.now() < end && !exited; await wait(500)) {
        const now = await running().catch(() => null);
        if (now?.ready && now.pid === child.pid) return true;
      }
      return false;
    },
    /** Stop the copy that is running, if it is one of ours. True when none is left. */
    stop: async () => {
      const now = await running();
      if (!now) return true;
      if (!now.slot) return false;
      await askInstance("stop");
      for (const end = Date.now() + 15_000; Date.now() < end; await wait(250)) {
        try { process.kill(now.pid, 0); } catch { return true; }
      }
      return false;
    },
    commandsHash: async (slot) =>
      createHash("sha256").update(await exec(process.execPath, ["src/cli.mjs", "register"], { cwd: join(slotDir(slot), "bot"), env: botEnv })).digest("hex"),
    register: (slot) => exec(process.execPath, ["src/cli.mjs", "register", "--apply"], { cwd: join(slotDir(slot), "bot"), env: botEnv }),
  };
}

function readdirNames(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")) : [];
}

const powershell = (script) =>
  new Promise((ok, fail) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; ${script}`], { encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => (error ? fail(new Error(stderr.trim().split(/\r?\n/)[0] || "PowerShell failed.")) : ok(stdout.trim())));
  });
const quoted = (text) => `'${String(text).replaceAll("'", "''")}'`;

/** The task's launcher: runs the updater from the copy that is live, so the updater is updated with the bot. */
export function launcherSource(home) {
  return `// Written by \`npm --prefix bot run auto -- install\`. Runs the updater from the bot copy that is live.
import { readFileSync } from "node:fs";
const { current } = JSON.parse(readFileSync(new URL("./auto.json", import.meta.url), "utf8"));
const { main } = await import(new URL(\`./\${current}/bot/src/auto-update.mjs\`, import.meta.url));
await main(["run", "--scheduled"], ${JSON.stringify(home)});
`;
}

export function taskScript(home, node = process.execPath) {
  const launcher = join(home, "bot", "state", "auto", "launch.mjs");
  // conhost --headless: no console window every 15 minutes.
  return `$user = "$env:USERDOMAIN\\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\conhost.exe" -Argument ${quoted(`--headless "${node}" "${launcher}"`)} -WorkingDirectory ${quoted(home)}
$triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $user), (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(${EVERY_MINUTES}) -RepetitionInterval (New-TimeSpan -Minutes ${EVERY_MINUTES})))
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName ${quoted(TASK_NAME)} -Description 'Starts the Rampardos Discord bot and keeps it on the latest main. See bot/README.md.' -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null`;
}

export async function main(args, home) {
  const action = args[0];
  const io = createIo(home);
  if (action === "status") {
    const state = io.load();
    const running = await io.running();
    const task = await powershell(`(Get-ScheduledTask -TaskName ${quoted(TASK_NAME)} -ErrorAction SilentlyContinue).State`).catch(() => "");
    console.log(`Task: ${task || "not installed"}`);
    console.log(`Bot: ${running ? `running from ${running.root} (process ${running.pid}${running.ready ? ", connected" : ", not connected"})` : "not running"}${state.stopped ? "; stopped by hand" : ""}`);
    console.log(`Version: ${state.sha ?? "none yet"}${state.held ? `; ${short(state.held)} is waiting for its database migrations` : ""}${state.failed ? `; ${short(state.failed.sha)} failed ${state.failed.tries} time(s)` : ""}`);
    return;
  }
  if (action === "uninstall") {
    await powershell(`Unregister-ScheduledTask -TaskName ${quoted(TASK_NAME)} -Confirm:$false`);
    return io.log("Removed the scheduled task. A running bot keeps running; use `stop` to stop it.");
  }
  if (!["install", "run", "stop", "start"].includes(action)) throw new Error("Use install, uninstall, status, run, stop or start.");
  const lock = await claimInstance({ path: UPDATER_PIPE });
  if (!lock) return console.log("Another update is in progress.");
  try {
    if (action === "stop") {
      io.save({ ...io.load(), stopped: true });
      return io.log((await io.stop()) ? "Stopped. The bot stays off until `start`." : "The bot didn't stop. If you started it by hand, stop it in its own window.");
    }
    if (action === "start") io.save({ ...io.load(), stopped: false });
    if (action === "install" && (await io.running())?.slot === null) throw new Error("Stop the bot you started by hand first, then install again.");
    await runOnce(io, { byHand: !args.includes("--scheduled"), migrationsApplied: args.includes("--migrations-applied") });
    if (action === "install") {
      if (!io.load().current) throw new Error("The first version didn't start, so the task wasn't installed. See the lines above.");
      writeFileSync(join(home, "bot", "state", "auto", "launch.mjs"), launcherSource(home));
      await powershell(taskScript(home));
      io.log(`Installed the scheduled task "${TASK_NAME}": at sign-in and every ${EVERY_MINUTES} minutes.`);
    }
  } catch (error) {
    io.log(`Failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    lock.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--home");
  await main(args, at >= 0 ? resolve(args[at + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."));
}
