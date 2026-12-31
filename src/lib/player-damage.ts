// Every player's prepared damage with a saved team (runTeamScore in battle-engine.ts), with the builds and gear each would use by default.
// Used by the Damage check's player list and the Team by player grid.
import { useEffect, useState } from "react";
import { gearTypeId, teamGearChoice } from "../../shared/gear-sets.mjs";
import type { TeamScore } from "../../shared/team-forecast.mjs";
import type { ImportedMember, PairCatalog } from "../types";
import { defaultBuildFor, hasGear, resolveBuild } from "./battle-builds";
import type { DamageCheckSlot, IdealCheckInput, TeamGearInput } from "./battle-engine";
import type { BuildAccess } from "./member-builds-data";
import { shortLabel } from "./pair-label";
import { fieldTeam, type TeamTemplate } from "./team-planning";

export interface PlayerInput { slots: DamageCheckSlot[]; gear: TeamGearInput }

/** What a player brings to a team; null when they lack a pair. */
export function playerInput(team: TeamTemplate, member: ImportedMember, access: BuildAccess, catalog: PairCatalog, leaderType: string | null): PlayerInput | null {
  const fit = fieldTeam(team, member);
  if (fit.status !== "full" || fit.slots.length !== 3) return null;
  const slots = fit.slots.map(({ pairId }) => ({
    pairId: pairId!, label: catalog.byId.get(pairId!)?.label ?? pairId!, owner: member.displayName,
    roster: member.pairs.find((p) => p.pairId === pairId) ?? null, build: defaultBuildFor(access.builds, member.id, pairId!),
  }));
  const attackTypeId = gearTypeId(leaderType);
  return { slots, gear: { attackTypeId, choice: teamGearChoice({ team, sets: access.gearSets ?? [], choices: access.teamGear ?? [], memberSlug: member.id,
    manualNumbers: slots.some((s) => s.build && hasGear(s.build.gear)), leaderTypeId: attackTypeId, pairTypeId: (id) => gearTypeId(catalog.byId.get(id)?.type) }) } };
}

/** Levels as the build and roster give them: "3", "10". "?" when the build needs a level it doesn't have. */
export const slotLevels = (slots: readonly DamageCheckSlot[]): string[] => slots.map((s) => {
  try { const { settings } = resolveBuild(s.label, s.roster, s.build); return String(settings.moveLevel + settings.superawakening); } catch { return "?"; }
});

/** The same with the EX and EX role they have: "3EX", "10EXR". */
export const slotBuilds = (slots: readonly DamageCheckSlot[]): string[] => slots.map((s, i) => {
  try { const { settings } = resolveBuild(s.label, s.roster, s.build); return `${settings.moveLevel + settings.superawakening}${settings.isEx ? "EX" : ""}${settings.exRoleUnlocked ? "R" : ""}`; } catch { return slotLevels(slots)[i]!; }
});

/** What sets a player apart from another with the same team, in words: levels first, then pairs, builds and gear. */
export function differences(own: PlayerInput, other: PlayerInput, catalog: PairCatalog): string[] {
  const short = (id: string) => shortLabel(catalog.byId.get(id), id);
  const levels = slotLevels(own.slots), theirs = slotLevels(other.slots);
  const gearOf = ({ gear }: PlayerInput) => (gear.choice.kind === "set" ? gear.choice.set.name : gear.choice.kind);
  return [
    ...own.slots.flatMap((s, i) => (s.pairId !== other.slots[i]!.pairId ? [`${short(s.pairId)} instead of ${short(other.slots[i]!.pairId)}`]
      : levels[i] !== theirs[i] ? [`${levels[i]}/5 instead of ${theirs[i]}/5 on ${short(s.pairId)}`] : [])),
    ...own.slots.flatMap((s, i) => (s.pairId !== other.slots[i]!.pairId || s.build?.id === other.slots[i]!.build?.id ? []
      : [s.build ? `another build on ${short(s.pairId)}` : `no build on ${short(s.pairId)}`])),
    ...(gearOf(own) !== gearOf(other) ? ["other gear"] : []),
  ];
}

export interface DamageJob { key: string; input: IdealCheckInput }
export type DamageResult = TeamScore | { error: string };
export const scoreOf = (result: DamageResult | undefined): number => (result && "damage" in result ? result.damage : -1);

/** Works the jobs out one after the other, letting the page draw in between. `jobs` must keep its identity while nothing changed. */
export function useTeamScores(jobs: readonly DamageJob[]): ReadonlyMap<string, DamageResult> {
  const [results, setResults] = useState<ReadonlyMap<string, DamageResult>>(new Map());
  useEffect(() => {
    let stale = false;
    const done = new Map<string, DamageResult>();
    void (async () => {
      const { runTeamScore } = await import("./battle-engine");
      let drawn = performance.now();
      for (const { key, input } of jobs) {
        if (stale) return;
        try { done.set(key, await runTeamScore(input)); } catch (e) { done.set(key, { error: e instanceof Error ? e.message : String(e) }); }
        if (performance.now() - drawn < 40) continue;
        // A finished list replaces the old one at once; until then the rows keep the figures they had.
        if (!stale) setResults((before) => new Map([...before, ...done]));
        await new Promise((resolve) => setTimeout(resolve));
        drawn = performance.now();
      }
      if (!stale) setResults(done);
    })();
    return () => { stale = true; };
  }, [jobs]);
  return results;
}
