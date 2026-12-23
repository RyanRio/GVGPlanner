import { REST, Routes } from "discord.js";
import { allCommands } from "./commands.mjs";
import { loadConfig, configProblems, safeConfigSummary } from "./config.mjs";
import { createBackend } from "./backend.mjs";

const config = await loadConfig();
const action = process.argv[2] ?? "doctor";
async function discover() {
  if (!config.token) throw new Error("RAMPARDOS_TOKEN is not available.");
  const rest = new REST({ version: "10" }).setToken(config.token);
  const app = await rest.get("/oauth2/applications/@me");
  const guilds = await rest.get(Routes.userGuilds());
  const details = [];
  for (const guild of guilds) {
    const [channels, roles] = await Promise.all([
      rest.get(Routes.guildChannels(guild.id)),
      rest.get(Routes.guildRoles(guild.id)),
    ]);
    details.push({
      id: guild.id,
      name: guild.name,
      channels: channels
        .filter((c) => [0, 5].includes(c.type))
        .map(({ id, name }) => ({ id, name })),
      roles: roles.map(({ id, name }) => ({ id, name })),
    });
  }
  return { applicationId: app.id, applicationName: app.name, guilds: details };
}
try {
  if (action === "discover") {
    console.log(JSON.stringify(await discover(), null, 2));
    if (config.serviceKey && config.supabaseUrl)
      console.log(
        JSON.stringify(await createBackend(config).candidates(), null, 2),
      );
  } else if (action === "doctor") {
    console.log(JSON.stringify(safeConfigSummary(config), null, 2));
    const problems = configProblems(config);
    for (const problem of problems) console.log(`Missing: ${problem}`);
    if (config.serviceKey && config.supabaseUrl) {
      const backend = createBackend(config);
      console.log(JSON.stringify(await backend.candidates(), null, 2));
      if (config.guildId) {
        const integration = await backend.integration(config.guildId);
        console.log(
          `Backend integration enabled: ${Boolean(integration?.enabled)}`,
        );
      }
    }
    if (problems.length) process.exitCode = 1;
  } else if (action === "configure") {
    const problems = configProblems(config);
    if (problems.length) throw new Error(problems.join("\n"));
    const enabled = process.argv.includes("--enable");
    console.log(
      JSON.stringify({ ...safeConfigSummary(config), enabled }, null, 2),
    );
    if (!process.argv.includes("--apply"))
      console.log(
        "Preview only. Add --apply to save this integration; --enable allows command usage.",
      );
    else {
      await createBackend(config).configure(config, enabled);
      console.log(
        `Integration saved (${enabled ? "enabled" : "disabled"}). No Discord messages sent.`,
      );
    }
  } else if (action === "register") {
    const problems = configProblems(config);
    if (problems.length) throw new Error(problems.join("\n"));
    console.log(
      JSON.stringify(
        { guildId: config.guildId, commands: allCommands.map((c) => c.toJSON()) },
        null,
        2,
      ),
    );
    if (!process.argv.includes("--apply"))
      console.log(
        "Preview only. Add --apply to upsert the guild-only /gvg, /datamine, /samuel and /summon commands and the Report GVG run message menu. Other commands are preserved.",
      );
    else {
      const rest = new REST({ version: "10" }).setToken(config.token);
      const app = await rest.get("/oauth2/applications/@me");
      if (config.applicationId && config.applicationId !== app.id)
        throw new Error("Configured application ID does not match the token.");
      for (const c of allCommands)
        await rest.post(Routes.applicationGuildCommands(app.id, config.guildId), {
          body: c.toJSON(),
        });
      console.log(
        `Registered /gvg, /datamine, /samuel, /summon and the Report GVG run menu in guild ${config.guildId}. No messages sent.`,
      );
    }
  } else
    throw new Error("Use doctor, discover, configure, register, or npm start.");
} catch (error) {
  console.error(error.message || "Bot setup failed; credentials omitted.");
  process.exitCode = 1;
}
