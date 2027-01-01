// Saving full clears from a file: `npm.cmd run agent -- clear-save` (docs/SAVE-ROTATIONS.md). A clear only points to rotations that are saved
// already, so one that is improved is better in every clear with it. Plays each as the site does and makes the rows of gym_attack_chains. No I/O.
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { partLines } from "../../shared/rotation-folders.mjs";
import { rotationId, rotationVersions, sharedOf } from "../../shared/rotation-versions.mjs";
import { outcomeText } from "../../src/lib/attack-chain";
import { readAttempts, type AttackChain } from "../../src/lib/attack-chains-data";
import { rotationOptions } from "../../src/lib/attempt-play";
import type { BattleKit } from "../../src/lib/battle-engine";
import type { BattleAttempt } from "../../src/lib/battle-plan";
import { playChain, readyChain } from "../../src/lib/play-chain";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe } from "../../src/lib/rotation-replay";
import { clearResult } from "../../src/lib/rotation-rivals";
import { withMadeLevels } from "../../src/lib/rotation-variants";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { GymChallenge } from "../../src/types";
import { leaderSlot, type SaveSources } from "./rotation-save";

export interface ClearFile { leader: string; circuit: number; /** Null: it is named after its battle, levels and tickets. */ name: string | null; /** It has to work without physical damage too. */ noPhysical: boolean; /** Rotations by id or name, in order. */ attacks: string[] }
const KEYS = ["leader", "circuit", "name", "noPhysical", "attacks"], MOST_ATTACKS = 30, NAME_LENGTH = 80;

/** One clear or a list of them. */
export function parseClears(raw: unknown): ClearFile[] {
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length) throw new Error("Clear file: it is empty.");
  return list.map((value: unknown, i) => {
    const fail = (why: string): never => { throw new Error(`Clear file, clear ${i + 1}: ${why}`); };
    if (!value || typeof value !== "object") return fail("it has to be an object.");
    const f = value as Record<string, unknown>, name = typeof f.name === "string" ? f.name.trim() : "";
    for (const k of Object.keys(f)) if (!KEYS.includes(k)) fail(`"${k}" isn't known. Use ${KEYS.join(", ")}.`);
    if (typeof f.leader !== "string" && typeof f.leader !== "number") fail("leader is missing (slot, name or weakness type).");
    if (!Number.isInteger(f.circuit) || (f.circuit as number) < 1) fail("circuit has to be a whole number.");
    if (name.length > NAME_LENGTH) fail(`"${name}" is longer than ${NAME_LENGTH} characters.`);
    if (!Array.isArray(f.attacks) || !f.attacks.length || f.attacks.length > MOST_ATTACKS || !f.attacks.every((a) => typeof a === "string" && a.trim())) fail("attacks has to list saved rotations by id or name.");
    return { leader: String(f.leader), circuit: f.circuit as number, name: name || null, noPhysical: f.noPhysical === true, attacks: (f.attacks as string[]).map((a) => a.trim()) };
  });
}

type SimRow = { id: string; challenge_id: string | null; leader_slot: number | null; circuit: number; pair_ids: string[]; tickets: 1 | 2 | 3; name: string; created_at: string; reference: { gvgplanner?: unknown } | null };
type ClearRow = { id: string; challenge_id: string; leader_slot: number; circuit: number; name: string; attempts: unknown };
/** What is saved, as rows of the two tables, for a session without a sign-in. */
export const readRows = ({ rotations, clears }: { rotations: SimRow[]; clears: ClearRow[] }): Pick<ClearSources, "saved" | "chains"> => ({
  saved: rotations.map((r) => ({ id: r.id, challengeId: r.challenge_id, leaderSlot: r.leader_slot, circuit: r.circuit, teamId: null, memberId: null, pairIds: r.pair_ids, tickets: r.tickets, name: r.name, perEnemy: [], totalMax: 0, battlePlannerCommit: null,
    dataVersion: "", guestId: null, guestName: null, createdBy: "", createdAt: r.created_at, recipe: readRecipe(r.reference?.gvgplanner) })),
  chains: clears.map((c) => ({ id: c.id, challengeId: c.challenge_id, name: c.name, slot: c.leader_slot, circuit: c.circuit, attempts: readAttempts(c.attempts), guestName: null, createdBy: null, updatedAt: "" })),
});

export interface ClearSources extends SaveSources { saved: readonly SavedSimulation[]; chains: readonly AttackChain[] }
export interface CheckedClear { name: string; slot: number; circuit: number; attempts: BattleAttempt[]; line: string; problems: string[]; warnings: string[] }

/** The newest version of a saved single attack, and its line. */
function findAttack(lines: ReadonlyMap<string, SavedSimulation[]>, slot: number, ref: string): [string, SavedSimulation] {
  const all = [...lines].map(([line, versions]): [string, SavedSimulation, string] => [line, versions[0]!, rotationId(line, sharedOf(versions))]);
  const byId = all.filter(([line, sim, id]) => [line, id, sim.id].includes(ref) || line === `saved:${ref}`), named = all.filter(([, sim]) => sim.name === ref && (sim.leaderSlot === null || sim.leaderSlot === slot));
  const hits = byId.length ? byId : named;
  if (hits.length !== 1) throw new Error(hits.length ? `"${ref}" is the name of ${hits.length} rotations. Use an id: ${hits.map(([, sim]) => sim.id).join(", ")}` : `No saved rotation "${ref}".`);
  return [hits[0]![0], hits[0]![1]];
}

export const clearName = (type: string, circuit: number, level: number, tickets: readonly number[], noPhysical = false) => `${type}, C${circuit}${noPhysical ? " no physical" : ""}, ${level}/5, ${tickets.join("-")}`;
const attacksIn = (attempts: readonly BattleAttempt[]) => attempts.map((a) => a.play?.rotation ?? "").join(" ");

export async function checkClear(kit: BattleKit, file: ClearFile, { exported, access, catalog, templates, saved, chains }: ClearSources): Promise<CheckedClear> {
  // A 3/5 rotation is played at 3/5, like on the site; without this it gets full investment.
  const slot = leaderSlot(exported, file.leader), { circuit, noPhysical } = file, lines = rotationVersions(withMadeLevels(saved, []).saved) as Map<string, SavedSimulation[]>, parts = partLines(chains) as Set<string>;
  const picked = file.attacks.map((ref) => findAttack(lines, slot, ref)), problems: string[] = [], warnings: string[] = [];
  const attempts = picked.map(([line, sim]): BattleAttempt => ({ id: crypto.randomUUID(), memberId: "", purpose: "attack", tickets: sim.tickets, day: null, team: [...sim.pairIds], notes: "",
    play: { rotation: line, version: sim.id, cheer: false, ...(parts.has(line) ? { part: true as const } : {}) } }));
  const level = Math.min(...picked.flatMap(([, sim]) => (sim.recipe?.builds ?? []).map((b) => Math.min(5, b.at ?? b.moveLevel)))), type = exported.leaders.find((l) => l.slot === slot)?.weaknessType ?? `Leader ${slot}`;
  const name = file.name ?? clearName(type, circuit, level, attempts.map((a) => a.tickets), noPhysical);
  const challenge = { id: exported.challenge.id, leaders: exported.leaders.map((l) => ({ slotNumber: l.slot, leaderName: l.name, weaknessType: l.weaknessType ?? "" })) } as unknown as GymChallenge;
  const used = new Set(picked.map(([line]) => line)), sims = [...lines].filter(([line]) => used.has(line)).flatMap(([, versions]) => versions);
  const play = async (without: boolean) => {
    const from = without ? sims.map((s) => (s.recipe ? { ...s, recipe: { ...s.recipe, enemySetup: { ...s.recipe.enemySetup, parameter: "Zero physical damage" as const } } } : s)) : sims;
    const played = await playChain(kit, await readyChain(attempts, { exported, challenge, options: rotationOptions(rotationsForLeader(challenge, slot, [...templates], from)), templates, access, catalog, members: [] }, { slot, circuit, players: false }));
    return { played, result: clearResult(attempts, played) };
  };
  const { played, result } = await play(false), harder = noPhysical ? await play(true) : null;
  played.steps.forEach((s, i) => {
    if (s.open) problems.push(`Attack ${i + 1}: ${s.notes.join(". ")}.`);
    // It may only be needed without physical damage.
    else if ((harder?.played ?? played).steps[i]!.over) problems.push(`Attack ${i + 1} isn't needed: the stage falls before it.`);
    else warnings.push(...s.notes.map((n) => `Attack ${i + 1}: ${n}.`));
  });
  if (result.kind === "stands") problems.push("The stage still stands.");
  else if (result.kind !== "falls") warnings.push("It doesn't clear every time.");
  if (played.luck.length) warnings.push(`Counts on luck: ${played.luck.join("; ")}.`);
  if (harder && harder.result.kind !== "falls") problems.push("Without physical damage it doesn't clear.");
  const twin = chains.find((c) => c.slot === slot && c.circuit === circuit && attacksIn(c.attempts) === attacksIn(attempts));
  if (twin) problems.push(`It is saved already as "${twin.name}".`);
  else if (chains.some((c) => c.name === name)) problems.push("A clear with this name is saved already. Give it another one.");
  return { name, slot, circuit, attempts, problems, warnings, line: `${attempts.map((a) => a.tickets).join("-")}: ${picked.map(([, sim]) => sim.name).join(" / ")}. ${outcomeText(played.outcome, attempts.length)}.` };
}

const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
/** One statement that saves all of them or nothing, for a session without a sign-in. */
export function clearSql(clears: readonly CheckedClear[], { challengeId, by }: { challengeId: string; by: string }, idOf: () => string = () => crypto.randomUUID()): string {
  for (const id of [challengeId, by]) if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error(`"${id}" isn't an id.`);
  const versions = [...new Set(clears.flatMap((c) => c.attempts.map((a) => a.play!.version!)))];
  return `with new (id, slot, circuit, name, attempts) as (values
${clears.map((c) => `  (${text(idOf())}::uuid, ${c.slot}, ${c.circuit}, ${text(c.name)}, ${text(JSON.stringify(c.attempts))}::jsonb)`).join(",\n")}
), ok as (
  select c.id, c.gym_id from public.gym_challenges c where c.id = ${text(challengeId)}
    and exists (select 1 from public.gym_members m where m.gym_id = c.gym_id and m.profile_id = ${text(by)})
    and not exists (select 1 from public.gym_attack_chains a join new on new.name = a.name where a.challenge_id = c.id)
    and (select count(*) from public.gym_battle_simulations s where s.gym_id = c.gym_id and s.id = any (array[${versions.map(text).join(", ")}]::uuid[])) = ${versions.length}
), added as (
  insert into public.gym_attack_chains (id, gym_id, challenge_id, leader_slot, circuit, name, attempts, created_by)
  select new.id, ok.gym_id, ok.id, new.slot, new.circuit, new.name, new.attempts, ${text(by)}::uuid from ok, new
  returning id
)
select case when exists (select 1 from ok) then 'saved' else 'NOT SAVED: a name is taken, or the Gym Battle, the profile or a rotation is not there' end as result, (select array_agg(id) from added) as clears;
`;
}
