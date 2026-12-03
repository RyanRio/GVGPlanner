import { createClient } from "@supabase/supabase-js";
import { createScreenshotReader } from "./screenshot.mjs";
import { withEventStart } from "./domain.mjs";

export function createBackend(config) {
  const client = createClient(config.supabaseUrl, config.serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  async function rpc(name, args, timeoutMs = 15000) {
    const { data, error } = await client
      .rpc(name, args)
      .abortSignal(AbortSignal.timeout(timeoutMs));
    if (error) {
      const failure = new Error(error.message || "Planner request failed.");
      failure.code = error.code;
      throw failure;
    }
    return data;
  }
  return {
    context: async (actor, { timeoutMs = 15000 } = {}) =>
      withEventStart(await rpc("read_discord_battle_context", actor, timeoutMs)),
    receipt: (actor, interactionId) =>
      rpc("read_discord_battle_receipt", {
        ...actor,
        p_interaction_id: interactionId,
      }),
    link: (actor, userId, memberId) =>
      rpc("link_discord_battle_member", {
        ...actor,
        p_user_id: userId,
        p_member_slug: memberId,
      }),
    report: (actor, interactionId, challengeId, id, revision, report) =>
      rpc("record_discord_battle_report", {
        ...actor,
        p_interaction_id: interactionId,
        p_challenge_id: challengeId,
        p_report_id: id,
        p_expected_revision: revision,
        p_report: report,
      }),
    evidence: (actor, interactionId, reportId, evidence) =>
      rpc("record_discord_run_evidence", {
        ...actor,
        p_interaction_id: interactionId,
        p_report_id: reportId,
        p_evidence: evidence,
      }),
    setAvailability: (actor, memberId, timezone, note) =>
      rpc("set_discord_member_availability", {
        ...actor,
        p_member_slug: memberId ?? null,
        p_timezone: timezone ?? null,
        p_note: note ?? null,
      }),
    addScheduleEntry: (actor, memberId, entry, replaceUsual = false) =>
      rpc("add_discord_schedule_entry", {
        ...actor,
        p_member_slug: memberId ?? null,
        p_entry: entry,
        p_replace_usual: replaceUsual,
      }),
    removeScheduleEntry: (actor, entryId) =>
      rpc("remove_discord_schedule_entry", { ...actor, p_entry_id: entryId }),
    /** Download, keep locally and read a results screenshot (see screenshot.mjs). */
    readScreenshot: createScreenshotReader(config),
    async integration(guildId) {
      const { data, error } = await client
        .from("gym_discord_integrations")
        .select("*")
        .eq("guild_id", guildId)
        .maybeSingle();
      if (error)
        throw new Error(
          "Integration configuration unavailable. Apply the bot migration first.",
        );
      return data;
    },
    async configure(config, enabled) {
      const { error } = await client.from("gym_discord_integrations").upsert({
        guild_id: config.guildId,
        gym_id: config.gymId,
        reporting_profile_id: config.reportingProfileId,
        channel_ids: config.channelIds,
        allow_all_channels: Boolean(config.allowAllChannels),
        officer_role_ids: config.officerRoleIds,
        officer_user_ids: config.officerUserIds,
        enabled,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
    },
    async candidates() {
      const [gyms, profiles] = await Promise.all([
        client.from("gyms").select("id,name"),
        client
          .from("profiles")
          .select("id,display_name")
          .eq("app_role", "admin"),
      ]);
      if (gyms.error || profiles.error)
        throw new Error("Backend discovery failed.");
      return { gyms: gyms.data, adminProfiles: profiles.data };
    },
  };
}
