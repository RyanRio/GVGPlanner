import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig, configProblems } from "./config.mjs";
import { createBackend } from "./backend.mjs";
import { createHandler } from "./handler.mjs";
import { deliverDuePings } from "./pings.mjs";

const config = await loadConfig();
const problems = configProblems(config);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  const backend = createBackend(config);
  const integration = await backend.integration(config.guildId);
  if (!integration?.enabled)
    throw new Error(
      "Enable the reviewed Discord integration with the configure script before starting.",
    );
  if (
    Boolean(integration.allow_all_channels) !==
      Boolean(config.allowAllChannels) ||
    (!config.allowAllChannels &&
      JSON.stringify([...integration.channel_ids].sort()) !==
        JSON.stringify([...config.channelIds].sort()))
  )
    throw new Error(
      "Local and backend channel policies differ. Reconfigure before starting.",
    );
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });
  let pingTimer = null;
  client.once(Events.ClientReady, (ready) => {
    console.log(
      `Rampardos connected as ${ready.user.tag}; guild ${config.guildId}. No commands registered or messages sent at startup.`,
    );
    // Scheduled pings (/gvg plan ping_online): check for due ones every minute.
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const done = await deliverDuePings(backend, async (channelId, message) => {
          const channel = await client.channels.fetch(channelId);
          await channel.send(message);
        });
        if (done.length) console.log(`Scheduled pings: ${done.map((d) => d.status).join(", ")}.`);
      } catch {
        console.error("Scheduled ping check failed; will retry.");
      } finally {
        busy = false;
      }
    };
    pingTimer = setInterval(tick, 60_000);
  });
  client.on(Events.InteractionCreate, createHandler(config, backend));
  client.on(Events.Error, () =>
    console.error("Discord connection error; credentials omitted."),
  );
  client.on(Events.Warn, () =>
    console.warn("Discord client warning; inspect connectivity/configuration."),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      if (pingTimer) clearInterval(pingTimer);
      client.destroy();
      process.exitCode = 0;
    });
  try {
    await client.login(config.token);
  } catch {
    console.error(
      "Discord login failed. Check the token and network; credentials omitted.",
    );
    client.destroy();
    process.exitCode = 1;
  }
}
