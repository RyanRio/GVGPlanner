import { buildGymChallengePayload, type GymChallengeInput } from "./challenge-form";
import { guestSnapshot } from "./guest";
import type { RosterRow } from "./roster-edit";
import { supabase } from "./supabase";
import type {
  CatalogPair,
  DamageCategory,
  GymChallenge,
  ImportedMember,
  ImportedPair,
  ManualLeaderAssignments,
  PairCatalog,
  PremiumCategory
} from "../types";

function emptyPremiumCounts(): Record<PremiumCategory | "all", number> {
  return {
    all: 0,
    general: 0,
    master_fair: 0,
    arc_fair: 0,
    poke_fair: 0,
    seasonal: 0,
    variety: 0,
    special_costume: 0
  };
}

function buildPremiumCounts(pairs: ImportedPair[]) {
  return pairs.reduce<Record<PremiumCategory | "all", number>>((counts, pair) => {
    counts.all += pair.premiumCategory === "general" ? 0 : 1;
    counts[pair.premiumCategory] += 1;
    return counts;
  }, emptyPremiumCounts());
}

function isImportedPair(value: unknown): value is ImportedPair {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.pairId === "string" &&
    typeof candidate.label === "string" &&
    typeof candidate.syncLevel === "number" &&
    typeof candidate.isEx === "boolean" &&
    typeof candidate.rawValue === "string" &&
    typeof candidate.roleCategory === "string" &&
    typeof candidate.roleLabel === "string" &&
    typeof candidate.exRoleCategory === "string" &&
    typeof candidate.exRoleLabel === "string" &&
    typeof candidate.type === "string" &&
    typeof candidate.premiumCategory === "string"
  );
}

export function normalizeMemberSlug(displayName: string) {
  return displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/**
 * Some pairs share a display label (e.g. Victor (Academy) & Urshifu Other Form exists as a Dark
 * and a Water pair), so pickers can't tell them apart. Append the type to every shared label, and
 * the pair id if the type doesn't separate them either.
 */
export function disambiguateLabels(byId: Map<string, Pick<CatalogPair, "label" | "type" | "pairId">>) {
  const groups = new Map<string, Pick<CatalogPair, "label" | "type" | "pairId">[]>();
  for (const pair of byId.values()) groups.set(pair.label, [...(groups.get(pair.label) ?? []), pair]);
  for (const [label, pairs] of groups) {
    if (pairs.length < 2) continue;
    const typeCounts = new Map<string, number>();
    for (const p of pairs) typeCounts.set(p.type, (typeCounts.get(p.type) ?? 0) + 1);
    for (const p of pairs) p.label = typeCounts.get(p.type) === 1 && p.type ? `${label} (${p.type})` : `${label} (${p.type ? `${p.type}, ` : ""}${p.pairId})`;
  }
}

export async function fetchCatalog() {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase
    .from("sync_pairs")
    .select(
      "id, display_label, trainer_name, trainer_alt, pokemon_name, pokemon_form, role_category, role_label, ex_role_category, ex_role_label, type, region, acquisition, premium_category, image_paths, tags, star_rarity, release_date, superawakening:metadata->sync_pair_superawakening"
    )
    .order("display_label");

  if (error) throw error;

  const byId = new Map<string, CatalogPair>();

  data.forEach((pair) => {
    byId.set(pair.id, {
      pairId: pair.id,
      label: pair.display_label,
      trainerName: pair.trainer_name,
      trainerAlt: pair.trainer_alt ?? "",
      pokemonName: pair.pokemon_name,
      pokemonForm: pair.pokemon_form ?? "",
      roleCategory: pair.role_category,
      roleLabel: pair.role_label,
      exRoleCategory: pair.ex_role_category ?? "",
      exRoleLabel: pair.ex_role_label ?? "",
      type: pair.type,
      region: pair.region,
      acquisition: pair.acquisition,
      premiumCategory: pair.premium_category,
      imagePaths: Array.isArray(pair.image_paths)
        ? pair.image_paths.filter((value): value is string => typeof value === "string")
        : [],
      tags: Array.isArray(pair.tags) ? pair.tags.filter((value): value is string => typeof value === "string") : [],
      starRarity: pair.star_rarity ?? undefined,
      releaseDate: pair.release_date ?? undefined,
      superawakening: typeof pair.superawakening === "boolean" ? pair.superawakening : undefined
    });
  });

  disambiguateLabels(byId);

  const catalog: PairCatalog = {
    byId,
    totalPairs: byId.size
  };

  return catalog;
}

type MemberRow = {
  id: string;
  member_slug: string;
  display_name: string;
  is_guest?: boolean;
  member_current_roster: Array<{
    pair_id: string;
    sync_level: number;
    is_ex: boolean;
    raw_value: string | null;
  }> | null;
};

/** Rosters carry pair ids only; pair details come from the catalog, which is downloaded once. */
export async function fetchImportedMembers(catalogRequest: PairCatalog | Promise<PairCatalog> = fetchCatalog()) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const guest = guestSnapshot();
  const [membersResult, importsResult] = guest ? [
    { data: guest.members as never[], error: null },
    { data: [] as never[], error: null }
  ] : await Promise.all([
    supabase
      .from("gym_roster_members")
      .select(
        `
          id,
          member_slug,
          display_name,
          is_guest,
          member_current_roster (
            pair_id,
            sync_level,
            is_ex,
            raw_value:metadata->>raw_value
          )
        `
      )
      .eq("is_active", true)
      .order("display_name"),
    supabase
      .from("roster_imports")
      .select("member_id, unmatched_keys, created_at")
      .order("created_at", { ascending: false })
  ]);

  const catalog = await catalogRequest;
  if (membersResult.error) throw membersResult.error;
  if (importsResult.error) throw importsResult.error;

  const latestImports = new Map<string, string[]>();
  importsResult.data.forEach((item) => {
    if (!latestImports.has(item.member_id)) {
      latestImports.set(
        item.member_id,
        Array.isArray(item.unmatched_keys)
          ? item.unmatched_keys.filter((value): value is string => typeof value === "string")
          : []
      );
    }
  });

  return (membersResult.data as MemberRow[]).map((member) => {
    const pairs = (member.member_current_roster ?? [])
      .map((entry) => {
        const pair = catalog.byId.get(entry.pair_id);
        if (!pair) return null;

        const importedPair: ImportedPair = {
          pairId: pair.pairId,
          label: pair.label,
          syncLevel: entry.sync_level,
          isEx: entry.is_ex,
          rawValue: entry.raw_value ?? "",
          roleCategory: pair.roleCategory,
          roleLabel: pair.roleLabel,
          exRoleCategory: pair.exRoleCategory,
          exRoleLabel: pair.exRoleLabel,
          type: pair.type,
          premiumCategory: pair.premiumCategory
        };

        return isImportedPair(importedPair) ? importedPair : null;
      })
      .filter((value): value is ImportedPair => Boolean(value))
      .sort((a, b) => a.label.localeCompare(b.label));

    const importedMember: ImportedMember = {
      id: member.member_slug,
      displayName: member.is_guest ? `${member.display_name} (guest)` : member.display_name,
      ...(member.is_guest ? { guestName: member.display_name } : {}),
      pairs,
      unmatchedKeys: latestImports.get(member.id) ?? [],
      premiumCounts: buildPremiumCounts(pairs)
    };

    return importedMember;
  });
}

/** Replaces a member's whole roster (adding the member if new) and records the import. */
export async function importMemberRoster(
  member: Pick<ImportedMember, "id" | "displayName" | "guestName">,
  rows: RosterRow[],
  rawPayload: Record<string, string>,
  unmatchedKeys: string[]
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.rpc("import_member_roster", {
    p_member_slug: member.id,
    p_display_name: member.guestName ?? member.displayName,
    p_raw_payload: rawPayload,
    p_imported_pairs: rows,
    p_unmatched_keys: unmatchedKeys
  });

  if (error) throw error;
}

/** Adds, changes and removes the given pairs together; the rest of the roster is left alone. */
export async function saveRosterPairs(memberId: string, rows: RosterRow[]) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("save_member_roster_pairs", { p_member_id: memberId, p_changes: rows });
  if (error) throw error;
}

/** The file of a member's latest import, as it was uploaded. */
export async function fetchLastImport(memberId: string): Promise<Record<string, unknown>> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.from("roster_imports").select("raw_payload").eq("member_id", memberId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return (data?.raw_payload ?? {}) as Record<string, unknown>;
}

export interface RosterAccess {
  /** Roster member slug -> row id, for writes. */
  memberIds: Map<string, string>;
  /** The roster member the signed-in account is linked to; null for shared logins and admins without a link. */
  mySlug: string | null;
}

export async function fetchRosterAccess(): Promise<RosterAccess> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (guestSnapshot()) return { memberIds: new Map(), mySlug: null };
  const [members, me] = await Promise.all([
    supabase.from("gym_roster_members").select("id, member_slug"),
    supabase.rpc("current_roster_member_id")
  ]);
  if (members.error) throw members.error;
  if (me.error) throw me.error;
  const memberIds = new Map((members.data as { id: string; member_slug: string }[]).map((m) => [m.member_slug, m.id]));
  return { memberIds, mySlug: [...memberIds].find(([, id]) => id === me.data)?.[0] ?? null };
}

export async function deleteRosterMember(memberSlug: string) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.rpc("delete_roster_member", {
    p_member_slug: memberSlug
  });

  if (error) throw error;
}

function mapChallenge(record: {
  datamine: unknown;
  id: string;
  name: string;
  notes: string | null;
  is_current: boolean;
  guests_see_plan: boolean;
  created_at: string;
  updated_at: string;
  gym_challenge_leaders: Array<{
    catalog_selection: import("./type-pair-catalog").CatalogSelection | null;
    id: string;
    slot_number: number;
    leader_name: string;
    boss_type: string | null;
    weakness_type: string;
    battle_1_effect: string | null;
    battle_2_effect: string | null;
    battle_3_effect: string | null;
    gym_challenge_leader_pairs:
      | Array<{
          damage_category: DamageCategory;
          sync_pairs:
            | {
                id: string;
                display_label: string;
                trainer_name: string;
                trainer_alt: string | null;
                pokemon_name: string;
                pokemon_form: string | null;
                role_category: string;
                role_label: string;
                ex_role_category: string | null;
                ex_role_label: string | null;
                type: string;
                region: string;
                acquisition: string;
                premium_category: PremiumCategory;
              }
            | Array<{
                id: string;
                display_label: string;
                trainer_name: string;
                trainer_alt: string | null;
                pokemon_name: string;
                pokemon_form: string | null;
                role_category: string;
                role_label: string;
                ex_role_category: string | null;
                ex_role_label: string | null;
                type: string;
                region: string;
                acquisition: string;
                premium_category: PremiumCategory;
              }>;
        }>
      | null;
    gym_challenge_leader_setup_pairs:
      | Array<{
          sync_pairs:
            | {
                id: string;
                display_label: string;
                trainer_name: string;
                trainer_alt: string | null;
                pokemon_name: string;
                pokemon_form: string | null;
                role_category: string;
                role_label: string;
                ex_role_category: string | null;
                ex_role_label: string | null;
                type: string;
                region: string;
                acquisition: string;
                premium_category: PremiumCategory;
              }
            | Array<{
                id: string;
                display_label: string;
                trainer_name: string;
                trainer_alt: string | null;
                pokemon_name: string;
                pokemon_form: string | null;
                role_category: string;
                role_label: string;
                ex_role_category: string | null;
                ex_role_label: string | null;
                type: string;
                region: string;
                acquisition: string;
                premium_category: PremiumCategory;
              }>;
        }>
      | null;
  }> | null;
  gym_challenge_modifiers:
    | {
        modifier_1: string;
        modifier_2: string;
        modifier_3: string;
      }
    | Array<{
        modifier_1: string;
        modifier_2: string;
        modifier_3: string;
      }>
    | null;
  gym_challenge_setup_pairs:
    | Array<{
        setup_category: string;
        sync_pairs:
          | {
              id: string;
              display_label: string;
              trainer_name: string;
              trainer_alt: string | null;
              pokemon_name: string;
              pokemon_form: string | null;
              role_category: string;
              role_label: string;
              ex_role_category: string | null;
              ex_role_label: string | null;
              type: string;
              region: string;
              acquisition: string;
              premium_category: PremiumCategory;
            }
          | Array<{
              id: string;
              display_label: string;
              trainer_name: string;
              trainer_alt: string | null;
              pokemon_name: string;
              pokemon_form: string | null;
              role_category: string;
              role_label: string;
              ex_role_category: string | null;
              ex_role_label: string | null;
              type: string;
              region: string;
              acquisition: string;
              premium_category: PremiumCategory;
            }>;
      }>
    | null;
  gym_challenge_setup_duty_members:
    | Array<{
        member_slug: string;
      }>
    | null;
  gym_challenge_round_stats:
    | Array<{
        round_number: number;
        points: number;
        cumulative_points: number;
        middle_hp: number;
        middle_offenses: number;
        middle_defenses: number;
        middle_speed: number;
        side_hp: number;
        side_offenses: number;
        side_defenses: number;
        side_speed: number;
      }>
    | null;
  gym_challenge_manual_assignments:
    | Array<{
        leader_slot_number: number;
        primary_member_slug: string | null;
        secondary_member_slug: string | null;
      }>
    | null;
}): GymChallenge {
  const modifiers = Array.isArray(record.gym_challenge_modifiers)
    ? record.gym_challenge_modifiers[0]
    : record.gym_challenge_modifiers;
  const setupEntries = record.gym_challenge_setup_pairs ?? [];
  const manualAssignments = (record.gym_challenge_manual_assignments ?? []).reduce<ManualLeaderAssignments>(
    (assignments, entry) => {
      assignments[entry.leader_slot_number] = {
        primaryMemberId: entry.primary_member_slug ?? "",
        secondaryMemberId: entry.secondary_member_slug ?? ""
      };
      return assignments;
    },
    {}
  );

  function mapCatalogPair(
    pair:
      | {
          id: string;
          display_label: string;
          trainer_name: string;
          trainer_alt: string | null;
          pokemon_name: string;
          pokemon_form: string | null;
          role_category: string;
          role_label: string;
          ex_role_category: string | null;
          ex_role_label: string | null;
          type: string;
          region: string;
          acquisition: string;
          premium_category: PremiumCategory;
        }
      | null
      | undefined
  ) {
    if (!pair) return null;

    return {
      pairId: pair.id,
      label: pair.display_label,
      trainerName: pair.trainer_name,
      trainerAlt: pair.trainer_alt ?? "",
      pokemonName: pair.pokemon_name,
      pokemonForm: pair.pokemon_form ?? "",
      roleCategory: pair.role_category,
      roleLabel: pair.role_label,
      exRoleCategory: pair.ex_role_category ?? "",
      exRoleLabel: pair.ex_role_label ?? "",
      type: pair.type,
      region: pair.region,
      acquisition: pair.acquisition,
      premiumCategory: pair.premium_category
    };
  }

  const physicalBreakPairs = setupEntries
    .filter((entry) => entry.setup_category === "physical_breaks")
    .map((entry) => mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs))
    .filter((pair): pair is CatalogPair => Boolean(pair))
    .sort((a, b) => a.label.localeCompare(b.label));
  const specialBreakPairs = setupEntries
    .filter((entry) => entry.setup_category === "special_breaks")
    .map((entry) => mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs))
    .filter((pair): pair is CatalogPair => Boolean(pair))
    .sort((a, b) => a.label.localeCompare(b.label));
  const debuffChipPairs = setupEntries
    .filter((entry) => entry.setup_category === "debuffs_chip")
    .map((entry) => mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs))
    .filter((pair): pair is CatalogPair => Boolean(pair))
    .sort((a, b) => a.label.localeCompare(b.label));
  const offTypePairs = setupEntries
    .filter((entry) => entry.setup_category === "off_type")
    .map((entry) => mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs))
    .filter((pair): pair is CatalogPair => Boolean(pair))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    datamine: record.datamine,
    id: record.id,
    name: record.name,
    notes: record.notes ?? "",
    isCurrent: record.is_current,
    guestsSeePlan: record.guests_see_plan,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    leaders: (record.gym_challenge_leaders ?? [])
      .map((leader) => ({
        id: leader.id,
        catalogSelection: leader.catalog_selection,
        slotNumber: leader.slot_number,
        leaderName: leader.leader_name,
        bossType: leader.boss_type ?? "",
        weaknessType: leader.weakness_type,
        battle1Effect: leader.battle_1_effect ?? "",
        battle2Effect: leader.battle_2_effect ?? "",
        battle3Effect: leader.battle_3_effect ?? "",
        importantPairs: (leader.gym_challenge_leader_pairs ?? [])
          .flatMap((entry) => {
            const pair = mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs);
            return pair ? [{ ...pair, damageCategory: entry.damage_category }] : [];
          })
          .sort((a, b) => a.label.localeCompare(b.label)),
        rebuffPairs: (leader.gym_challenge_leader_setup_pairs ?? [])
          .map((entry) =>
            mapCatalogPair(Array.isArray(entry.sync_pairs) ? entry.sync_pairs[0] : entry.sync_pairs)
          )
          .filter((pair): pair is CatalogPair => Boolean(pair))
          .sort((a, b) => a.label.localeCompare(b.label))
      }))
      .sort((a, b) => a.slotNumber - b.slotNumber),
    modifiers: {
      modifier1: modifiers?.modifier_1 ?? "",
      modifier2: modifiers?.modifier_2 ?? "",
      modifier3: modifiers?.modifier_3 ?? ""
    },
    roundStats: (record.gym_challenge_round_stats ?? [])
      .map((round) => ({
        roundNumber: round.round_number,
        points: round.points,
        cumulativePoints: round.cumulative_points,
        middleHp: round.middle_hp,
        middleOffenses: round.middle_offenses,
        middleDefenses: round.middle_defenses,
        middleSpeed: round.middle_speed,
        sideHp: round.side_hp,
        sideOffenses: round.side_offenses,
        sideDefenses: round.side_defenses,
        sideSpeed: round.side_speed
      }))
      .sort((a, b) => a.roundNumber - b.roundNumber),
    setupPairs: {
      physicalBreakPairs,
      specialBreakPairs,
      debuffChipPairs,
      offTypePairs
    },
    setupDutyMemberIds: (record.gym_challenge_setup_duty_members ?? [])
      .map((entry) => entry.member_slug)
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .sort((a, b) => a.localeCompare(b)),
    manualAssignments
  };
}

const challengeSelect = `
  datamine,
  id,
  name,
  notes,
  is_current,
  guests_see_plan,
  created_at,
  updated_at,
    gym_challenge_leaders (
    catalog_selection,
      id,
      slot_number,
      leader_name,
      boss_type,
      weakness_type,
      battle_1_effect,
      battle_2_effect,
      battle_3_effect,
    gym_challenge_leader_pairs (
      damage_category,
      sync_pairs (
        id,
        display_label,
        trainer_name,
        trainer_alt,
        pokemon_name,
        pokemon_form,
        role_category,
        role_label,
        ex_role_category,
        ex_role_label,
        type,
        region,
        acquisition,
        premium_category
      )
    ),
    gym_challenge_leader_setup_pairs (
      sync_pairs (
        id,
        display_label,
        trainer_name,
        trainer_alt,
        pokemon_name,
        pokemon_form,
        role_category,
        role_label,
        ex_role_category,
        ex_role_label,
        type,
        region,
        acquisition,
        premium_category
      )
    )
  ),
  gym_challenge_modifiers (
    modifier_1,
    modifier_2,
    modifier_3
  ),
  gym_challenge_setup_pairs (
    setup_category,
    sync_pairs (
      id,
      display_label,
      trainer_name,
      trainer_alt,
      pokemon_name,
      pokemon_form,
      role_category,
      role_label,
      ex_role_category,
      ex_role_label,
      type,
      region,
      acquisition,
      premium_category
    )
  ),
  gym_challenge_setup_duty_members (
    member_slug
  ),
  gym_challenge_round_stats (
    round_number,
    points,
    cumulative_points,
    middle_hp,
    middle_offenses,
    middle_defenses,
    middle_speed,
    side_hp,
    side_offenses,
    side_defenses,
    side_speed
  ),
  gym_challenge_manual_assignments (
    leader_slot_number,
    primary_member_slug,
    secondary_member_slug
  )
`;

export async function fetchCurrentChallenge() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const guest = guestSnapshot();
  if (guest) return guest.challenge ? mapChallenge(guest.challenge as Parameters<typeof mapChallenge>[0]) : null;

  const { data, error } = await supabase
    .from("gym_challenges")
    .select(challengeSelect)
    .eq("is_current", true)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return mapChallenge(data);
}

export async function fetchChallengeList() {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase
    .from("gym_challenges")
    .select(challengeSelect)
    .order("is_current", { ascending: false })
    .order("updated_at", { ascending: false });

  if (error) throw error;

  return data.map(mapChallenge);
}

export async function saveGymChallenge(challenge: GymChallengeInput) {
  const payload = buildGymChallengePayload(challenge);
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("save_gym_challenge", payload);
  if (error) throw new Error(error.code === "PGRST202"
    ? "The database could not resolve the challenge save function. Your inputs are kept. Reload the app and check for pending database migrations if this persists."
    : error.message);
  return data as string;
}

export async function setCurrentChallenge(challengeId: string) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.rpc("set_current_gym_challenge", {
    p_challenge_id: challengeId
  });

  if (error) throw error;
}

/** Admins only: releases a Gym Battle's plan, reports, discussion and rotations to guests, or makes them private again. */
export async function setGuestsSeePlan(challengeId: string, visible: boolean) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("set_guests_see_plan", { p_challenge_id: challengeId, p_visible: visible });
  if (error) throw error;
}

export async function saveChallengeSetupDutyMembers(challengeId: string, memberSlugs: string[]) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.rpc("set_challenge_setup_duty_members", {
    p_challenge_id: challengeId,
    p_member_slugs: memberSlugs
  });

  if (error) throw error;
}

export async function saveChallengeManualAssignment(
  challengeId: string,
  slotNumber: number,
  assignment: { primaryMemberId: string; secondaryMemberId: string }
) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.rpc("set_challenge_manual_assignment", {
    p_challenge_id: challengeId,
    p_leader_slot_number: slotNumber,
    p_primary_member_slug: assignment.primaryMemberId || null,
    p_secondary_member_slug: assignment.secondaryMemberId || null
  });

  if (error) throw error;
}
