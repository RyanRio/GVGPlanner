// Variants of a rotation. The list has one entry for each leader and team, with all its single attacks whatever the circuit, tickets or depth
// of investment, and one for each leader with every full clear (several attacks), whichever teams it takes. Each is a rotation (or one with several attacks) of its own; only where somebody wants it otherwise is stored
// (gym_rotation_variants, rotation-variants-data.ts), so moving one never changes a rotation. Pure, without the engine.
import { pruneSelection, type GridPair } from "../../shared/sync-grid.mjs";
import type { AttackChain } from "./attack-chains-data";
import { readPlay } from "./attempt-play";
import { rotationId, rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import type { NextAttack, RotationRecipe } from "./rotation-replay";
import type { SavedSimulation } from "./simulations-data";

type Build = RotationRecipe["builds"][number];
type Moves = Pick<RotationRecipe, "builds">;
/** Level per pair, 1 to 10 (6 and more = superawakening). EX and EX role are taken as given for everyone. */
export type Levels = Readonly<Record<string, number>>;

/** `rotation` names a rotation as the list does: its id, or "chain:<id>". `variantOf` is one it was put with, or "apart:<its own>" for one that is to stand on its own. */
export interface VariantRow { rotation: string; variantOf: string }

/* ---------- which belong together ---------- */
const APART = "apart:";
const distinct = (teams: readonly string[]) => [...new Set(teams)].filter(Boolean);
const teamOf = (pairIds: Iterable<string>) => [...new Set(pairIds)].sort().join(" ");
/** A rotation, where it is played and with which teams. */
export interface TeamItem { id: string; /** The leader; "any" for every one. */ place: string; teams: readonly string[]; /** With several attacks. */ several: boolean }
/** Every rotation that is listed on its own. `placeOf`: where one for a type is played. */
export function teamItems(saved: readonly SavedSimulation[], chains: readonly AttackChain[], parts: ReadonlySet<string>, placeOf: (type: string, id: string) => string): TeamItem[] {
  const found = new Map<string, TeamItem>(), pairsOf = new Map<string, readonly string[]>();
  for (const [line, versions] of rotationVersions(saved)) {
    const newest = versions[0]!, shared = sharedOf(versions), id = rotationId(line, shared);
    pairsOf.set(line, newest.pairIds);
    if (parts.has(id)) continue;
    const place = !shared ? `${newest.challengeId}:${newest.leaderSlot}` : shared.leaderType === "any" ? "any" : placeOf(shared.leaderType, id);
    const next = newest.recipe?.next ?? [];
    found.set(id, { id, place, teams: distinct([...(found.get(id)?.teams ?? []), teamOf(newest.pairIds), ...next.map((a) => teamOf(a.builds.map((b) => b.pairId)))]), several: next.length > 0 });
  }
  for (const c of chains) found.set(`chain:${c.id}`, { id: `chain:${c.id}`, place: `${c.challengeId}:${c.slot}`, several: true, teams: distinct(c.attempts.map((a) => teamOf(a.team.length ? a.team : pairsOf.get(readPlay(a.play)?.rotation?.replace(/#\d+$/, "") ?? "") ?? []))) });
  return [...found.values()];
}
export interface TeamGroups {
  /** The entry of the list it is in. */ keyOf: (id: string) => string;
  /** Every rotation of an entry. */ membersOf: (key: string) => readonly string[];
  /** The pairs an entry is for; none for the full clears of a leader. */ pairsOf: (key: string) => readonly string[];
  /** The full clears of the same leader that have an attack by the team of an entry. */ clearsWith: (key: string) => readonly string[];
}
/** `rows` say where somebody wanted it otherwise. */
export function teamGroups(items: readonly TeamItem[], rows: readonly VariantRow[]): TeamGroups {
  const byId = new Map(items.map((i) => [i.id, i])), under = new Map(rows.map((r) => [r.rotation, r.variantOf]));
  const natural = (i: TeamItem) => (i.several ? `${i.place} clears` : i.teams.length ? `${i.place} ${i.teams[0]}` : i.id);
  const keyOf = (id: string) => {
    const seen = new Set<string>();
    let at = id;
    while (!seen.has(at)) {
      seen.add(at);
      const next = under.get(at);
      if (next === undefined) break;
      if (next.startsWith(APART)) return next;
      at = next;
    }
    // Those put with one that was deleted stay together.
    const item = byId.get(at);
    return item ? natural(item) : at;
  };
  const members = new Map<string, TeamItem[]>();
  for (const i of items) { const key = keyOf(i.id); members.set(key, [...(members.get(key) ?? []), i]); }
  /** The one that says what the entry is for, also when others were put with it. */
  const mainOf = (key: string) => { const of = members.get(key) ?? []; return of.find((i) => natural(i) === key) ?? of[0]; };
  return {
    keyOf, membersOf: (key) => (members.get(key) ?? []).map((i) => i.id),
    pairsOf: (key) => { const main = mainOf(key); return main && !main.several ? main.teams[0]?.split(" ") ?? [] : []; },
    clearsWith: (key) => { const main = mainOf(key); return !main || main.several ? [] : items.filter((i) => i.several && i.place === main.place && i.teams.includes(main.teams[0]!)).map((i) => i.id); },
  };
}
/** The rows to write and to delete so that `id` stands on its own. Those put with it stay together. */
export function takenOut(rows: readonly VariantRow[], id: string): { write: VariantRow[]; remove: string[] } {
  const [next, ...others] = rows.filter((r) => r.variantOf === id && r.rotation !== id).map((r) => r.rotation);
  return { write: [{ rotation: id, variantOf: APART + id }, ...others.map((rotation) => ({ rotation, variantOf: next! }))], remove: next ? [next] : [] };
}
/** Whether an entry is one that was listed apart, and by which rotation. */
export const apartOf = (key: string) => (key.startsWith(APART) ? key.slice(APART.length) : null);
/** The rows to write so that `id` is with `target`. */
export const putTogether = (id: string, target: string): VariantRow[] => [{ rotation: id, variantOf: target }];

/* ---------- levels ---------- */
const FULL = 5;
/** What a pair is played at; null = full investment. */
const levelIn = (b: Build) => b.at ?? null;
/** "3/5", or "3 · 5 · 5" in the order of the pairs; null = full investment. */
export function levelText(levels: readonly (number | null)[]): string | null {
  if (levels.every((l) => l === null)) return null;
  const known = levels.map((l) => l ?? FULL);
  return known.every((l) => l === known[0]) ? `${known[0]}/5` : known.join(" · ");
}
/** Every pair of the attacks once, with its level. */
export function levelsOf(attacks: readonly Moves[]): Map<string, number | null> {
  const found = new Map<string, number | null>();
  for (const a of attacks) for (const b of a.builds) if (!found.has(b.pairId)) found.set(b.pairId, levelIn(b));
  return found;
}
/** The column of the overview it is in: its lowest level, 5 for what is beyond that, and 6 = everyone at the most there is. `most` = a pair's highest level. */
export const FULL_COLUMN = 6;
export function columnOf(levels: ReadonlyMap<string, number | null>, most: (pairId: string) => number): number {
  const at = [...levels].map(([id, l]) => ({ l: l ?? most(id), most: most(id) }));
  return at.every((x) => x.l >= x.most) ? FULL_COLUMN : Math.min(FULL, ...at.map((x) => x.l));
}
export const attacksOf = (recipe: RotationRecipe | null | undefined): Moves[] => (recipe ? [recipe, ...(recipe.next ?? [])] : []);
/** The attacks of a rotation with several, as far as they have moves. */
export const chainAttacks = (chain: Pick<AttackChain, "attempts">, recipeOf: (line: string) => RotationRecipe | null): Moves[] => chain.attempts.flatMap((a) => {
  const play = readPlay(a.play);
  if (!play || play.ends) return [];
  if (play.own) return [play.own];
  const [line, n] = play.rotation!.split("#"), attack = attacksOf(recipeOf(line!))[n ? Number(n) - 1 : 0];
  return attack ? [attack] : [];
});

/** What each is called next to the others for the same circuit: its levels, with the tickets where those differ, and a number where nothing does. */
export function variantLabels(variants: readonly { id: string; levels: ReadonlyMap<string, number | null>; tickets: string }[], full = "Full"): Map<string, string> {
  const patterns = new Set(variants.map((v) => v.tickets)).size > 1, seen = new Map<string, number>(), out = new Map<string, string>();
  for (const v of variants) {
    const text = [levelText([...v.levels.values()]) ?? full, ...(patterns ? [/-/.test(v.tickets) ? v.tickets : `${v.tickets} ticket${v.tickets === "1" ? "" : "s"}`] : [])].join(" · "), n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n); out.set(v.id, n > 1 ? `${text} (${n})` : text);
  }
  return out;
}
/** The name a variant starts with; the levels of the one it is made from give way. */
export function variantName(name: string, levels: readonly (number | null)[]): string {
  const end = levelText(levels);
  const own = name.replace(/ · (\d+\/5|\d+( · \d+){2,})$/, "").trim();
  return end ? `${own.slice(0, 77 - end.length)} · ${end}` : own;
}

/* ---------- making one ---------- */
/** The same moves with these levels; each grid is cut to what its level allows. A pair without a level stays as it is. */
export function atLevels<T extends Moves>(attack: T, levels: Levels, pairOf: (pairId: string) => GridPair | null | undefined): T {
  return { ...attack, builds: attack.builds.map((b): Build => {
    const level = levels[b.pairId], pair = pairOf(b.pairId);
    if (level === undefined) return b;
    const moveLevel = Math.min(FULL, level) as 1 | 2 | 3 | 4 | 5;
    return { ...b, moveLevel, at: level, gridCellIds: pair ? pruneSelection(pair, b.gridCellIds, moveLevel).selection : b.gridCellIds };
  }) };
}
export const recipeAtLevels = (recipe: RotationRecipe, levels: Levels, pairOf: (pairId: string) => GridPair | null | undefined): RotationRecipe =>
  ({ ...atLevels(recipe, levels, pairOf), ...(recipe.next ? { next: recipe.next.map((a): NextAttack => atLevels(a, levels, pairOf)) } : {}) });

/* ---------- rotations from before variants ---------- */
/** One made for less than 5/5 doesn't say that it is to be played like that. */
const asMade = <T extends Moves>(a: T): T => (a.builds.some((b) => b.at === undefined && b.moveLevel < FULL) ? { ...a, builds: a.builds.map((b) => (b.at === undefined ? { ...b, at: b.moveLevel } : b)) } : a);
/** The rotations and chains at the levels they were made for; nothing is changed in the database. */
export const withMadeLevels = (saved: readonly SavedSimulation[], chains: readonly AttackChain[]): { saved: SavedSimulation[]; chains: AttackChain[] } => ({
  saved: saved.map((s) => (s.recipe ? { ...s, recipe: { ...asMade(s.recipe), ...(s.recipe.next ? { next: s.recipe.next.map(asMade) } : {}) } } : s)),
  chains: chains.map((c) => ({ ...c, attempts: c.attempts.map((a) => { const play = readPlay(a.play); return play?.own ? { ...a, play: { ...play, own: asMade(play.own) } } : a; }) })),
});

/* ---------- from Compare players ---------- */
/** Under this share of the rotation's damage it has dropped off. */
const DROPPED = 0.9;
export interface DepthPlayer { name: string; levels: readonly number[]; total: number; skipped: number }
export interface Depth { /** What all of them have. */ levels: number[]; names: string[]; /** Of the rotation's damage, on average. */ share: number; /** The most steps somebody couldn't do. */ skipped: number }
/**
 * Those whose levels keep them from doing the rotation as it is, by depth of investment: together with whoever has the same lowest level,
 * at levels all of them have. Highest first. `made` = the levels it is played at.
 */
export function depthsBelow(players: readonly DepthPlayer[], made: readonly number[], total: number): Depth[] {
  const found = new Map<number, (DepthPlayer & { at: number[] })[]>();
  for (const p of players) {
    if (!p.levels.some((l, i) => l < made[i]!) || (!p.skipped && p.total >= DROPPED * total)) continue;
    // What they have beyond the rotation's levels doesn't make it another depth, and neither do single levels of superawakening.
    const at = p.levels.map((l, i) => (l >= made[i]! ? made[i]! : Math.min(l, FULL))), lowest = Math.min(...at);
    found.set(lowest, [...(found.get(lowest) ?? []), { ...p, at }]);
  }
  return [...found].sort(([a], [b]) => b - a).map(([, list]) => ({ levels: made.map((_, i) => Math.min(...list.map((p) => p.at[i]!))), names: list.map((p) => p.name),
    share: total > 0 ? list.reduce((s, p) => s + p.total, 0) / list.length / total : 0, skipped: Math.max(...list.map((p) => p.skipped)) }));
}
/** The variant with the highest levels that somebody at these can play; null when each needs more. */
export function variantFor<T extends { levels: ReadonlyMap<string, number | null> }>(variants: readonly T[], levels: Levels): T | null {
  const ids = Object.keys(levels), sum = (v: T) => ids.reduce((s, id) => s + v.levels.get(id)!, 0);
  // Pairs of other attacks don't matter to who plays this one.
  return variants.filter((v) => ids.every((id) => (v.levels.get(id) ?? 99) <= levels[id]!)).sort((a, b) => sum(b) - sum(a))[0] ?? null;
}
