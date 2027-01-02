import { createClient } from "@supabase/supabase-js";
import { createScreenshotReader } from "./screenshot.mjs";
import { createSamuelStore } from "./samuel.mjs";
import { createPurposeStore } from "./purpose.mjs";
import { createDatamineStore, fetchSchedule } from "./datamine.mjs";
import { withEventStart } from "./domain.mjs";
import { withoutForm } from "./pairs.mjs";
import { normalizeGear } from "../../shared/member-builds.mjs";
import { normalizeGearSlots } from "../../shared/gear-sets.mjs";
import { isDamageChallengeRotation } from "../../shared/rotation-versions.mjs";

/** A gym_member_gear_sets row (or the bot functions' JSON) as shared/gear-sets.mjs sets. */
export function mapGearSetRow(row) {
  return {
    id: row.id, memberSlug: row.gym_roster_members?.member_slug ?? row.memberSlug ?? null, name: row.name,
    isDefault: Boolean(row.is_default ?? row.isDefault), slots: normalizeGearSlots(row.slots), notes: row.notes ?? "", updatedAt: row.updated_at ?? row.updatedAt,
  };
}

/** A gym_member_builds row as shared/member-builds.mjs builds. */
export function mapBuildRow(row) {
  const n = (v) => (v === null || v === undefined ? null : Number(v));
  return {
    id: row.id, memberSlug: row.gym_roster_members?.member_slug ?? null, pairId: row.pair_id, name: row.name,
    isDefault: row.is_default, moveLevel: n(row.move_level), isEx: row.is_ex, exRoleUnlocked: row.ex_role_unlocked,
    superawakening: n(row.superawakening), potential: row.potential, level: row.level, luckySkillId: n(row.lucky_skill_id),
    gridCellIds: (row.grid_cell_ids ?? []).map(Number), gridLink: row.grid_link ?? "", gear: normalizeGear(row.gear),
    notes: row.notes ?? "", copiedFromId: row.copied_from, updatedAt: row.updated_at,
  };
}

/** Memoize an async loader for `ms`; failures aren't kept. */
function cached(ms, load) {
  let value = null;
  let at = 0;
  return () => {
    if (!value || Date.now() - at > ms) {
      at = Date.now();
      value = load();
      value.catch(() => { value = null; });
    }
    return value;
  };
}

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
    /** Someone who isn't in the gym. Answers the name they got. */
    linkGuest: (actor, userId, name) => rpc("link_discord_battle_guest", { ...actor, p_user_id: userId, p_name: name }),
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
    /** The gym's own saved teams (id, name, purpose, slots) for comparing run damage; not what guests made. */
    async teams() {
      const { data, error } = await client
        .from("gym_team_templates")
        .select("id,name,purpose,slots,notes,types")
        .eq("gym_id", config.gymId).is("guest_name", null)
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
          client.from("gym_battle_reports").select("id,attempt_id,leader_slot,circuit,member_slug,purpose,tickets,team,status,cleared,hp,updated_at,uncertain")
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
    /** Sync pair catalog [{ id, label }] (SyncPairsTracker canonical ids), cached for an hour. */
    pairCatalog: cached(60 * 60_000, async () => {
      const { data, error } = await client.from("sync_pairs").select("id,display_label,primary_image_path,type").order("display_label").limit(5000).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Pair catalog unavailable.");
      return data.map((p) => ({ id: p.id, label: withoutForm(p.display_label), full: p.display_label, image: p.primary_image_path, type: p.type }));
    }),
    /** Roster players and linked guests with their current pairs [{ id (slug), name, active, guest, pairs: [{ pairId, syncLevel, isEx, rawValue }] }], cached 2 minutes. */
    rosters: cached(2 * 60_000, async () => {
      const { data, error } = await client.from("gym_roster_members")
        .select("member_slug,display_name,is_active,is_guest,member_current_roster(pair_id,sync_level,is_ex,raw_value:metadata->>raw_value)")
        .eq("gym_id", config.gymId).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Rosters unavailable.");
      return data.map((m) => ({
        id: m.member_slug, name: m.display_name, active: m.is_active, guest: m.is_guest,
        pairs: (m.member_current_roster ?? []).map((r) => ({ pairId: r.pair_id, syncLevel: r.sync_level, isEx: r.is_ex, rawValue: r.raw_value ?? "" })),
      }));
    }),
    /** Every saved build of this pair in the gym (members' and standard builds). */
    async buildsForPair(pairId) {
      const { data, error } = await client.from("gym_member_builds").select("*, gym_roster_members(member_slug)")
        .eq("gym_id", config.gymId).eq("pair_id", pairId).order("updated_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Builds unavailable: ${error.message}`);
      return data.map(mapBuildRow);
    },
    /** Saved builds of these pairs that a member can use: their own and the gym's (memberSlug null). */
    async buildsFor(memberSlug, pairIds) {
      if (!pairIds.length) return [];
      const { data, error } = await client.from("gym_member_builds").select("*, gym_roster_members(member_slug)")
        .eq("gym_id", config.gymId).in("pair_id", pairIds).order("updated_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Builds unavailable: ${error.message}`);
      return data.map(mapBuildRow).filter((b) => b.memberSlug === null || b.memberSlug === memberSlug);
    },
    /** Every saved version of the rotations for this Gym Battle (null: none is chosen) and of those for every one, as shared/rotation-versions.mjs reads them. */
    async rotations(challengeId) {
      const { data, error } = await client.from("gym_battle_simulations")
        .select("id,leader_slot,name,guest_name,pair_ids,tickets,created_at,recipe:reference->gvgplanner")
        .eq("gym_id", config.gymId).or(challengeId ? `challenge_id.eq.${challengeId},challenge_id.is.null` : "challenge_id.is.null")
        .order("created_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Saved rotations unavailable. Apply the bot's rotation migration first.");
      return data.map((r) => ({ id: r.id, leaderSlot: r.leader_slot, name: r.name, guestName: r.guest_name, pairIds: r.pair_ids, tickets: r.tickets, createdAt: r.created_at, recipe: r.recipe })).filter((r) => !isDamageChallengeRotation(r));
    },
    /** A saved rotation or attack chain by its id, whichever Gym Battle it is for: { kind: "rotation" | "chain", id, challengeId, … }; null when there is none. */
    async sharedById(id) {
      const signal = () => AbortSignal.timeout(15000);
      const [sim, chain] = await Promise.all([
        client.from("gym_battle_simulations").select("id,challenge_id,line:reference->gvgplanner->>line").eq("gym_id", config.gymId).eq("id", id).maybeSingle().abortSignal(signal()),
        client.from("gym_attack_chains").select("id,challenge_id,name,leader_slot,circuit,attempts,guest_name").eq("gym_id", config.gymId).eq("id", id).maybeSingle().abortSignal(signal()),
      ]);
      if (sim.error || chain.error) throw new Error("Saved rotations unavailable.");
      if (sim.data) return { kind: "rotation", id, challengeId: sim.data.challenge_id, line: sim.data.line ?? `saved:${id}` };
      const c = chain.data;
      return c && { kind: "chain", id, challengeId: c.challenge_id, name: c.name, guestName: c.guest_name, slot: c.leader_slot, circuit: c.circuit, attempts: c.attempts };
    },
    /** Every version of these rotations (by line) and of those in the same shared chain, as the site's SavedSimulation. */
    async rotationsByLine(lines) {
      const rows = new Map();
      const add = async (filter) => {
        const { data, error } = await filter(client.from("gym_battle_simulations").select("id,challenge_id,leader_slot,circuit,team_template_id,pair_ids,tickets,name,guest_id,guest_name,created_at,recipe:reference->gvgplanner").eq("gym_id", config.gymId))
          .abortSignal(AbortSignal.timeout(15000));
        if (error) throw new Error("Saved rotations unavailable.");
        for (const r of data) rows.set(r.id, { id: r.id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit, teamId: r.team_template_id, pairIds: r.pair_ids, tickets: r.tickets, name: r.name, guestId: r.guest_id, guestName: r.guest_name, createdAt: r.created_at, recipe: r.recipe });
      };
      const firsts = lines.flatMap((l) => l.match(/^saved:([0-9a-f-]{36})$/)?.[1] ?? []);
      await Promise.all([...lines.map((l) => add((q) => q.eq("reference->gvgplanner->>line", l))), ...(firsts.length ? [add((q) => q.in("id", firsts))] : [])]);
      const chains = new Set([...rows.values()].flatMap((r) => r.recipe?.shared?.chain ?? []));
      await Promise.all([...chains].map((c) => add((q) => q.eq("reference->gvgplanner->shared->>chain", c))));
      return [...rows.values()];
    },
    /** The gym's Gym Battles, newest first: { id, weaknesses, circuits } with the numbers of the circuits whose enemies are known. */
    async gymBattles() {
      const { data, error } = await client.from("gym_challenges").select("id,gym_challenge_leaders(weakness_type),gym_challenge_round_stats(round_number)").eq("gym_id", config.gymId).order("created_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Gym Battles unavailable: ${error.message}`);
      return data.map((c) => ({ id: c.id, weaknesses: c.gym_challenge_leaders.map((l) => l.weakness_type), circuits: c.gym_challenge_round_stats.map((r) => r.round_number) }));
    },
    /** What a Gym Battle's enemies are worked out from (shared/challenge-export.mjs), as the site's GymChallenge; null when the gym has no such battle. */
    async battleSetup(challengeId) {
      const { data, error } = await client.from("gym_challenges").select("id,name,notes,datamine,gym_challenge_leaders(slot_number,leader_name,boss_type,weakness_type),gym_challenge_modifiers(modifier_1,modifier_2,modifier_3),gym_challenge_round_stats(*)")
        .eq("gym_id", config.gymId).eq("id", challengeId).maybeSingle().abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Gym Battle unavailable: ${error.message}`);
      if (!data) return null;
      const m = [data.gym_challenge_modifiers].flat()[0];
      return { id: data.id, name: data.name, notes: data.notes ?? "", datamine: data.datamine, modifiers: { modifier1: m?.modifier_1 ?? "", modifier2: m?.modifier_2 ?? "", modifier3: m?.modifier_3 ?? "" },
        leaders: data.gym_challenge_leaders.map((l) => ({ slotNumber: l.slot_number, leaderName: l.leader_name, bossType: l.boss_type ?? "", weaknessType: l.weakness_type, importantPairs: [], rebuffPairs: [] })).sort((a, b) => a.slotNumber - b.slotNumber),
        roundStats: data.gym_challenge_round_stats.map((r) => ({ roundNumber: r.round_number, points: r.points, middleHp: r.middle_hp, middleOffenses: r.middle_offenses, middleDefenses: r.middle_defenses, middleSpeed: r.middle_speed, sideHp: r.side_hp, sideOffenses: r.side_offenses, sideDefenses: r.side_defenses, sideSpeed: r.side_speed })) };
    },
    /** The same rotations without their moves, for their names (battle-state.mjs). `attacks`: how many one has in a row. */
    async rotationTitles(challengeId) {
      const { data, error } = await client.from("gym_battle_simulations")
        .select("id,name,created_at,leader_slot,pair_ids,tickets,line:reference->gvgplanner->>line,shared:reference->gvgplanner->shared,second:reference->gvgplanner->next->0->tickets,third:reference->gvgplanner->next->1->tickets,fourth:reference->gvgplanner->next->2->tickets")
        .eq("gym_id", config.gymId).or(challengeId ? `challenge_id.eq.${challengeId},challenge_id.is.null` : "challenge_id.is.null")
        .order("created_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Saved rotations unavailable.");
      return data.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, leaderSlot: r.leader_slot, pairIds: r.pair_ids, tickets: r.tickets, recipe: { line: r.line, shared: r.shared }, attacks: 1 + [r.second, r.third, r.fourth].filter(Boolean).length })).filter((r) => !isDamageChallengeRotation(r));
    },
    /** The grids and lucky skills of saved rotations: id → a list per attack of { pairId, gridCellIds, luckySkillId }. */
    async rotationBuilds(ids) {
      if (!ids.length) return new Map();
      const { data, error } = await client.from("gym_battle_simulations").select("id,builds:reference->gvgplanner->builds,next:reference->gvgplanner->next")
        .eq("gym_id", config.gymId).in("id", ids).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Saved rotations unavailable.");
      return new Map(data.map((r) => [r.id, [r.builds, ...(r.next ?? []).map((a) => a.builds)].map((b) => b ?? [])]));
    },
    /** The folders the gym made for them. None before their migration: the folders per type don't need it. */
    async rotationFolders() {
      const { data, error } = await client.from("gym_rotation_folders").select("id,name,first_circuit,last_circuit,gym_rotation_folder_entries(rotation)")
        .eq("gym_id", config.gymId).abortSignal(AbortSignal.timeout(15000));
      if (error?.code === "PGRST205") return [];
      if (error) throw new Error("Rotation folders unavailable.");
      return data.map((f) => ({ id: f.id, name: f.name, firstCircuit: f.first_circuit, lastCircuit: f.last_circuit, rotations: f.gym_rotation_folder_entries.map((e) => e.rotation) }));
    },
    /** Rotations with several attacks for this Gym Battle (gym_attack_chains). None before their migrations: then the attacks are listed one by one. */
    async attackChains(challengeId) {
      if (!challengeId) return [];
      const { data, error } = await client.from("gym_attack_chains").select("id,name,leader_slot,circuit,attempts,guest_name,updated_at")
        .eq("gym_id", config.gymId).eq("challenge_id", challengeId).order("updated_at", { ascending: false }).abortSignal(AbortSignal.timeout(15000));
      if (error?.code === "PGRST205" || error?.code === "42501") return [];
      if (error) throw new Error("Saved rotations unavailable.");
      return data.map((c) => ({ id: c.id, name: c.name, guestName: c.guest_name, slot: c.leader_slot, circuit: c.circuit, attempts: c.attempts, updatedAt: c.updated_at }));
    },
    /** Ids of the saved rotations and attack chains that this person doesn't get to see: { rotations, chains }. None for players and officers. */
    async privateRotations(actor) {
      try {
        return await rpc("read_discord_private_rotations", actor);
      } catch (error) {
        // A database from before its migration keeps nothing private.
        if (error.code === "PGRST202") return { rotations: [], chains: [] };
        throw error;
      }
    },
    /** "Takes too long" about a version, or the move of its step (null: all of it). Answers the move's name. */
    reportRotationTime: (actor, { simulationId, step, seconds, note, actorName }) =>
      rpc("report_discord_rotation_time", { ...actor, p_simulation_id: simulationId, p_step: step, p_seconds: seconds, p_note: note, p_actor_name: actorName }),
    async build(id) {
      const { data, error } = await client.from("gym_member_builds").select("*, gym_roster_members(member_slug)")
        .eq("gym_id", config.gymId).eq("id", id).maybeSingle().abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Builds unavailable.");
      return data ? mapBuildRow(data) : null;
    },
    /** Create/update a build; the database checks the actor may change that player's builds. */
    saveBuild: (actor, build) => rpc("save_discord_member_build", { ...actor, p_build: build }),
    setDefaultBuild: (actor, id) => rpc("set_default_discord_member_build", { ...actor, p_build_id: id }),
    deleteBuild: (actor, id) => rpc("delete_discord_member_build", { ...actor, p_build_id: id }),
    /** The team library with what /gvg team shows and edits. */
    async teamLibrary() {
      const { data, error } = await client.from("gym_team_templates")
        // "*" so this also works on a database without the default_gear column (migration 20261223120000).
        .select("*")
        .eq("gym_id", config.gymId).order("name").abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error("Saved teams unavailable.");
      return data.map((t) => ({
        id: t.id, name: t.name, guestName: t.guest_name ?? null, types: t.types ?? (t.type === "Off-type" ? [] : [t.type]), purpose: t.purpose,
        challengeId: t.challenge_id, leaderSlot: t.leader_slot, notes: t.notes ?? "", defaultGear: t.default_gear ?? "moves", updatedAt: t.updated_at,
        slots: (t.slots ?? []).map((s) => ({ pairId: s.pairId, alternates: s.alternates ?? [] })),
      }));
    },
    /** A member's gear sets and team gear choices: { sets, choices }. */
    async gearFor(memberSlug) {
      const [sets, choices] = await Promise.all([
        client.from("gym_member_gear_sets").select("id,name,is_default,slots,notes,updated_at,gym_roster_members!inner(member_slug)")
          .eq("gym_id", config.gymId).eq("gym_roster_members.member_slug", memberSlug).order("name").abortSignal(AbortSignal.timeout(15000)),
        client.from("gym_member_team_gear").select("team_id,gear_set_id,gym_roster_members!inner(member_slug)")
          .eq("gym_id", config.gymId).eq("gym_roster_members.member_slug", memberSlug).abortSignal(AbortSignal.timeout(15000)),
      ]);
      if (sets.error || choices.error) throw new Error(`Gear sets unavailable: ${(sets.error ?? choices.error).message}`);
      return {
        sets: sets.data.map(mapGearSetRow),
        choices: choices.data.map((c) => ({ memberSlug, teamId: c.team_id, gearSetId: c.gear_set_id })),
      };
    },
    async gearSet(id) {
      const { data, error } = await client.from("gym_member_gear_sets").select("id,name,is_default,slots,notes,updated_at,gym_roster_members(member_slug)")
        .eq("gym_id", config.gymId).eq("id", id).maybeSingle().abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Gear sets unavailable: ${error.message}`);
      return data ? mapGearSetRow(data) : null;
    },
    /** Gear set writes; the database checks the actor may change that player's gear (as for builds). */
    saveGearSet: async (actor, set) => mapGearSetRow(await rpc("save_discord_gear_set", { ...actor, p_set: set })),
    setDefaultGearSet: async (actor, id, isDefault) => mapGearSetRow(await rpc("set_default_discord_gear_set", { ...actor, p_set_id: id, p_default: isDefault })),
    deleteGearSet: (actor, id) => rpc("delete_discord_gear_set", { ...actor, p_set_id: id }),
    /** choice: "set" (with gearSetId), "manual" or "default". */
    setTeamGear: (actor, memberSlug, teamId, choice, gearSetId = null) =>
      rpc("set_discord_team_gear", { ...actor, p_member_slug: memberSlug, p_team_id: teamId, p_choice: choice, p_gear_set_id: gearSetId }),
    /** Officers only (checked in the database); expectedUpdatedAt guards against overwriting a newer save. */
    saveTeam: (actor, id, expectedUpdatedAt, changes) =>
      rpc("save_discord_team_template", { ...actor, p_team_id: id, p_expected_updated_at: expectedUpdatedAt, p_changes: changes }),
    /** Download, keep locally and read a results screenshot (see screenshot.mjs). */
    readScreenshot: createScreenshotReader(config),
    /** /gvg purpose images and text, kept on the bot host (see purpose.mjs). */
    purposes: createPurposeStore(config),
    /** /samuel lines and images, kept on the bot host (see samuel.mjs). */
    samuel: createSamuelStore(),
    /** /datamine: the expected date and reminder list, kept on the bot host (see datamine.mjs). */
    datamine: createDatamineStore(),
    /** The newest datamined version and its event dates, from GitHub (up to 7 requests per refresh). */
    datamineSchedule: cached(15 * 60_000, () => fetchSchedule()),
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
