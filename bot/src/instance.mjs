// One bot per computer. The running bot listens on a local pipe; the system frees it when the process ends, so
// there is no stale lock file. The updater uses the same pipe to see which copy is running and to stop it.
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pipe = (name) => (process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`));
export const BOT_PIPE = pipe("rampardos-gvg-bot");
export const UPDATER_PIPE = pipe("rampardos-gvg-updater");
const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** Claim the pipe. Returns null when another process has it. `onStop` runs when the updater asks this copy to stop. */
export async function claimInstance({ path = BOT_PIPE, root = ROOT, onStop = () => {} } = {}) {
  let ready = false;
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      socket.end(JSON.stringify({ pid: process.pid, root, ready }));
      if (String(data).trim() === "stop") onStop();
    });
  });
  try {
    await new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(path, ok);
    });
  } catch (error) {
    if (error.code === "EADDRINUSE") return null;
    throw error;
  }
  return { ready: () => { ready = true; }, close: () => server.close() };
}

/** Ask the running copy for `{ pid, root, ready }`, or tell it to stop. Null when none is running. */
export function askInstance(message = "status", { path = BOT_PIPE, timeout = 5000 } = {}) {
  return new Promise((ok, fail) => {
    const socket = createConnection(path);
    let text = "";
    socket.setTimeout(timeout, () => socket.destroy(new Error("The running bot didn't answer.")));
    socket.on("connect", () => socket.write(`${message}\n`));
    socket.on("data", (d) => { text += d; });
    socket.on("end", () => {
      try { ok(JSON.parse(text)); } catch { fail(new Error("The running bot gave an unreadable answer.")); }
    });
    socket.on("error", (error) => (["ENOENT", "ECONNREFUSED"].includes(error.code) ? ok(null) : fail(error)));
  });
}
