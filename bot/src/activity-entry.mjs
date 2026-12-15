// Discord Activity entry points for the sync grid editor (docs/DISCORD-ACTIVITY.md). Nothing here runs on bot start.
//
// 1. The PRIMARY_ENTRY_POINT command: the activity's "Launch" entry in the App Launcher. Discord launches the
//    activity itself (handler DISCORD_LAUNCH_ACTIVITY), so the bot needs no code for it. Entry point commands are
//    GLOBAL (application) commands, never guild commands; preview/register with:
//      npm --prefix bot run register-activity            (preview: prints the command JSON)
//      npm --prefix bot run register-activity -- --apply (creates/updates it; sends no messages)
//    Discord may already have created a default entry point when Activities were enabled; --apply edits that one
//    instead of adding a second (an application has at most one).
// 2. An "Open grid editor" button on the /gvg build card: answer the button with launchGridEditor(interaction)
//    (interaction response type 12, LAUNCH_ACTIVITY). See the doc for the exact lines to add to builds.mjs.

/** ApplicationCommandType.PrimaryEntryPoint = 4; EntryPointCommandHandlerType.DiscordLaunchActivity = 2. */
export const GRID_EDITOR_ENTRY_POINT = Object.freeze({
  type: 4,
  name: "grid",
  description: "Edit your sync pair builds' grids (GVGPlanner)",
  handler: 2,
  // Guild text/voice channels only (0 = guild install context), as the planner works per gym server.
  integration_types: [0],
  contexts: [0],
});

export const OPEN_GRID_EDITOR_LABEL = "Open grid editor";

/** Answer a button (or slash command) interaction by launching the activity for the user. */
export async function launchGridEditor(interaction) {
  if (typeof interaction.launchActivity !== "function") throw new Error("This discord.js version can't launch activities (needs 14.17+).");
  return interaction.launchActivity();
}

/** Upsert the entry point command (one per application). `rest` is a discord.js REST client with the bot token. */
export async function registerGridEditorEntryPoint(rest, applicationId, Routes) {
  const existing = await rest.get(Routes.applicationCommands(applicationId));
  const current = existing.find((c) => c.type === 4);
  if (current) return rest.patch(Routes.applicationCommand(applicationId, current.id), { body: GRID_EDITOR_ENTRY_POINT });
  return rest.post(Routes.applicationCommands(applicationId), { body: GRID_EDITOR_ENTRY_POINT });
}
