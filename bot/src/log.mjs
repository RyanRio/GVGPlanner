// Mirror the bot's console output into daily files under bot/state/logs (gitignored), one
// timestamped line per call. Log text never includes credentials; keep it that way.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { format } from "node:util";
import { STATE_DIR } from "./state-dir.mjs";

export const LOG_DIR = join(STATE_DIR, "logs");

export function installFileLog(dir = LOG_DIR) {
  mkdirSync(dir, { recursive: true });
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      const now = new Date();
      try {
        appendFileSync(
          join(dir, `rampardos-${now.toISOString().slice(0, 10)}.log`),
          `${now.toISOString()} ${level.toUpperCase().padEnd(5)} ${format(...args)}\n`,
        );
      } catch {
        // A full disk or locked file must not take the bot down.
      }
    };
  }
}
