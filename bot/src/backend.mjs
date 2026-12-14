import { createClient } from "@supabase/supabase-js";
import { createScreenshotReader } from "./screenshot.mjs";
import { createPurposeStore } from "./purpose.mjs";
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
    /** Cheer pairs this roster player can field: [{ pairId, label }]. */
    cheerPairs: (actor, memberId) =>
      rpc("read_discord_cheer_pairs", { ...actor, p_member_slug: memberId }),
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
    /** Saved teams (id, name, purpose, slots) for comparing run damage. */
    async teams() {
      const { data, error } = await client
        .from("gym_team_templates")
        .select("id,name,purpose,slots,notes")
        .eq("gym_id", config.gymId)
        .abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Saved teams unavailable.");
      return data;
    },
    /**
     * Read-only damage history for comparing a run: screenshot scores of the current challenge (by report id) and
     * up to `limit` earlier challenges of this gym, most recent first, each with its own reports, plan order, HP
     * (round stats), scores and opening lineup. See damageHistory() in run.mjs for how they are used.
     */
    async damageHistory(currentChallengeId, limit = 3) {
      const signal = () => AbortSignal.timeout(15000);
      const scoresOf = async (challengeId) => {
        const { data, error } = await client.from("gym_battle_run_evidence").select("report_id,score,base_score,created_at")
          .eq("challenge_id", challengeId).not("score", "is", null).order("created_at", { ascending: true }).abortSignal(signal());
        if (error) throw new Error("Run scores unavailable.");
        return Object.fromEntries(data.map((r) => [r.report_id, { score: Number(r.score), baseScore: r.base_score === null ? null : Number(r.base_score) }]));
      };
      const current = await client.from("gym_challenges").select("id,created_at").eq("id", currentChallengeId).maybeSingle().abortSignal(signal());
      if (current.error || !current.data) throw new Error("Challenge unavailable.");
      const past = await client.from("gym_challenges")
        .select("id,name,gym_challenge_round_stats(round_number,points,middle_hp,side_hp),gym_battle_plans(strategy)")
        .eq("gym_id", config.gymId).neq("id", currentChallengeId).lt("created_at", current.data.created_at)
        .order("created_at", { ascending: false }).limit(limit).abortSignal(signal());
      if (past.error) throw new Error("Earlier challenges unavailable.");
      const earlier = [];
      for (const c of past.data) {
        const [reports, cells, scores] = await Promise.all([
          client.from("gym_battle_reports").select("id,attempt_id,leader_slot,circuit,member_slug,purpose,tickets,team,status,cleared,hp,updated_at")
            .eq("challenge_id", c.id).in("status", ["completed", "in_progress"]).abortSignal(signal()),
          client.from("gym_battle_plan_cells").select("leader_slot,circuit,attempts").eq("challenge_id", c.id).abortSignal(signal()),
          scoresOf(c.id),
        ]);
        if (reports.error || cells.error) throw new Error("Earlier reports unavailable.");
        if (!reports.data.length) continue;
        const plan = Array.isArray(c.gym_battle_plans) ? c.gym_battle_plans[0] : c.gym_battle_plans;
        earlier.push({
          name: c.name,
          roundStats: (c.gym_challenge_round_stats ?? []).map((r) => ({ roundNumber: r.round_number, points: Number(r.points), middleHp: Number(r.middle_hp), sideHp: Number(r.side_hp) })),
          reports: reports.data.map((r) => ({ ...r, attemptId: r.attempt_id, leaderSlot: r.leader_slot, memberId: r.member_slug, updatedAt: r.updated_at })),
          cells: cells.data.map((x) => ({ leaderSlot: x.leader_slot, circuit: x.circuit, attemptIds: (x.attempts ?? []).map((a) => a.id) })),
          scores,
          opening: plan?.strategy?.opening ?? [],
        });
      }
      return { scores: await scoresOf(currentChallengeId), earlier };
    },
    /** Download, keep locally and read a results screenshot (see screenshot.mjs). */
    readScreenshot: createScreenshotReader(config),
    /** /gvg purpose images and text, kept on the bot host (see purpose.mjs). */
    purposes: createPurposeStore(config),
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
    /** Queue pings (gym_discord_scheduled_pings), replacing pending ones for these players on this challenge. */
    async schedulePings(rows, { guild_id, challenge_id, member_slugs }) {
      if (!member_slugs.length) return;
      const replaced = await client
        .from("gym_discord_scheduled_pings")
        .update({ status: "replaced", finished_at: new Date().toISOString() })
        .eq("guild_id", guild_id)
        .eq("challenge_id", challenge_id)
        .eq("status", "pending")
        .in("member_slug", member_slugs);
      if (replaced.error) throw new Error("Couldn't update scheduled pings. Apply the scheduled-pings migration first.");
      if (!rows.length) return;
      const { error } = await client.from("gym_discord_scheduled_pings").insert(rows);
      if (error) throw new Error("Couldn't schedule pings. Apply the scheduled-pings migration first.");
    },
    async duePings(nowIso) {
      const { data, error } = await client
        .from("gym_discord_scheduled_pings")
        .select("id,member_slug,channel_id,discord_user_id,due_at,content,attempt_ids")
        .eq("status", "pending")
        .lte("due_at", nowIso)
        .order("due_at")
        .limit(25);
      if (error) throw new Error("Scheduled pings unavailable.");
      return data;
    },
    /** Mark a ping as being sent; false if another run already took it. */
    async claimPing(id) {
      const { data, error } = await client
        .from("gym_discord_scheduled_pings")
        .update({ status: "sending" })
        .eq("id", id)
        .eq("status", "pending")
        .select("id");
      return !error && data.length === 1;
    },
    async finishPing(id, status) {
      await client
        .from("gym_discord_scheduled_pings")
        .update({ status, finished_at: new Date().toISOString() })
        .eq("id", id);
    },
    /** Attempt ids (of these) with a non-void report. */
    async reportedAttempts(attemptIds) {
      const { data, error } = await client
        .from("gym_battle_reports")
        .select("attempt_id")
        .in("attempt_id", attemptIds)
        .neq("status", "void");
      if (error) throw new Error(`Reports unavailable: ${error.message}`);
      return [...new Set(data.map((r) => r.attempt_id))];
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
