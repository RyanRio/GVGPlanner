// Cheer teams per member. Pure functions (no Supabase) so they can be unit tested.
//
// Cheer runs leave buffs/debuffs for the next attacker and aren't tied to a leader's weakness
// type, so each member keeps their own list of cheer teams they can field. A team can be copied
// to other members who own its pairs (primary pair or an alternate in every slot).
import type { ImportedMember, ImportedPair } from "../types";
import { entryRebuffs, entrySupports, type TypePairEntry } from "./type-pair-catalog";
import { fieldTeam, type Fielding, type TeamSlot, type TeamTemplate } from "./team-planning";

export interface CheerTeam {
  id: string;
  memberId: string; // member slug, same id as ImportedMember.id
  name: string;
  slots: TeamSlot[];
  notes: string;
  updatedAt?: string;
}

/** Order-insensitive identity of a team's pairs, used to spot the same team on two members. */
export function cheerTeamKey(team: Pick<CheerTeam, "slots">) {
  return team.slots
    .map((s) => [s.pairId, ...[...s.alternates].sort()].join("/"))
    .sort()
    .join("+");
}

export type CopyTarget = {
  member: ImportedMember;
  fielding: Fielding;
  /** Already has a cheer team with the same pairs. */
  alreadyHas: boolean;
};

/**
 * Who a cheer team could be copied to: every other member, those who own the whole team first.
 * `canCopy` targets own every slot and don't already have it.
 */
export function copyTargets(team: CheerTeam, members: ImportedMember[], existing: CheerTeam[]) {
  const key = cheerTeamKey(team);
  const targets: CopyTarget[] = members
    .filter((m) => m.id !== team.memberId)
    .map((member) => ({
      member,
      fielding: fieldTeam(team, member),
      alreadyHas: existing.some((t) => t.memberId === member.id && cheerTeamKey(t) === key),
    }));
  const rank = (t: CopyTarget) => (t.alreadyHas ? 1 : t.fielding.status === "full" ? 0 : 2);
  targets.sort((a, b) => rank(a) - rank(b) || a.fielding.missing - b.fielding.missing || a.member.displayName.localeCompare(b.member.displayName));
  return {
    targets,
    canCopy: targets.filter((t) => !t.alreadyHas && t.fielding.status === "full"),
  };
}

/** New rows for copying `team` to the given members (fresh ids, same pairs, name and notes). */
export function copiesFor(team: CheerTeam, memberIds: string[], existing: CheerTeam[], newId: () => string = () => crypto.randomUUID()): CheerTeam[] {
  const key = cheerTeamKey(team);
  return [...new Set(memberIds)]
    .filter((id) => id !== team.memberId && !existing.some((t) => t.memberId === id && cheerTeamKey(t) === key))
    .map((memberId) => ({
      id: newId(),
      memberId,
      name: team.name,
      slots: team.slots.map((s) => ({ pairId: s.pairId, alternates: [...s.alternates] })),
      notes: team.notes,
    }));
}

/** Distinct cheer teams across the gym (same pairs = same team) with who has each saved. */
export function cheerTeamOverview(teams: CheerTeam[]) {
  const groups = new Map<string, { key: string; team: CheerTeam; memberIds: string[] }>();
  for (const t of teams) {
    const key = cheerTeamKey(t);
    const g = groups.get(key);
    if (g) g.memberIds.push(t.memberId);
    else groups.set(key, { key, team: t, memberIds: [t.memberId] });
  }
  return [...groups.values()].sort((a, b) => b.memberIds.length - a.memberIds.length || a.team.name.localeCompare(b.team.name));
}

/** A member's cheer teams in the shape the attempt editor's team picker uses. */
export function cheerTeamsAsTemplates(teams: CheerTeam[], memberId: string): TeamTemplate[] {
  return teams
    .filter((t) => t.memberId === memberId)
    .map((t) => ({
      id: `cheer:${t.id}`,
      name: `Cheer: ${t.name}`,
      type: "Cheer",
      challengeId: null,
      leaderSlot: null,
      purpose: "cheer" as const,
      slots: t.slots,
      estimates: {},
      notes: t.notes,
    }));
}

export type CheerPairGroup = { label: string; pairIds: string[] };

const isSupportRole = (p: Pick<ImportedPair, "roleLabel" | "exRoleLabel">) => /support/i.test(p.roleLabel) || /support/i.test(p.exRoleLabel ?? "");

/**
 * Pairs a member can use in a cheer team: anything that supports/debuffs, applies rebuff or
 * breaks. Pair Catalog sections first (Cheer, breaks, Support & debuff, rebuff and support
 * entries in type sections), then owned pairs whose role or EX role is Support. Only pairs the
 * member owns. `showAll` adds the rest of their roster as a last group.
 */
export function cheerPairGroups(member: ImportedMember, typeCatalog: TypePairEntry[], showAll = false): CheerPairGroup[] {
  const owned = new Map(member.pairs.map((p) => [p.pairId, p]));
  const seen = new Set<string>();
  const take = (ids: string[]) => ids.filter((id) => owned.has(id) && !seen.has(id) && (seen.add(id), true));
  const section = (...names: string[]) => typeCatalog.filter((e) => names.includes(e.usefulType)).map((e) => e.pairId);
  const generalist = new Set(["Cheer", "Physical break", "Special break", "Support & debuff", "Off-type"]);
  const groups: CheerPairGroup[] = [
    { label: "Cheer (Pair Catalog)", pairIds: take(section("Cheer")) },
    { label: "Breaks", pairIds: take(section("Physical break", "Special break")) },
    { label: "Support & debuff", pairIds: take(section("Support & debuff")) },
    { label: "Rebuff", pairIds: take(typeCatalog.filter(entryRebuffs).map((e) => e.pairId)) },
    { label: "Type support (Pair Catalog)", pairIds: take(typeCatalog.filter((e) => entrySupports(e) && !generalist.has(e.usefulType)).map((e) => e.pairId)) },
    { label: "Other Support-role pairs", pairIds: take(member.pairs.filter(isSupportRole).map((p) => p.pairId)) },
  ];
  if (showAll) groups.push({ label: "Rest of roster", pairIds: take(member.pairs.map((p) => p.pairId)) });
  return groups.filter((g) => g.pairIds.length);
}
