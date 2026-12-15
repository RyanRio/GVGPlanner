// Preview (default) or register (--apply) the sync grid editor's PRIMARY_ENTRY_POINT command.
// Run by the user only: npm --prefix bot run register-activity [-- --apply]. Prints no credentials; sends no messages.
import { REST, Routes } from "discord.js";
import { loadConfig } from "./config.mjs";
import { GRID_EDITOR_ENTRY_POINT, registerGridEditorEntryPoint } from "./activity-entry.mjs";

try {
  console.log(JSON.stringify(GRID_EDITOR_ENTRY_POINT, null, 2));
  if (!process.argv.includes("--apply")) {
    console.log("Preview only. Add --apply to create/update the global entry point command (one per application).");
  } else {
    const config = await loadConfig();
    if (!config.token) throw new Error("RAMPARDOS_TOKEN is not available.");
    const rest = new REST({ version: "10" }).setToken(config.token);
    const app = await rest.get("/oauth2/applications/@me");
    if (config.applicationId && config.applicationId !== app.id) throw new Error("Configured application ID does not match the token.");
    const saved = await registerGridEditorEntryPoint(rest, app.id, Routes);
    console.log(`Entry point command "${saved.name}" registered. No messages sent.`);
  }
} catch (error) {
  console.error(error.message || "Registration failed; credentials omitted.");
  process.exitCode = 1;
}
