// The saved rotations of a Gym Battle for the command line (`rotations` and `rotation-show` in scripts/gvg-agent.ts): one entry each,
// its newest version, and the file that rotation-save reads (rotation-save.ts). Pure: the rows come from the caller.
import { partLines } from "../../shared/rotation-folders.mjs";
import { isDamageChallengeRotation, rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import type { AttackChain } from "../../src/lib/attack-chains-data";
import type { NextAttack, RotationRecipe } from "../../src/lib/rotation-replay";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { FileAttack, RotationFile } from "./rotation-save";

export interface SavedAttack { name: string; tickets: 1 | 2 | 3; pairIds: readonly string[]; cheer: boolean; notes: string; /** Null: nobody said how it is played, or it was saved before steps were kept. */ attack: NextAttack | RotationRecipe | null }
/** `slot` is null for one that is for any leader. */
export interface SavedRotation { /** Takes several attacks, or is saved as the whole way to clear a battle. */ clear: boolean; id: string; name: string; slot: number | null; /** Its type, when it is for the Damage Challenge. */ dc?: string; circuit: number; guestName: string | null; savedAt: string; tried: boolean; attacks: SavedAttack[] }

/** Newest first. Rows that are only an attack of a longer rotation don't show on their own, as on the site. */
export function savedRotations(saved: readonly SavedSimulation[], chains: readonly AttackChain[]): SavedRotation[] {
  const versions = rotationVersions(saved) as Map<string, SavedSimulation[]>, parts = partLines(chains) as Set<string>;
  const attacksOf = (sim: SavedSimulation): SavedAttack[] => {
    const first = { name: sim.name, tickets: sim.tickets, pairIds: sim.pairIds, cheer: sim.recipe?.enemySetup.cheer === true, notes: "", attack: sim.recipe };
    return [first, ...(sim.recipe?.next ?? []).map((n, i): SavedAttack => ({ name: `${sim.name} (${i + 2})`, tickets: n.tickets, pairIds: n.builds.map((b) => b.pairId), cheer: n.enemySetup.cheer === true, notes: "", attack: n }))];
  };
  const single = [...versions].filter(([line]) => !parts.has(line)).map(([line, [sim]]): SavedRotation => ({
    clear: Boolean(sim!.recipe?.next?.length), id: line.replace(/^saved:/, ""), name: sim!.name, slot: sim!.leaderSlot, ...(isDamageChallengeRotation(sim!) ? { dc: sharedOf([sim!])!.leaderType } : {}), circuit: sim!.circuit, guestName: sim!.guestName, savedAt: sim!.createdAt, tried: sim!.recipe?.found === false, attacks: attacksOf(sim!) }));
  const several = chains.map((c): SavedRotation => {
    const attacks = c.attempts.map((a, i): SavedAttack => {
      const [line, nth] = (a.play?.rotation ?? "").split("#"), sim = versions.get(line!)?.[0], from = sim ? attacksOf(sim)[nth ? Number(nth) - 1 : 0] : undefined;
      const attack = a.play?.own ?? from?.attack ?? null;
      return { name: from?.name ?? `${c.name} (${i + 1})`, tickets: a.tickets as 1 | 2 | 3, pairIds: attack?.builds.map((b) => b.pairId) ?? a.team, cheer: a.play?.cheer ?? from?.cheer ?? attack?.enemySetup.cheer === true, notes: a.notes, attack };
    });
    return { clear: true, id: c.id, name: c.name, slot: c.slot, circuit: c.circuit, guestName: c.guestName, savedAt: c.updatedAt, tried: attacks.every(({ attack }) => attack !== null && "found" in attack && attack.found === false), attacks };
  });
  return [...single, ...several].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** The lowest move level it is made for. */
export const levelOf = (r: Pick<SavedRotation, "attacks">) => Math.min(5, ...r.attacks.flatMap((a) => a.attack?.builds.map((b) => b.at ?? b.moveLevel) ?? []));
export interface RotationGroup { slot: number | null; /** Null: the full clears of a leader. */ team: readonly string[] | null; rotations: SavedRotation[] }
/** As the site lists them: per leader the full clears by circuit, then a group for each team with its single attacks. */
export function rotationGroups(all: readonly SavedRotation[]): RotationGroup[] {
  const groups = new Map<string, RotationGroup>();
  for (const r of all) {
    const team = r.clear ? null : [...r.attacks[0]!.pairIds].sort(), key = `${r.dc ?? r.slot} ${team?.join(" ") ?? ""}`;
    groups.set(key, { slot: r.slot, team, rotations: [...(groups.get(key)?.rotations ?? []), r] });
  }
  const tickets = (r: SavedRotation) => r.attacks.reduce((sum, a) => sum + a.tickets, 0);
  for (const g of groups.values()) g.rotations.sort((a, b) => (g.team ? 0 : a.circuit - b.circuit) || levelOf(b) - levelOf(a) || tickets(a) - tickets(b));
  return [...groups.values()].sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99) || Number(Boolean(a.team)) - Number(Boolean(b.team)));
}

/** By id, whole name, or a part of the name that only one has. */
export function findRotation(all: readonly SavedRotation[], ref: string): SavedRotation {
  const want = ref.trim().toLowerCase(), by = [all.filter((r) => r.id === ref.trim()), all.filter((r) => r.name.toLowerCase() === want), all.filter((r) => r.name.toLowerCase().includes(want))];
  const hits = by.find((h) => h.length) ?? [];
  if (hits.length === 1) return hits[0]!;
  throw new Error(hits.length ? `"${ref}" fits ${hits.length} rotations. Use an id:\n${hits.slice(0, 20).map((r) => `  ${r.id}  ${r.name}`).join("\n")}` : `No rotation "${ref}" in this Gym Battle. See: rotations`);
}

/** The file for rotation-save, and what it can't hold. */
export function rotationFile(rotation: SavedRotation, slot: number): { file: Omit<RotationFile, "attacks" | "dc" | "circuit" | "folder"> & { mode?: "dc"; circuit?: number; folder?: null; attacks: unknown[] }; left: string[] } {
  const left: string[] = [], several = rotation.attacks.length > 1;
  const attacks = rotation.attacks.map((a, i): Omit<FileAttack, "setup"> & Partial<Pick<FileAttack, "setup">> => {
    const where = several ? `attack ${i + 1}` : "the rotation";
    if (!a.attack) throw new Error(`${where} of "${rotation.name}" has no saved moves.`);
    const { steps, builds, enemySetup, gear } = a.attack, { cheer: _cheer, ...setup } = enemySetup;
    const other = steps.filter((s) => s.kind !== "action").length;
    if (other) left.push(`${where}: ${other} step(s) that aren't moves (HP, a form or a condition set by hand) are left out.`);
    if (several && Object.keys(setup).length) left.push(`${where}: what was set for the enemies beforehand is left out; it starts from what the attacks before it leave.`);
    return { name: a.name, tickets: a.tickets, cheer: a.cheer, notes: a.notes, ...(several ? {} : { setup }), team: builds.map((b) => ({ ...b })), ...(gear ? { gear } : {}),
      moves: steps.flatMap((s) => (s.kind !== "action" ? [] : [{ actorId: s.actorId, actionId: s.actionId, label: s.label, targetId: s.targetId, selected: [...s.selected], note: s.note, durationSeconds: s.durationSeconds }])) };
  });
  // The Damage Challenge has one circuit, one length and no setup, so the file doesn't name them.
  if (rotation.dc) return { file: { name: rotation.name, mode: "dc", leader: rotation.dc, tried: rotation.tried, attacks: attacks.map(({ tickets: _, cheer: __, setup: ___, ...a }) => a) }, left };
  return { file: { name: rotation.name, leader: String(slot), circuit: rotation.circuit, tried: rotation.tried, folder: null, attacks }, left };
}
