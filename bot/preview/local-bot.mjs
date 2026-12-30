// The bot's real handler on the local database of a rehearsal (docs/REHEARSAL.md), without Discord.
import { readFileSync } from "node:fs";
import { createBackend } from "../src/backend.mjs";
import { createBattleData } from "../src/battle-data.mjs";
import { parseEnv } from "../src/config.mjs";
import { createHandler } from "../src/handler.mjs";
import { CHANNEL, discordId, GUILD, OFFICER } from "../../scripts/rehearsal/people.mjs";
import { createHands } from "./world.mjs";

export async function localBot() {
  const env = parseEnv(readFileSync(new URL("../../.env.seed.local", import.meta.url), "utf8"));
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(env.SUPABASE_URL ?? "")) throw new Error("This only works on a local database.");
  const config = { guildId: GUILD, channelIds: [CHANNEL], allowAllChannels: false, officerRoleIds: [], officerUserIds: [OFFICER], supabaseUrl: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY };
  const integration = await createBackend(config).integration(GUILD);
  if (!integration) throw new Error("No invented gym here yet: npm run rehearsal:gym");
  Object.assign(config, { gymId: integration.gym_id, reportingProfileId: integration.reporting_profile_id });
  const backend = createBackend(config), handler = createHandler(config, backend, undefined, { battle: createBattleData({}) });
  /** `as`: a player's or guest's name, "officer" or "stranger". */
  const handsOf = (as) => createHands(handler, { user: as === "officer" ? OFFICER : as === "stranger" ? "900000000000000999" : discordId(as), name: as }, { guild: GUILD, channel: CHANNEL });
  return { backend, handsOf, context: () => backend.context({ p_guild_id: GUILD, p_channel_id: CHANNEL, p_actor_id: OFFICER, p_role_ids: [], p_permissions: "0" }) };
}
