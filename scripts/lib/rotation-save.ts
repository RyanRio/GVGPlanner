// Saving rotations from a file: `npm.cmd run agent -- rotation-save` (docs/SAVE-ROTATIONS.md). Reads the file, plays every attack as the site
// does, and makes the rows: one per attack in gym_battle_simulations and, for several attacks, one in gym_attack_chains. No I/O.
import { GEAR_SLOTS, gearTypeName, normalizeGearSlots } from "../../shared/gear-sets.mjs";
import type { ChallengeExport } from "../../shared/challenge-export.mjs";
import { chainKey, readAttempts } from "../../src/lib/attack-chains-data";
import { fieldIn, leftText, luckNote, outcomeOf, outcomeText, type StageOutcome } from "../../src/lib/attack-chain";
import { rotationOptions } from "../../src/lib/attempt-play";
import type { BattleKit } from "../../src/lib/battle-engine";
import { formatDamage } from "../../src/lib/damage-log";
import type { EnemySetupState } from "../../src/lib/battle-engine-bridge";
import { DAMAGE_CHALLENGE_EXPORT, DC_CIRCUIT, DC_TICKETS, dcEntries, dcShared } from "../../src/lib/damage-challenge";
import type { BattleAttempt } from "../../src/lib/battle-plan";
import { chancesOf } from "../../src/lib/battle-screen";
import { playAtMax, type MaxContext } from "../../src/lib/max-rotation";
import type { BuildAccess } from "../../src/lib/member-builds-data";
import { attackRun, playChain, readyChain } from "../../src/lib/play-chain";
import { rotationsForLeader } from "../../src/lib/rotation-list";
import { readRecipe, replayRotation, type NextAttack, type RotationGear, type RotationRecipe, type RotationStep } from "../../src/lib/rotation-replay";
import { moveNames, rotationText } from "../../src/lib/rotation-text";
import { openAttacks } from "../../src/lib/rotation-work";
import type { SavedSimulation } from "../../src/lib/simulations-data";
import type { TeamTemplate, TicketCount } from "../../src/lib/team-planning";
import type { CatalogPair, GymChallenge, PairCatalog } from "../../src/types";

type ActionStep = Extract<RotationStep, { kind: "action" }>;
/** A move in the file: as text, or as the engine's ids. */
export type FileMove = string | (Pick<ActionStep, "actorId" | "actionId"> & Partial<ActionStep>);
export interface FileAttack {
  name: string; tickets: TicketCount; cheer: boolean; notes: string; setup: EnemySetupState; team: RotationRecipe["builds"]; /** Its own gear; left out: the gym's default for the team. */ gear?: RotationGear; moves: FileMove[];
}
export interface RotationFile {
  name: string;
  /** For the Damage Challenge; `leader` is its type then. */ dc?: boolean;
  /** Slot, name or weakness type. */
  leader: string; circuit: number;
  /** Somebody played it in game; otherwise it is marked as calculated. */
  tried: boolean;
  folder: string | null; attacks: FileAttack[];
}

const NAME_LENGTH = 80;
/** Moves in text: separated by commas and line breaks, but not by the commas inside brackets. */
export const splitMoves = (text: string): string[] => text.split(/\n|,(?![^(]*\))/).map((m) => m.trim()).filter(Boolean);

export function parseRotationFile(raw: unknown): RotationFile {
  const fail = (why: string): never => { throw new Error(`Rotation file: ${why}`); };
  const known = (value: object, keys: string[], where: string) => { for (const k of Object.keys(value)) if (!keys.includes(k)) fail(`${where} has "${k}", which isn't known. Use ${keys.join(", ")}.`); };
  const nameOf = (value: unknown, where: string): string => {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) fail(`${where} needs a name.`);
    if (name.length > NAME_LENGTH) fail(`"${name}" is ${name.length} characters long; ${NAME_LENGTH} is the most.`);
    return name;
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("it has to be one object.");
  const f = raw as Record<string, unknown>;
  known(f, ["name", "mode", "leader", "circuit", "tried", "folder", "attacks"], "the file");
  const name = nameOf(f.name, "the rotation");
  if (typeof f.leader !== "string" && typeof f.leader !== "number") fail("leader is missing (slot, name or weakness type).");
  if (f.mode !== undefined && f.mode !== "dc" && f.mode !== "gvg") fail('mode is "gvg" or "dc" (Damage Challenge).');
  const dc = f.mode === "dc";
  if (dc && f.circuit !== undefined) fail("the Damage Challenge has no circuits.");
  if (dc && f.folder) fail("rotations for the Damage Challenge aren't filed in folders.");
  if (dc && Array.isArray(f.attacks) && f.attacks.length > 1) fail("a run of the Damage Challenge is one attack.");
  if (!dc && (!Number.isInteger(f.circuit) || (f.circuit as number) < 1)) fail("circuit has to be a whole number.");
  if (!Array.isArray(f.attacks) || !f.attacks.length) return fail("attacks is empty.");
  const several = f.attacks.length > 1;
  const attacks = f.attacks.map((value: unknown, i): FileAttack => {
    const where = `attack ${i + 1}`, a = (value && typeof value === "object" ? value : fail(`${where} has to be an object.`)) as Record<string, unknown>;
    known(a, ["name", "tickets", "cheer", "notes", "setup", "team", "gear", "moves"], where);
    if (dc && a.tickets !== undefined && a.tickets !== DC_TICKETS) fail(`the Damage Challenge is always as long as ${DC_TICKETS} tickets.`);
    if (dc && (a.cheer || Object.keys((a.setup ?? {}) as object).length)) fail("the Damage Challenge has no setup and no cheer.");
    const tickets = dc ? DC_TICKETS : a.tickets;
    if (![1, 2, 3].includes(tickets as number)) fail(`${where} needs tickets: 1, 2 or 3.`);
    if (several && a.setup) fail(`${where} has a setup, but in a rotation with several attacks each one starts from what the ones before it leave.`);
    if (!Array.isArray(a.team) || a.team.length !== 3) return fail(`${where} needs a team of 3 pairs.`);
    const team = a.team.map((entry: unknown) => {
      const b = (typeof entry === "string" ? { pairId: entry } : entry ?? {}) as Partial<RotationRecipe["builds"][number]>;
      known(b, ["pairId", "moveLevel", "gridCellIds", "luckySkillId", "at"], `a pair of ${where}`);
      if (typeof b.pairId !== "string") return fail(`a pair of ${where} has no pairId.`);
      if (b.gridCellIds && !(Array.isArray(b.gridCellIds) && b.gridCellIds.every(Number.isInteger))) fail(`gridCellIds of ${b.pairId} have to be numbers.`);
      return { pairId: b.pairId, moveLevel: b.moveLevel ?? 5, gridCellIds: b.gridCellIds ?? [], luckySkillId: b.luckySkillId ?? null, ...(b.at === undefined ? {} : { at: b.at }) };
    });
    if (new Set(team.map((b) => b.pairId)).size !== 3) fail(`${where} has the same pair twice.`);
    const g = a.gear as { name?: unknown; slots?: unknown } | undefined, gear = g && typeof g === "object" ? { name: typeof g.name === "string" && g.name.trim() ? g.name.trim() : "Own gear", slots: normalizeGearSlots(g.slots) } : null;
    if (g !== undefined && !(gear && GEAR_SLOTS.some((s) => gear.slots[s]))) fail(`the gear of ${where} has no pieces that can be read.`);
    const moves: FileMove[] = typeof a.moves === "string" ? splitMoves(a.moves) : Array.isArray(a.moves) ? a.moves : [];
    if (!moves.length) fail(`${where} has no moves.`);
    for (const m of moves) if (typeof m !== "string" && !(m && typeof m.actorId === "string" && typeof m.actionId === "string")) fail(`a move of ${where} is neither text nor has actorId and actionId.`);
    return { name: nameOf(a.name ?? (several ? null : name), where), tickets: tickets as TicketCount, cheer: a.cheer === true, notes: typeof a.notes === "string" ? a.notes : "", setup: (a.setup ?? {}) as EnemySetupState, team, ...(gear ? { gear } : {}), moves };
  });
  return { name, ...(dc ? { dc } : {}), leader: String(f.leader), circuit: dc ? DC_CIRCUIT : f.circuit as number, tried: f.tried === true, folder: typeof f.folder === "string" && f.folder.trim() ? f.folder.trim() : null, attacks };
}

type Session = Awaited<ReturnType<typeof openAttacks>>["attacks"][number]["session"];
const same = (text: string) => text.toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();
/** After the move that puts it up: no damage of that attack counts the weather (EnemySetupState.weatherOff). */
const WEARS_OFF = /\blet the [^;()]+ wear off\b/i;
/** What the copied text says about a move that is worked out again here. */
const WORKED_OUT = new RegExp(`${WEARS_OFF.source}|\\bMP trick\\b`, "i");
/** "Red Original on left (9 SMUN; lucky: MP; note: slow)" without what's in the last brackets, unless they belong to a trainer move. */
function readMove(text: string) {
  let move = text.trim(), lucky: string[] = [], note = "";
  for (let end = move.match(/\s*\(([^()]*)\)$/); end && (WORKED_OUT.test(end[1]!) || !/\bTM$/i.test(move.slice(0, end.index))); end = move.match(/\s*\(([^()]*)\)$/)) {
    for (const part of end[1]!.split(";").map((p) => p.trim())) {
      const own = part.match(/^(lucky|note):\s*(.+)$/i);
      if (own?.[1]!.toLowerCase() === "lucky") lucky = [...lucky, own[2]!];
      else if (own) note = own[2]!;
      else if (WORKED_OUT.test(part)) continue;
      // The copied text says how many Moves Up Next a hit uses. That is worked out again.
      else if (!/^\d+ (SMUN|PMUN|SyMUN)(, \d+ (SMUN|PMUN|SyMUN))*$/i.test(part)) throw new Error(`"${text}": can't read "(${part})". Use "lucky: ..." or "note: ...".`);
    }
    move = move.slice(0, end.index);
  }
  return { move, lucky, note };
}

function stepFor(session: Session, given: FileMove, nameOf: (pairId: string) => string): { step: ActionStep; lucky: string[] } {
  const base = { kind: "action" as const, note: "", observed: null, selected: [], targetId: session.enemies[0]!.id, durationSeconds: 6.5 };
  if (typeof given !== "string") {
    const action = session.actions.find((a) => a.id === given.actionId && a.actorPairId === given.actorId);
    if (!action) throw new Error(`${given.label ?? given.actionId}: the team doesn't have this move.`);
    return { step: { ...base, label: action.label, ...given, kind: "action" }, lucky: [] };
  }
  const { move, lucky, note } = readMove(given), names = moveNames(session, nameOf);
  const all = session.actions.map((a) => ({ action: a, ...names.move({ actorId: a.actorPairId, actionId: a.id, label: a.label }) }));
  // "Red ... ... ...!" is a move too, so what was typed counts before its letters do.
  const search = (typed: string) => {
    const want = same(typed), raw = typed.trim().toLowerCase();
    for (const fits of [(t: string) => t.toLowerCase() === raw, (t: string) => same(t) === want, (t: string) => same(t).startsWith(want)]) {
      const hits = all.filter((a) => fits(a.text) || fits(a.long));
      if (hits.length) return hits;
    }
    return [];
  };
  let found = search(move), target = base.targetId;
  const side = move.match(/^(.+) on ([^()]+)$/i), aimed = side && session.enemies.find((e) => [same(e.label), same(e.label).replace(/ side$/, "")].includes(same(side[2]!)));
  if (!found.length && aimed) { found = search(side[1]!); target = aimed.id; }
  if (found.length !== 1) throw new Error(`"${given}" ${found.length ? `could be ${found.map((a) => a.text).join(" or ")}` : `isn't a move of this team. Moves: ${[...new Set(all.map((a) => a.text))].join("; ")}`}.`);
  const { action } = found[0]!;
  return { step: { ...base, label: action.label, actorId: action.actorPairId, actionId: action.id, note, targetId: target }, lucky };
}

export interface SaveSources { exported: ChallengeExport; access: BuildAccess; catalog: PairCatalog; templates: readonly TeamTemplate[] }
/** Without a sign-in: full investment and the gym's default gear, but none of the gym's own builds. */
export function plainSources(kit: BattleKit, exported: ChallengeExport): SaveSources {
  const pairs = kit.index.flatMap((p): [string, CatalogPair][] => (p.trackerPairId ? [[p.trackerPairId, { pairId: p.trackerPairId, label: p.displayName, type: gearTypeName(p.typeId), trainerName: p.displayName.replace(/\s+/g, " ").split(" & ")[0], trainerAlt: "" } as unknown as CatalogPair]] : []));
  return { exported, templates: [], catalog: { byId: new Map(pairs), totalPairs: pairs.length } as PairCatalog,
    access: { builds: [], gearSets: [], teamGear: [], memberIds: new Map(), mySlug: null, gearError: "" } as unknown as BuildAccess };
}

export interface CheckedRotation { slot: number; recipes: RotationRecipe[]; /** What the site will show. */ lines: string[]; warnings: string[]; /** It can't be saved like this. */ problems: string[] }

export function leaderSlot({ leaders }: Pick<ChallengeExport, "leaders">, ref: string): number {
  const hits = leaders.filter((l) => String(l.slot) === ref || same(l.weaknessType ?? "") === same(ref) || same(l.name) === same(ref));
  if (hits.length !== 1) throw new Error(`Leader "${ref}" ${hits.length ? "is ambiguous" : "not found"}. Leaders: ${leaders.map((l) => `${l.slot} ${l.name} (${l.weaknessType})`).join(", ")}`);
  return hits[0]!.slot;
}

const luckLine = (outcome: StageOutcome, luck: readonly string[]) => { const note = luckNote(outcome); return note && `${note}: ${luck.join("; ")}`; };

/** Plays the file's attacks one after the other, then once more from the rows as the site reads them. */
export async function checkRotation(kit: BattleKit, file: RotationFile, sources: SaveSources): Promise<CheckedRotation> {
  const { access, catalog, templates } = sources, exported = file.dc ? DAMAGE_CHALLENGE_EXPORT : sources.exported, { circuit } = file, slot = leaderSlot(exported, file.leader), leader = exported.leaders.find((l) => l.slot === slot)!, shared = file.dc ? dcShared(file.name, leader.weaknessType!, file.attacks[0]!.notes) : null;
  const context: MaxContext = { battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: leader.weaknessType ?? "", access, catalog, cheer: false };
  const nameOf = (id: string) => catalog.byId.get(id)?.trainerName ?? id, several = file.attacks.length > 1;
  const recipes: RotationRecipe[] = [], lines: string[] = [], warnings: string[] = [], problems: string[] = [];
  let after: Session | null = null;
  for (const [i, attack] of file.attacks.entries()) {
    const where = several ? `Attack ${i + 1}: ` : "", enemySetup: EnemySetupState = { ...attack.setup, ...(attack.cheer ? { cheer: true } : {}),
      ...(attack.moves.some((m) => typeof m === "string" && WEARS_OFF.test(m)) ? { weatherOff: true as const } : {}) };
    for (const b of attack.team) if (!catalog.byId.has(b.pairId)) throw new Error(`${where}no pair with the id ${b.pairId}.`);
    const open = async (steps: RotationStep[]) => {
      const recipe: NextAttack = { steps, builds: attack.team, ...(attack.gear ? { gear: attack.gear } : {}), enemySetup, tickets: attack.tickets, teamId: null };
      return (await openAttacks([attackRun({ recipe, shared: null, team: null }, circuit)], { ...context, after }, kit)).attacks[0]!;
    };
    const { session: start, details, followsGym } = await open([]), steps: ActionStep[] = [];
    for (const [at, given] of attack.moves.entries()) {
      const { step, lucky } = stepFor(start, given, nameOf);
      steps.push(step);
      const played = replayRotation(kit.engine, start, steps), last = played.steps.at(-1)!;
      const title = `${where}move ${at + 1}, ${moveNames(start, nameOf).move(step).text}`;
      if (last.status === "skipped" && !last.over) problems.push(`${title}: ${last.notes.join(" ")}${/no uses remaining/.test(last.notes.join()) ? ' If an MP comes back by chance, write "(lucky: MP)" after the move that does it.' : ""}`);
      for (const want of lucky) {
        const hits = last.turn === null ? [] : chancesOf(kit.engine, played.session, last.turn).filter((c) => !c.on && same(c.text).includes(same(want)));
        if (hits.length === 1) step.selected = [...step.selected, hits[0]!.id];
        else problems.push(`${title}: "lucky: ${want}" fits ${hits.length || "no"} effects. ${last.turn === null ? "The move isn't played." : `By chance: ${chancesOf(kit.engine, played.session, last.turn).map((c) => c.text).join("; ") || "nothing"}`}`);
      }
      if (last.waited > 0) warnings.push(`${title}: waits for ${last.waited} gauge.`);
    }
    warnings.push(...(details?.gridProblems ?? []).map((p) => where + p));
    for (const { pairId, gridCellIds } of attack.team) if (!gridCellIds.length) warnings.push(`${where}${nameOf(pairId)} has no grid here, so it follows the gym's build${followsGym?.[pairId] ? "" : ", and none is known here"}.`);
    recipes.push(readRecipe(JSON.parse(JSON.stringify({ enemySetup: several ? {} : enemySetup, steps, builds: attack.team, ...(attack.gear ? { gear: attack.gear } : {}), found: !file.tried, line: null, ...(shared ? { shared } : {}) })))!);
    const whole = await open(steps);
    lines.push(`${several ? `${i + 1}. ` : ""}${attack.name} (${attack.tickets} ${attack.tickets === 1 ? "ticket" : "tickets"}${attack.cheer ? ", with a cheer" : ""})`, rotationText({ kit, session: whole.session, played: steps, rows: null }, nameOf), "");
    after = whole.session;
  }
  const ids = file.attacks.map((_, i) => `new-${i + 1}`), challenge = { id: exported.challenge.id, leaders: exported.leaders.map((l) => ({ slotNumber: l.slot, leaderName: l.name, weaknessType: l.weaknessType ?? "" })) } as unknown as GymChallenge;
  const saved = file.attacks.map((a, i): SavedSimulation => ({ id: ids[i]!, challengeId: file.dc ? null : challenge.id, leaderSlot: file.dc ? null : slot, circuit, teamId: null, memberId: null, pairIds: a.team.map((b) => b.pairId), tickets: a.tickets, name: a.name, perEnemy: [], totalMax: 0,
    battlePlannerCommit: null, dataVersion: STEPS_ONLY, guestId: null, guestName: null, createdBy: "", createdAt: new Date(0).toISOString(), recipe: recipes[i]! }));
  const entries = file.dc ? dcEntries(saved, [...templates]) : rotationsForLeader(challenge, slot, [...templates], saved);
  if (several) {
    const ready = await readyChain(readAttempts(JSON.parse(JSON.stringify(attemptsFor(file, ids)))), { exported, challenge, options: rotationOptions(entries), templates, access, catalog, members: [] }, { slot, circuit, players: false });
    const { steps, health, outcome, luck } = await playChain(kit, ready);
    steps.forEach((s, i) => {
      if (s.over) warnings.push(`Attack ${i + 1} isn't needed: the stage falls before it.`);
      if (s.open) problems.push(`Attack ${i + 1}: ${s.notes.join(". ")}`);
      else warnings.push(...s.notes.filter((n) => !/ possible$/.test(n)).map((n) => `Attack ${i + 1}: ${n}`));
    });
    lines.push(`${outcomeText(outcome, steps.length)}.`, luckLine(outcome, luck), health.every((e) => e.down) ? "" : leftText(health));
  } else {
    const run = await playAtMax(entries.flatMap((e) => e.runs).find((r) => r.saved.id === ids[0])!, context, kit), attack = file.attacks[0]!, { outcome, luck } = outcomeOf(kit, [{ session: run.session, plan: run.played, tickets: attack.tickets, enemySetup: run.enemySetup }], fieldIn(exported, slot, circuit));
    if (file.dc) lines.push(`${formatDamage(run.total)} in all.`, luckLine(outcome, luck));
    else lines.push(`${outcomeText(outcome, 1)}.`, luckLine(outcome, luck), run.health.every((e) => e.down) ? "" : leftText(run.health));
  }
  return { slot, recipes, warnings: [...new Set(warnings)], problems, lines: lines.filter((l, i) => l || lines[i - 1]) };
}

/* ---------- rows ---------- */
/** Marks a row that holds the steps and builds, but not the battle (src/lib/rotation-record.ts). */
export const STEPS_ONLY = "steps only";
/** Where the row's battle would be. */
export const referenceOf = (recipe: RotationRecipe) => ({ app: "GVGPlanner", schemaVersion: 2, gvgplanner: recipe });
/** The attacks of a rotation with several, pointing to their rows. */
export const attemptsFor = (file: RotationFile, ids: readonly string[]): BattleAttempt[] => file.attacks.map((a, i) => ({
  id: crypto.randomUUID(), memberId: "", purpose: "attack", tickets: a.tickets, day: null, team: a.team.map((b) => b.pairId), notes: a.notes,
  play: { rotation: `saved:${ids[i]}`, version: ids[i]!, cheer: a.cheer, part: true },
}));
/** Its name in a folder. */
export const folderKey = (ids: readonly string[], chainId: string | null) => (chainId ? chainKey(chainId) : `saved:${ids[0]}`);

const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const json = (value: unknown) => `${text(JSON.stringify(value))}::jsonb`;
/**
 * One statement that saves it, for a session that reaches the database but has no sign-in for this tool. It saves everything or
 * nothing, and nothing when the name is taken or the folder doesn't exist. Its one row says which.
 */
export function insertSql(file: RotationFile, { slot, recipes }: Pick<CheckedRotation, "slot" | "recipes">, { challengeId, by, ids, chainId }: { challengeId: string; by: string; ids: readonly string[]; chainId: string }): string {
  for (const id of [challengeId, by, ...ids, chainId]) if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error(`"${id}" isn't an id.`);
  const several = file.attacks.length > 1, names = [...new Set([file.name, ...file.attacks.map((a) => a.name)])].map(text).join(", ");
  const rows = file.attacks.map((a, i) => `    (${text(ids[i]!)}::uuid, array[${a.team.map((b) => text(b.pairId)).join(", ")}], ${a.tickets}, ${text(a.name)}, ${json(referenceOf(recipes[i]!))})`);
  return `with ok as (
  select c.id, c.gym_id from public.gym_challenges c where c.id = ${text(challengeId)}
    and exists (select 1 from public.gym_members m where m.gym_id = c.gym_id and m.profile_id = ${text(by)})
    and not exists (select 1 from public.gym_battle_simulations s where ${file.dc ? "s.gym_id = c.gym_id and s.challenge_id is null" : "s.challenge_id = c.id"} and s.name in (${names}))
    and not exists (select 1 from public.gym_attack_chains a where a.challenge_id = c.id and a.name in (${names}))${file.folder ? `
    and exists (select 1 from public.gym_rotation_folders f where f.gym_id = c.gym_id and lower(f.name) = lower(${text(file.folder)}))` : ""}
), sims as (
  insert into public.gym_battle_simulations (id, gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, per_enemy, total_max, data_version, created_by)
  select r.id, ok.gym_id, ${file.dc ? "null::uuid, null::integer" : `ok.id, ${slot}`}, ${file.circuit}, r.pairs, r.tickets, r.name, r.reference, '[]'::jsonb, 0, ${text(STEPS_ONLY)}, ${text(by)}::uuid from ok, (values
${rows.join(",\n")}
  ) r (id, pairs, tickets, name, reference)
  returning id
)${several ? `, chain as (
  insert into public.gym_attack_chains (id, gym_id, challenge_id, leader_slot, circuit, name, attempts, created_by)
  select ${text(chainId)}::uuid, ok.gym_id, ok.id, ${slot}, ${file.circuit}, ${text(file.name)}, ${json(attemptsFor(file, ids))}, ${text(by)}::uuid from ok
  returning id
)` : ""}${file.folder ? `, filed as (
  insert into public.gym_rotation_folder_entries (folder_id, rotation)
  select f.id, ${text(folderKey(ids, several ? chainId : null))} from ok join public.gym_rotation_folders f on f.gym_id = ok.gym_id and lower(f.name) = lower(${text(file.folder)})
  returning rotation
)` : ""}
select case when exists (select 1 from ok) then 'saved' else 'NOT SAVED: the name is taken, or the Gym Battle, the profile${file.folder ? " or the folder" : ""} is not there' end as result,
  (select array_agg(id) from sims) as attacks${several ? ", (select id from chain) as rotation" : ""};
`;
}
