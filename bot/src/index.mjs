import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig, configProblems } from "./config.mjs";
import { createBackend } from "./backend.mjs";
import { createHandler } from "./handler.mjs";
import { jobsButton } from "./jobs.mjs";
import { deliverDuePings } from "./pings.mjs";
import { deliverDatamineReminder } from "./datamine.mjs";
import { createFun } from "./fun.mjs";
import { installFileLog, LOG_DIR } from "./log.mjs";
import { claimInstance } from "./instance.mjs";

installFileLog();
console.log(`Rampardos starting; logging to ${LOG_DIR}.`);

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
  // One copy at a time, however it was started: two would answer every command twice.
  let stop = () => {};
  const instance = await claimInstance({ onStop: () => stop() });
  if (!instance)
    throw new Error("Rampardos is already running on this computer; this copy is stopping.");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });
  let pingTimer = null;
  let summonTimer = null;
  stop = () => {
    if (pingTimer) clearInterval(pingTimer);
    if (summonTimer) clearInterval(summonTimer);
    client.destroy();
    instance.close();
    process.exitCode = 0;
    setTimeout(() => process.exit(), 3000).unref();
  };
  const fun = createFun();
  client.once(Events.ClientReady, (ready) => {
    console.log(
      `Rampardos connected as ${ready.user.tag}; guild ${config.guildId}. No commands registered or messages sent at startup.`,
    );
    instance.ready();
    const post = async (channelId, message) => {
      const channel = await client.channels.fetch(channelId);
      await channel.send(message);
    };
    // Scheduled pings (/gvg plan ping_online) and the /datamine reminder: check for due ones every minute.
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const done = await deliverDuePings(backend, post, Date.now(), { components: (channelId) => jobsButton(config, channelId) });
        for (const d of done)
          (d.status === "failed" ? console.error : console.log)(`Scheduled ping ${d.id} (${d.member}): ${d.status}${d.error ? ` — ${d.error}` : ""}`);
      } catch (error) {
        console.error(`Scheduled ping check failed; will retry. ${error?.message ?? ""}`);
      }
      try {
        const r = await deliverDatamineReminder(backend.datamine, post);
        if (r) (r.status === "failed" ? console.error : console.log)(`Datamine reminder: ${r.status}${r.error ? ` — ${r.error}` : ""}`);
      } catch (error) {
        console.error(`Datamine reminder check failed; will retry. ${error?.message ?? ""}`);
      } finally {
        busy = false;
      }
    };
    pingTimer = setInterval(tick, 60_000);
    // Summoning circles (/summon): send due pings and delete finished circles.
    let summoning = false;
    summonTimer = setInterval(async () => {
      const guild = client.guilds.cache.get(config.guildId);
      if (summoning || !guild) return;
      summoning = true;
      try {
        await fun.tick(guild);
      } catch (error) {
        console.error(`Summoning circle check failed; will retry. ${error?.message ?? ""}`);
      } finally {
        summoning = false;
      }
    }, 15_000);
  });
  client.on(Events.InteractionCreate, createHandler(config, backend, undefined, { fun }));
  client.on(Events.Error, (error) =>
    console.error(`Discord connection error: ${error?.message ?? "unknown"} (credentials omitted).`),
  );
  client.on(Events.Warn, () =>
    console.warn("Discord client warning; inspect connectivity/configuration."),
  );
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop());
  try {
    await client.login(config.token);
  } catch {
    console.error(
      "Discord login failed. Check the token and network; credentials omitted.",
    );
    client.destroy();
    instance.close();
    process.exitCode = 1;
  }
}
