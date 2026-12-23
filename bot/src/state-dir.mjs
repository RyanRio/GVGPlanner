// Where the bot keeps its files (purposes, Samuel's entries, the datamine date, logs): bot/state, gitignored.
// The automatic updater runs the bot from its own copy of the code and points this at the original bot/state.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STATE_DIR = process.env.RAMPARDOS_STATE_DIR
  ? resolve(process.env.RAMPARDOS_STATE_DIR)
  : fileURLToPath(new URL("../state", import.meta.url));
