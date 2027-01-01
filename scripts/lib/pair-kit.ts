// What a pair can do, as text, from the battle data on disk (`kit` in scripts/gvg-agent.ts). Without the engine and without a sign-in.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gearTypeName } from "../../shared/gear-sets.mjs";

interface Move { id: number; name: string; description: string; category: string; typeId: number; target: string; gauge: number; basePower: number; accuracy: number; uses: number }
export interface KitPair {
  trackerPairId: string; displayName: string; typeId: number; roleId: number; exRoleId: number | null; exAvailable: boolean;
  moves: Move[]; syncMove: Move | null; passiveSkillIds: number[]; teamSkills: { theme: string }[];
  forms?: { name: string; passiveSkillIds: number[] }[];
  inBattleMoves?: { move: Move; replaces: number | null }[];
  learnableMoves?: Move[];
  maxMoves?: Move[];
  superawakening?: { passiveSkillIds: number[] };
  luckyCookies?: { id: number; name: string; cookie: string }[];
  grid: { cellId: number; abilityId: string; energyCost: number; requiredMoveLevel: number }[];
}
interface Passive { id: number; name: string; description: string; childIds: number[]; mechanics: { kind: string }[] }
type GridMechanic = { kind: string; stat?: string; value?: number; moveId?: number; passiveSkillId?: number };
export interface KitTexts { passives: Map<number, Passive>; grid: Map<string, GridMechanic>; moveNames: Record<string, string> }

const ROLES = ["Strike (physical)", "Strike (special)", "Support", "Tech", "Sprint", "Field", "Multi"];
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\d|]+/gu, " ").trim();
const line = (text: string) => text.replace(/\s+/g, " ").trim();

/** One pair by its id, or by words of its name. */
export function findPair<T extends { trackerPairId: string; displayName: string }>(index: readonly T[], ref: string): T {
  if (!ref.trim()) throw new Error("Usage: kit <pair id | search>");
  const exact = index.filter((p) => p.trackerPairId === ref.trim());
  const words = plain(ref).split(" "), hits = exact.length ? exact : index.filter((p) => words.every((w) => plain(p.displayName).includes(w)));
  if (hits.length === 1) return hits[0]!;
  const list = hits.slice(0, 25).map((p) => `  ${p.trackerPairId}  ${line(p.displayName)}`).join("\n");
  throw new Error(hits.length ? `"${ref}" fits ${hits.length} pairs. Use an id:\n${list}` : `No pair called "${ref}".`);
}

export async function pairFromBattleData(ref: string, dir: string): Promise<{ pair: KitPair; texts: KitTexts }> {
  const json = async (file: string) => {
    try { return JSON.parse(await readFile(path.join(dir, file), "utf8")); }
    catch { throw new Error(`Battle data ${file} is missing. Run npm.cmd run battle:data (it needs a BattlePlanner checkout).`); }
  };
  const [index, raw] = await Promise.all([json("index.json"), json("mechanics.json")]);
  const { id } = findPair(index as { id: string; trackerPairId: string; displayName: string }[], ref);
  return { pair: await json(`pairs/${id}.json`), texts: {
    passives: new Map((raw.passives as Passive[]).map((p) => [p.id, p])),
    grid: new Map((raw.gridAbilities as { abilityId: string; mechanic: GridMechanic }[]).map((g) => [g.abilityId, g.mechanic])), moveNames: raw.moveNames ?? {} } };
}

const moveText = (m: Move) => `  ${m.name} (${m.id}): ${[m.basePower ? `${gearTypeName(m.typeId)} ${m.category.toLowerCase()}, power ${m.basePower}` : m.category.toLowerCase(),
  m.gauge ? `${m.gauge} gauge` : "", m.uses ? `${m.uses} MP` : "", m.target].filter(Boolean).join(", ")}\n      ${line(m.description)}`;

export function kitText(pair: KitPair, texts: KitTexts, { grid = false } = {}): string {
  const passive = (id: number, indent = "  "): string => {
    const p = texts.passives.get(id);
    if (!p) return `${indent}${id}: not in the battle data`;
    // A passive made of others says everything in their texts.
    const unread = p.mechanics.some((m) => m.kind === "unsupported") ? " [the engine can't read all of it]" : "";
    return [`${indent}${p.name} (${id})${unread}`, `${indent}    ${line(p.description)}`, ...(p.childIds ?? []).filter((c) => c !== id && texts.passives.has(c)).map((c) => passive(c, `${indent}  `))].join("\n");
  };
  const cell = (abilityId: string): string => {
    const m = texts.grid.get(abilityId);
    if (!m) return abilityId;
    if (m.passiveSkillId) { const p = texts.passives.get(m.passiveSkillId); return p ? `${p.name}: ${line(p.description)}` : `Passive ${m.passiveSkillId}`; }
    if (m.moveId) return `${[...pair.moves, ...(pair.maxMoves ?? []), pair.syncMove].find((x) => x?.id === m.moveId)?.name ?? texts.moveNames[m.moveId] ?? "Move"} ${m.kind === "move-accuracy-add" ? "accuracy " : ""}+${m.value}`;
    return m.stat ? `${m.stat} +${m.value}` : m.kind.replaceAll("-", " ");
  };
  const base = new Set(pair.passiveSkillIds), section = (title: string, rows: readonly string[]) => (rows.length ? ["", title, ...rows] : []);
  return [
    `${line(pair.displayName)} (${pair.trackerPairId})`,
    `${gearTypeName(pair.typeId)} · ${ROLES[pair.roleId] ?? `role ${pair.roleId}`}${pair.exAvailable ? ` · EX${pair.exRoleId === null ? "" : `, EX role ${ROLES[pair.exRoleId] ?? pair.exRoleId}`}` : " · no EX"} · ${pair.teamSkills.map((t) => t.theme).join(", ")}`,
    ...section("MOVES", pair.moves.map(moveText)),
    ...section("MOVES THAT TAKE A PLACE IN BATTLE", (pair.inBattleMoves ?? []).map(({ move, replaces }) => `${moveText(move)}${replaces ? `\n      Replaces ${pair.moves.find((m) => m.id === replaces)?.name ?? replaces}.` : ""}`)),
    ...section("MOVES FROM THE GRID", (pair.learnableMoves ?? []).map(moveText)),
    ...section("MAX MOVES (one per battle in all)", (pair.maxMoves ?? []).map(moveText)),
    ...section("SYNC MOVE", pair.syncMove ? [moveText(pair.syncMove)] : []),
    ...section("PASSIVES", pair.passiveSkillIds.map((id) => passive(id))),
    ...(pair.forms ?? []).flatMap((f) => { const own = f.passiveSkillIds.filter((id) => !base.has(id)); return section(`PASSIVES OF ${line(f.name)}`, own.map((id) => passive(id))); }),
    ...section("SUPERAWAKENING", (pair.superawakening?.passiveSkillIds ?? []).map((id) => passive(id))),
    ...section("LUCKY SKILLS (own and tower)", (pair.luckyCookies ?? []).map((l) => `  ${l.id}  ${l.name} (${l.cookie})`)),
    ...(grid ? section("GRID (cell id, energy, move level)", pair.grid.map((c) => `  ${c.cellId}  ${String(c.energyCost).padStart(2)}  ${c.requiredMoveLevel}  ${cell(c.abilityId)}`)) : []),
  ].join("\n");
}
