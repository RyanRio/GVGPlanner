// Damage of a pair's sync move (or each of its attack moves) once everything is prepared: the best field, circles, statuses and stat changes its own
// team can set up, on top of a stated baseline (sync buffs, Sync Move ↑ Next, type rebuff, gear). See docs/IDEAL-DAMAGE.md.
//
// Numbers come from BattlePlanner's engine, passed in as `kit`; this file only decides which conditions a team can reach, from the
// game's own move and passive texts. Pure: no files, no network, no Discord.
import { connectedCells } from "./sync-grid.mjs";

/** The most one hit can do in the game; higher results are cut to this. */
export const DAMAGE_CAP = 9_999_999;
/** Gym bosses: Def and Sp. Def 83, and Trained Body 5 / Trained Mind 5 undo half of a lowered stat (docs of the clear check). */
export const BOSS = { defense: 83, specialDefense: 83, undone: 0.5 };
/** The baseline Ryan described (2026-12-23) for a prepared sync, with the investment of the Sabi calculation Ryan checks against. */
export const DEFAULT_SETUP = Object.freeze({ syncBuffs: 5, next: 10, rebuff: 2, gear: 20, gearStat: 100, cheer: 0, awakening: 5, attack: "sync" });
/** The lucky skill everyone gets, Super Powered 3 (moves and sync +30%): critical hits are assumed anyway, and no other lucky skill adds damage. */
const LUCKY_SKILL_ID = 13016403;
export const SETUP_LIMITS = Object.freeze({ syncBuffs: [0, 30], next: [0, 10], rebuff: [0, 3], gear: [0, 50], gearStat: [0, 300], cheer: [0, 100], awakening: [0, 5] });
/** Usual teams for syncs, by SyncPairsTracker id: Sabi's is Ryan's, Kieran's is the best the search finds. Every other pair gets its own search. */
export const KNOWN_TEAMS = Object.freeze({
  "247|0464": ["084|0025|2", "201|0984"], // Sabi & Rhyperior: Red (1996), Rika & Great Tusk (EX Ground Zone)
  "234|1019|2": ["165|0101", "149|0818"], // Arc Suit Kieran & Hydrapple: Sygna Suit Ball Guy (EX Grassy Terrain), Bede & Inteleon (Supereffective ↑ Next)
});

const TYPES = ["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground", "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"];
const typeId = (name) => TYPES.indexOf(name) + 1;
export const typeName = (id) => TYPES[id - 1] ?? "?";
const TERRAINS = { Grassy: 5, Electric: 4, Psychic: 11 };
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const STATUSES = ["badly poisoned", "poisoned", "burned", "paralyzed", "asleep", "frozen"];
const FIELD_ROLE = 5;

/* ---------------- What a team can set up ---------------- */

const EMPTY_EFFECTS = () => ({ fields: [], circles: [], breaks: [], statuses: [], interference: [], lowered: [], damageFields: [], rebuffs: {}, superEffectiveNext: "" });

/**
 * The battle conditions one text sets. Each sentence counts once, and only when it states an effect ("Turns the field of play's zone into …"),
 * never when it only mentions one ("when the zone is …"). `later` marks effects that need the user's own sync move first; `next` says who gets
 * Supereffective ↑ Next. Max moves and effects on fainting are left out: Gym Battles have no max moves and the team is alive.
 */
export function effectsInText(text) {
  const now = EMPTY_EFFECTS(), later = EMPTY_EFFECTS();
  let listAfterSync = false;
  for (const raw of String(text ?? "").replace(/\s+/g, " ").replace(/’/g, "'").replace(/\([^()]*powers up[^()]*\)/gi, "").split(/(?<=[.:])\s+/)) {
    const s = raw.trim();
    const afterSync = /sync move is used|(?:using|uses) (?:its|the user's|their) sync move/i.test(s);
    if (/Grants all of the following effects/i.test(s)) { listAfterSync = afterSync; continue; }
    if (/max move|\bfaints?\b|fainting|Activation Condition|Deactivation/i.test(s)) continue;
    const out = afterSync || listAfterSync ? later : now;
    const ground = /^(?:.*?: )?Turns the field of play's (?:zone|terrain) into (?:an? )?(EX )?(\w+) (Zone|Terrain)/.exec(s);
    if (ground) {
      const type = ground[3] === "Terrain" ? TERRAINS[ground[2]] : typeId(ground[2]);
      if (type) out.fields.push({ kind: ground[3].toLowerCase(), typeId: type, ex: Boolean(ground[1]) });
    }
    const weather = /\bMakes the weather (EX )?(sunny|rainy)|\bCauses an? (EX )?(sandstorm|hailstorm)/.exec(s);
    if (weather) out.fields.push({ kind: "weather", weather: { sunny: "sun", rainy: "rain", sandstorm: "sandstorm", hailstorm: "hail" }[weather[2] ?? weather[4]], ex: Boolean(weather[1] ?? weather[3]) });
    if (/\bApplies [^.]*to the allied field of play/.test(s)) for (const m of s.split("to the allied field of play")[0].matchAll(/(\w+ Circle \((?:Physical|Special|Defensive)\))/g)) out.circles.push(m[1]);
    const brk = /\bApplies the (Physical|Special) Move Break effect/.exec(s);
    if (brk) out.breaks.push(brk[1].toLowerCase());
    const damageField = /\bApplies (?:the )?(\w+ Damage Field)(?: effect)? to the opponents?'?s?'? field/.exec(s);
    if (damageField) out.damageFields.push(damageField[1]);
    const rebuff = /\b[Ll]owers the (?:target's )?(\w+) Type Rebuff(?: of all opposing sync pairs)? by (\w+)/.exec(s);
    if (rebuff && typeId(rebuff[1])) out.rebuffs[typeId(rebuff[1])] = (out.rebuffs[typeId(rebuff[1])] ?? 0) + (NUMBERS[rebuff[2]] ?? 0);
    if (/\b(?:[Ll]eaves|leaving) (?:the target|all opposing)|\b(?:[Mm]akes|making) the target/.test(s)) {
      const status = STATUSES.find((x) => new RegExp(`\\b${x}\\b`).test(s)) ?? (/fall asleep/.test(s) ? "asleep" : null);
      // "when … against a poisoned opponent" is a condition, not the effect.
      const effect = s.split(/ when | while /)[0];
      if (status && (effect.includes(status) || (status === "asleep" && effect.includes("fall asleep")))) out.statuses.push(status);
      if (/confused/.test(effect)) out.interference.push("confused");
      if (/trapped/.test(effect)) out.interference.push("trapped");
      if (/flinch/.test(effect)) out.interference.push("flinching");
      if (/restrained/.test(effect)) out.interference.push("restrained");
    }
    if (/\bLowers (?:the target|the .* of all opposing|one of the target)/.test(s))
      for (const [word, key] of [["Attack", "attackRank"], ["Sp. Atk", "specialAttackRank"], ["Speed", "speedRank"], ["accuracy", "accuracyRank"], ["evasiveness", "evasivenessRank"]])
        if (s.split(/ when | the first time /)[0].includes(word)) out.lowered.push(key);
    const next = /Supereffective ↑ Next effect to (the user|it|all allied sync pairs|an ally)/.exec(s);
    if (next) out.superEffectiveNext = next[1] === "all allied sync pairs" || next[1] === "an ally" ? "allies" : out.superEffectiveNext || "self";
  }
  return { now, later };
}

/** A build's passives as [id, the one move it is for]; null = for every move. A grid cell can hold a passive for one move ("I Better Go!: 1st Move: Restore MP 1"). */
const passivesOf = (build, kit) => {
  const cells = new Map(build.pair.grid.map((c) => [c.cellId, c.abilityId]));
  const grid = [...connectedCells(build.pair, build.selectedGridCellIds, build.moveLevel), ...build.selectedGridCellIds];
  return [...[...build.pair.passiveSkillIds, ...(build.superawakeningLevel === 5 ? build.pair.superawakening?.passiveSkillIds ?? [] : [])].map((id) => [id, null]),
    ...[...new Set(grid)].map((id) => kit.mechanics.gridAbilities.get(cells.get(id))).filter((m) => m?.passiveSkillId).map((m) => [m.passiveSkillId, m.moveId ?? null])];
};
const passiveIds = (build, kit) => passivesOf(build, kit).map(([id]) => id);

/** Everything a build can set up, with the text it comes from. Partners have synced already (that is where the sync buffs come from). */
function buildEffects(build, kit, { focal, afterFirstSync }) {
  const out = [];
  const add = (text, from) => {
    kit.textCache ??= new Map();
    if (!kit.textCache.has(text)) kit.textCache.set(text, effectsInText(text));
    const { now, later } = kit.textCache.get(text);
    out.push({ ...now, from });
    if (!focal || afterFirstSync) out.push({ ...later, from });
  };
  const { before, after } = battleForms(kit, build.pair), synced = !focal || afterFirstSync;
  const forms = (synced ? [...before, ...after] : before).map((f) => f.name).filter(Boolean);
  const gained = (build.pair.inBattleMoves ?? []).filter((x) => x.forms === null || x.forms.some((f) => forms.includes(f))).map((x) => x.move);
  // What the sync move itself does happens after its damage.
  for (const move of [...build.pair.moves, ...(build.pair.syncMove ? [build.pair.syncMove] : []), ...gained]) if (synced || (move !== build.pair.syncMove && move.group !== "Sync")) add(move.description, move.name);
  const formPassives = (build.pair.forms ?? []).filter((f) => forms.includes(f.name)).flatMap((f) => f.passiveSkillIds);
  for (const id of new Set([...passiveIds(build, kit), ...formPassives])) { const text = kit.passiveTexts.get(id); if (text) add(text.description, text.name); }
  return out;
}

const fieldLabel = (f) => (f.kind === "weather" ? `${f.ex ? "EX " : ""}${{ sun: "Sun", rain: "Rain", sandstorm: "Sandstorm", hail: "Hail" }[f.weather]}`
  : f.kind === "terrain" ? `${f.ex ? "EX " : ""}${Object.keys(TERRAINS).find((k) => TERRAINS[k] === f.typeId)} Terrain` : `${f.ex ? "EX " : ""}${typeName(f.typeId)} Zone`);
/** The field a Field-role EX sets before the first sync move: the plain weather, terrain or zone of the sync's type. */
const roleField = (type) => (type === 2 ? { kind: "weather", weather: "sun", ex: false } : type === 3 ? { kind: "weather", weather: "rain", ex: false }
  : Object.values(TERRAINS).includes(type) ? { kind: "terrain", typeId: type, ex: false } : { kind: "zone", typeId: type, ex: false });

/** The conditions a team reaches together: `builds[0]` attacks. */
export function teamConditions(builds, kit, { afterFirstSync = false } = {}) {
  const fields = new Map(), circles = new Map(), statuses = new Set(), interference = new Set(), lowered = new Set(), breaks = new Set(), damageFields = new Set(), rebuffs = {};
  let superEffectiveNext = null;
  builds.forEach((build, index) => {
    const by = build.pair.displayName;
    const field = (f) => { const label = fieldLabel(f); if (!fields.has(label)) fields.set(label, { ...f, label, by }); };
    for (const e of buildEffects(build, kit, { focal: index === 0, afterFirstSync })) {
      e.fields.forEach(field);
      for (const c of e.circles) if (!circles.has(c)) circles.set(c, by);
      e.statuses.forEach((x) => statuses.add(x)); e.interference.forEach((x) => interference.add(x)); e.lowered.forEach((x) => lowered.add(x));
      e.breaks.forEach((x) => breaks.add(x)); e.damageFields.forEach((x) => damageFields.add(x));
      for (const [type, ranks] of Object.entries(e.rebuffs)) rebuffs[type] = (rebuffs[type] ?? 0) + ranks;
      if (e.superEffectiveNext === "allies" || (index === 0 && e.superEffectiveNext === "self")) superEffectiveNext ??= by;
    }
    if (build.pair.syncMove && (build.pair.roleId === FIELD_ROLE || build.pair.exRoleId === FIELD_ROLE) && build.isEx) field(roleField(build.pair.syncMove.typeId));
    // Multi-role EX (Arc Suits): the first sync move lowers its type's rebuff by one, after its own damage.
    if (build.pair.roleId === 6 && build.isEx && build.pair.syncMove && (index > 0 || afterFirstSync)) rebuffs[build.pair.syncMove.typeId] = (rebuffs[build.pair.syncMove.typeId] ?? 0) + 1;
  });
  return { fields: [...fields.values()], circles, statuses: [...statuses], interference: [...interference], lowered: [...lowered], breaks: [...breaks], damageFields: [...damageFields], rebuffs, superEffectiveNext };
}

/* ---------------- One attack ---------------- */

export const maxedBuild = (pair, setup = DEFAULT_SETUP) => ({
  pair, level: 200, potential: 20, moveLevel: 5, superawakeningLevel: pair.superawakening ? setup.awakening : 0, selectedGridCellIds: [],
  isEx: pair.exAvailable, exRoleUnlocked: pair.exAvailable && pair.exRoleId !== null,
  luckySkillId: LUCKY_SKILL_ID,
  gear: { attack: setup.gearStat, specialAttack: setup.gearStat, moveDamagePercent: setup.gear, syncDamagePercent: setup.gear },
});

/** When a move can be used, from its Activation Condition: `before` and `after` the pair's own first sync move. No max moves in Gym Battles. */
export function moveTiming(move) {
  const condition = /Activation Condition: (.*?)(?:Deactivation Condition|$)/.exec(String(move.description ?? "").replace(/\s+/g, " "))?.[1] ?? "";
  const mega = /\bthe user's (?!Attack|Sp\.)[^.]* (has not Mega Evolved|Mega Evolves)/.exec(condition.replace(/’/g, "'"))?.[1];
  return {
    usable: !/uses a max move/.test(condition),
    before: !/When the user uses (?:a|its) sync move/.test(condition) && mega !== "Mega Evolves",
    after: mega !== "has not Mega Evolved",
  };
}
const isDamaging = (move) => move && (move.category === "Physical" || move.category === "Special") && move.basePower > 0;
/** The attacks a pair starts a battle with; battleAttacks has those of its forms too. */
export const attacksOf = (pair, attack) => (attack === "move" ? pair.moves.filter((m) => isDamaging(m) && !/max/i.test(m.group) && moveTiming(m).usable) : isDamaging(pair.syncMove) ? [pair.syncMove] : []);
/* ---------------- Forms ---------------- */

const STELLAR = 99;
const teraTypeId = (name) => (name === "Stellar" ? STELLAR : typeId(name));
const START = { name: null, tera: null };

/**
 * The forms a pair fights in: `before` and `after` its own first sync move, each a list of { name, tera } to choose from (usually one; Deoxys can pick).
 * name = null: the form it is listed in. Taken from the engine's rules: Sync Terastallizing or changing form on entry or with the first sync move, and
 * Mega Evolving with the sync move. Moves that change form ("Change into Attack Forme") are read from their text.
 */
export function battleForms(kit, pair) {
  if (!pair.forms?.length) return { before: [START], after: [START] };
  const cache = (kit.formCache ??= new Map());
  if (cache.has(pair.id)) return cache.get(pair.id);
  const find = (test) => pair.forms.find(test)?.name;
  const react = (form, on) => {
    const effects = kit.engine.pairInForm(pair, form.name ?? undefined).passiveSkillIds.flatMap((id) => kit.mechanics.passives.get(id) ?? [])
      .filter((m) => m.kind === "spec-rule" && m.rule.kind === "trigger" && m.rule.on.kind === on).flatMap((m) => m.rule.effects);
    return effects.reduce((now, e) => {
      if (e.kind === "change-form") return { ...now, name: e.form };
      if (e.kind !== "sync-terastallize") return now;
      const teras = pair.forms.filter((f) => f.kind === "tera");
      const own = teras.find((f) => f.name.includes(`Tera Type: ${e.type}`) || f.name.endsWith(` ${e.type} Form`)) ?? (teras.length === 1 ? teras[0] : null);
      return { name: own?.name ?? now.name, tera: teraTypeId(e.type) };
    }, form);
  };
  const picked = pair.moves.flatMap((m) => /Change into (.+?) until the end of battle/.exec(String(m.description).replace(/\s+/g, " "))?.[1] ?? []).flatMap((to) => find((f) => f.name.endsWith(to)) ?? []);
  const before = [react(START, "entry"), ...picked.map((name) => ({ name, tera: null }))];
  const synced = (/Become Mega/i.test(pair.syncMove?.description ?? "") && find((f) => f.kind === "mega")) || find((f) => f.name.includes("Post-Sync Move"));
  const after = before.map((form) => (synced ? { ...form, name: synced } : react(form, "sync-used")));
  const forms = { before, after };
  cache.set(pair.id, forms);
  return forms;
}
const has = (list, form) => list.includes(form.name ?? "");
/** The forms among `forms` in which the pair has this move or sync move. */
function formsWith(kit, pair, move, forms) {
  const inBattle = (pair.inBattleMoves ?? []).find((x) => x.move.id === move.id);
  // "Replaces … sync move … just before using its Water-type moves": the pair changes form by itself.
  const swaps = pair.forms?.some((f) => f.kind === "sync-variant") && pair.passiveSkillIds.some((id) => /sync move just before using its/.test(String(kit.passiveTexts?.get(id)?.description ?? "").replace(/\s+/g, " ")));
  if (swaps) {
    const name = inBattle ? inBattle.forms?.[0] : move.id === pair.syncMove?.id ? pair.baseForm : pair.forms.find((f) => f.name.endsWith(`: ${typeName(move.typeId)}`))?.name;
    return [{ name: !name || name === pair.baseForm ? null : name, tera: null }];
  }
  if (inBattle) return inBattle.forms === null ? forms : forms.filter((f) => has(inBattle.forms, f));
  const replaced = (pair.inBattleMoves ?? []).filter((x) => x.replaces === move.id && x.forms);
  return forms.filter((f) => !replaced.some((x) => has(x.forms, f)));
}

/**
 * Every attack a pair can have in a battle: [{ move, before, after, follows }]. `before` / `after` = the forms it can be used in before and after the
 * pair's own first sync move (empty = not then). `follows` = the move it takes the place of once that one has been used (Glorious Thunder after The
 * Original Thunder).
 */
export function battleAttacks(kit, pair, attack) {
  const forms = battleForms(kit, pair), isMove = attack === "move";
  const gained = (pair.inBattleMoves ?? []).filter((x) => (x.move.group === "Sync") !== isMove && (x.forms === null || pair.forms))
    // The engine counts Terapagos's Stellar moves as its own type too.
    .map((x) => ({ move: x.move.typeId === STELLAR ? { ...x.move, typeId: pair.typeId } : x.move, follows: x.forms === null ? pair.moves.find((m) => m.id === x.replaces) ?? null : null }));
  return [...(isMove ? pair.moves : pair.syncMove ? [pair.syncMove] : []).map((move) => ({ move, follows: null })), ...gained]
    .filter(({ move }) => isDamaging(move) && (!isMove || (!/max/i.test(move.group) && moveTiming(move).usable)))
    .map((x) => {
      const timing = isMove ? moveTiming(x.move) : { before: true, after: true };
      return { ...x, before: timing.before ? formsWith(kit, pair, x.move, forms.before) : [], after: timing.after ? formsWith(kit, pair, x.move, forms.after) : [] };
    }).filter((x) => x.before.length || x.after.length);
}
/** When an attack is best prepared: a sync move is the first one if it can be, a move comes after the pair's own sync if it still works then. */
export const preparedState = (attack, entry) => ({ afterFirstSync: attack === "move" ? entry.after.length > 0 : !entry.before.length });
/** What an MP-restoring passive says about attacks, once its text is on one line. Chances and restores that hang on other actions are left out. */
const RESTORED = "Restores (one|two|three) MP (?:of|for) (?:the user's )?(buddy move|moves?|the user(?:'s Pokémon)?|[A-Z][^.]*?)";
const SYNC_USED = "(?:after your team's sync pair uses their|after using (?:its|the user's)|the first time (?:its|the user's)) sync move";
const RESTORED_BY_SYNC = new RegExp(`${RESTORED} ${SYNC_USED}`, "g");
const RESTORED_BY_USE = new RegExp(`${RESTORED} the first time (?:that move is successful|it uses that move|the remaining MP for that move is zero) each battle`, "g");
const RESTORED_IN_LIST = new RegExp(`all of the following effects ${SYNC_USED}: .*?${RESTORED}\\.`, "g");
const AMOUNTS = { one: 1, two: 2, three: 3 };

/**
 * How often a build can use a move ({ move, before } of battleAttacks) around one sync move of its own: its MP plus what the build's passives, grid
 * included, certainly restore by using the move or that sync move. Infinity for a move without MP.
 */
export function usesOf(kit, build, { move, before }) {
  if (!move.uses) return Infinity;
  const restored = (text, pattern) => [...text.matchAll(pattern)].filter(([, , what]) => (what === "buddy move" ? move.group === "Buddy" : /^(moves?|the user)/.test(what) || what === move.name))
    .reduce((sum, [, amount]) => sum + AMOUNTS[amount], 0);
  let uses = move.uses;
  for (const id of new Set(passivesOf(build, kit).filter(([, moveId]) => moveId === null || moveId === move.id).map(([id]) => id))) {
    const text = String(kit.passiveTexts.get(id)?.description ?? "").replace(/\s+/g, " ").replace(/’/g, "'");
    if (!text.includes("MP")) continue;
    uses += restored(text, RESTORED_BY_USE);
    // The sync move gives nothing back to a move the pair only gets with it.
    if (before.length) uses += restored(text, RESTORED_BY_SYNC) + restored(text, RESTORED_IN_LIST);
  }
  return uses;
}

/**
 * The best way to use attacks `count` times, among `attacks` ({ move, follows, limit, … }). Each one is used at most `limit` times (no limit when left
 * out). An attack another one takes the place of is used once, and the other one only after it. `value(attack)` = damage of one use.
 * Returns [{ attack, uses }], with fewer uses than `count` when the attacks run out.
 */
export function bestMoves(attacks, count, value) {
  const replaced = new Set(attacks.flatMap((a) => (a.follows ? [a.follows.id] : [])));
  const search = (left, used) => attacks.reduce((best, attack) => {
    const times = used.get(attack) ?? 0;
    const limit = replaced.has(attack.move.id) ? Math.min(1, attack.limit ?? 1) : attack.limit ?? Infinity;
    if (times >= limit || (attack.follows && ![...used.keys()].some((a) => a.move.id === attack.follows.id))) return best;
    const next = new Map(used).set(attack, times + 1), rest = left > 1 ? search(left - 1, next) : { total: 0, used: next };
    const total = value(attack) + rest.total;
    return total > best.total ? { total, used: rest.used } : best;
  }, { total: 0, used });
  return [...search(count, new Map()).used].map(([attack, uses]) => ({ attack, uses }));
}

/** Conditions and lowered stats an enemy can't get are left out of what a team sets up. */
const immuneTo = (enemy, kind) => new Set((kind === "stat" ? enemy.statDropImmunities : enemy.conditionImmunities) ?? []);

/**
 * Best evaluation of one attack over the team's field and status choices (only one weather, terrain or zone, and one status, at a time).
 * `only` = { field, status, form } of an earlier result: just that choice, for searches that evaluate an attack many times.
 * `setup.target` = { enemy, weaknessTypeId, weather, count }: a real opponent of a battle instead of the plain boss, with its own Def, protections,
 * battle rules and weather, `count` of them on the field. Results are per target.
 * The attacker is in the form it has the move in, the best one if it can choose; its partners are in the forms they have after their sync moves.
 */
export function evaluateIdeal(kit, builds, move, setup, { afterFirstSync = false, syncBuffs = setup.syncBuffs, only = null } = {}) {
  const { engine, mechanics } = kit;
  const cond = teamConditions(builds, kit, { afterFirstSync });
  const target = setup.target ?? null, foe = target?.enemy ?? {};
  const noDrop = immuneTo(foe, "stat"), noCondition = immuneTo(foe, "condition");
  cond.statuses = cond.statuses.filter((x) => !noCondition.has(x));
  cond.interference = cond.interference.filter((x) => !noCondition.has(x));
  cond.lowered = cond.lowered.filter((key) => !noDrop.has(key.replace(/Rank$/, "")));
  const isSync = builds[0].pair.syncMove?.id === move.id || move.group === "Sync";
  const all = battleForms(kit, builds[0].pair);
  // A pair that Mega Evolves with its sync move is in its Mega form for that move already.
  const mega = isSync && all.after.some((f) => builds[0].pair.forms?.some((x) => x.kind === "mega" && x.name === f.name));
  const formChoices = only ? [only.form] : mega && !afterFirstSync ? all.after : formsWith(kit, builds[0].pair, move, afterFirstSync ? all.after : all.before);
  if (!formChoices.length) throw new Error(`${builds[0].pair.displayName} doesn't have ${move.name} ${afterFirstSync ? "after" : "before"} its first sync move.`);
  const partners = builds.slice(1).map((b) => ({ ...b, pair: engine.pairInForm(b.pair, battleForms(kit, b.pair).after[0].name ?? undefined) }));
  const type = move.typeId;
  const category = move.category === "Physical" ? "physical" : "special";
  const superEffective = !target || type === target.weaknessTypeId;
  // Whoever went before lowers the rebuff of the type the opponent is weak to.
  const rebuff = Math.min(3, (superEffective ? setup.rebuff : 0) + (cond.rebuffs[type] ?? 0));
  const circleIds = [...cond.circles.keys()];
  const uses = Object.fromEntries(builds[0].pair.moves.filter((m) => m.uses > 0).map((m) => [m.name, m.uses]));
  const multistrike = engine.multistrikeOf(move);
  const inForm = formChoices.map((form) => {
    const team = [{ ...builds[0], pair: engine.pairInForm(builds[0].pair, form.name ?? undefined) }, ...partners], pairs = team.map((b) => b.pair);
    // The engine adds the attacker's own entry rebuffs by itself; the enemy's rank is stated so that the sum is `rebuff`.
    const byEngine = pairs[0].passiveSkillIds.concat(passiveIds(team[0], kit).filter((id) => !pairs[0].passiveSkillIds.includes(id)))
      .flatMap((id) => mechanics.passives.get(id) ?? []).filter((m) => m.kind === "type-rebuff-change" && m.target === "opponents" && m.type === typeName(type)).reduce((sum, m) => sum - m.ranks, 0);
    return { form, team, pairs, byEngine };
  });
  const run = ({ form, team, pairs, byEngine }, field, status) => engine.evaluateAttack({
    focal: team[0], partners: [team[1], team[2]], moveId: move.id,
    enemy: {
      defense: BOSS.defense, specialDefense: BOSS.specialDefense, statReductionMitigations: { defense: BOSS.undone, specialDefense: BOSS.undone }, ...foe,
      defenseRank: noDrop.has("defense") ? 0 : -6, specialDefenseRank: noDrop.has("specialDefense") ? 0 : -6, typeRebuffRanks: { [type]: byEngine - rebuff },
      // A cheer from a player who went before (PoMaTools's "GvG Cheer Up", +50%): added to the same sum as the passives' boosts, as the engine does with this battle rule.
      ...(setup.cheer ? { damageRules: [...(foe.damageRules ?? []), { kind: "super-effective-power-bonus", additive: setup.cheer / 100 }] } : {}),
      ...Object.fromEntries(cond.lowered.map((key) => [key, -6])), conditions: [...(status ? [status] : []), ...cond.interference],
    },
    state: {
      currentHPPercent: 100, attackRank: 6, specialAttackRank: 6, defenseRank: 6, specialDefenseRank: 6, speedRank: 6, accuracyRank: 6, evasivenessRank: 6, criticalRateRank: 3,
      critical: true, syncBuffRanks: syncBuffs, superEffective, weaknessTypeId: target?.weaknessTypeId ?? type, superEffectiveUpNext: Boolean(cond.superEffectiveNext),
      physicalMovesUpNext: setup.next, specialMovesUpNext: setup.next, syncMoveUpNext: setup.next, moveGaugeUsed: 6, targetCount: target?.count ?? 1, ignoreAoeDecay: false,
      weather: field?.kind === "weather" ? field.weather : target?.weather ?? "none", ...(field?.kind === "weather" ? { weatherVariant: field.ex ? "ex" : "normal" } : {}),
      terrainTypeId: field?.kind === "terrain" ? field.typeId : null, ...(field?.kind === "terrain" ? { terrainVariant: field.ex ? "ex" : "normal" } : {}),
      zoneTypeId: field?.kind === "zone" ? field.typeId : null, ...(field?.kind === "zone" ? { zoneVariant: field.ex ? "ex" : "normal" } : {}),
      circleDamageBoost: engine.circleMultiplier(circleIds, category, pairs) - 1, alliedCircleActive: circleIds.length > 0, alliedCircleIds: circleIds,
      opponentDamageFields: cond.damageFields, moveUsesByName: uses, syncsUsed: afterFirstSync ? 1 : 0,
      ...(!isSync && cond.breaks.includes(category) ? { targetMoveBreaks: { [category]: 1.5 } } : {}),
      ...(form.tera ? { syncTeraTypeId: form.tera } : {}),
      ...(multistrike ? { hits: multistrike.max } : {}),
    },
  }, mechanics);
  let best = null;
  // A field that boosts nothing leaves the damage alone, so ties keep the earlier choice: none.
  for (const attacker of inForm) for (const field of only ? [only.field] : [null, ...cond.fields]) for (const status of only ? [only.status] : [null, ...cond.statuses]) {
    const evaluation = run(attacker, field, status);
    const max = evaluation.scoreRolls.at(-1).damage / evaluation.targetsHit;
    if (!best || max > best.max) best = { max, min: evaluation.scoreRolls[0].damage / evaluation.targetsHit, evaluation, field, status, form: attacker.form, team: attacker.team };
  }
  return { ...best, conditions: cond, rebuff, superEffective, circles: circleIds.filter((id) => engine.circleMultiplier([id], category, best.team.map((b) => b.pair)) > 1), category };
}

/** Grids that serve this attack: first the partners' team-wide boosts, then the attacker's own. */
function withGrids(kit, builds, move, setup, state) {
  const out = [...builds];
  for (const i of [1, 2, 0]) {
    const best = kit.engine.optimizeGridForScore(out[i].pair, out[i].moveLevel, (selectedGridCellIds) =>
      evaluateIdeal(kit, out.map((b, j) => (j === i ? { ...b, selectedGridCellIds } : b)), move, setup, state).max);
    out[i] = { ...out[i], selectedGridCellIds: best.selection };
  }
  return out;
}

/** A partner that brings nothing. */
export const blankBuild = (pair, setup) => ({ ...maxedBuild(pair, setup), pair: { ...pair, id: "blank", displayName: "", moves: [], syncMove: null, passiveSkillIds: [], teamSkills: [], grid: [], superawakening: undefined, forms: undefined, exAvailable: false }, isEx: false, exRoleUnlocked: false, superawakeningLevel: 0 });

/** The two partners that raise this attack most (`state`: before or after its own first sync), from every pair: best alone, then best together, then with grids. */
export function findTeam(kit, pair, move, setup, { single = 16, together = 3, ...state } = {}) {
  const blank = blankBuild(pair, setup);
  const attacker = maxedBuild(pair, setup);
  const pool = kit.pairs.filter((p) => p.id !== pair.id).map((p) => maxedBuild(p, setup));
  const top = pool.map((b) => ({ b, max: evaluateIdeal(kit, [attacker, b, blank], move, setup, state).max })).sort((x, y) => y.max - x.max).slice(0, single);
  const duos = top.flatMap((x, i) => top.slice(i + 1).map((y) => ({ team: [x.b, y.b], max: evaluateIdeal(kit, [attacker, x.b, y.b], move, setup, state).max })))
    .sort((x, y) => y.max - x.max).slice(0, together);
  return duos.map(({ team }) => { const builds = withGrids(kit, [attacker, ...team], move, setup, state); return { builds, max: evaluateIdeal(kit, builds, move, setup, state).max }; })
    .sort((x, y) => y.max - x.max)[0].builds;
}

/* ---------------- Card data ---------------- */

const DAMAGE_TEXT = /powers? up|power of|doubled|critical hit|target becomes all|counts as/i;
/** Passives of the attacker (and team-wide ones of its partners) that may change the damage but aren't calculated. */
function notCalculated(kit, builds) {
  const out = [];
  builds.forEach((build, index) => {
    for (const id of new Set(passiveIds(build, kit))) {
      const text = kit.passiveTexts.get(id);
      if (!(kit.mechanics.passives.get(id) ?? []).some((m) => m.kind === "unsupported") || !text) continue;
      const matters = index === 0 ? DAMAGE_TEXT.test(text.description) : /all allied sync pairs/i.test(text.description) && /powers? up/i.test(text.description);
      if (matters) out.push(text.name);
    }
  });
  return out;
}

const partnerRole = (build, result) => {
  const by = build.pair.displayName, gives = [];
  if (result.field?.by === by) gives.push(result.field.label);
  const own = result.circles.filter((id) => result.conditions.circles.get(id) === by);
  if (own.length) gives.push(`${[...new Set(own.map((id) => id.split(" ")[0]))].join(" and ")} circle${own.length > 1 ? "s" : ""}`);
  if (result.conditions.superEffectiveNext === by) gives.push("Supereffective ↑ Next");
  return gives;
};

const summary = (r) => ({ min: r.min, max: r.max, always: r.min >= DAMAGE_CAP, can: r.max >= DAMAGE_CAP });

const RANK_NAMES = { attack: "Atk", specialAttack: "Sp. Atk", speed: "Speed" };
/** The boosts added up in the attack's power (the engine's trace), by the names players know: [{ name, percent }], biggest first. */
export function powerBoosts(kit, builds, evaluation) {
  const line = evaluation.damage.trace.find((t) => t.label === "Additive power boosts")?.operation.split("; floor(")[0] ?? "";
  const passives = builds.flatMap((b) => passiveIds(b, kit)).map((id) => ({ name: kit.passiveTexts.get(id)?.name, rules: kit.mechanics.passives.get(id) ?? [] }));
  const named = (rule) => passives.find((p) => p.name && p.rules.some(rule))?.name;
  const found = new Map();
  for (const part of line.split(" · ")) {
    const [, label, amount] = /^(.*) \+([\d.]+)%$/.exec(part) ?? [];
    if (!label) continue;
    const [, kind, detail] = /^(Sync MP|Passive|Spec) \(?([^)]*)\)?$/.exec(label) ?? [];
    const stat = / rank scaling$/.test(label) ? label.split(" ")[0] : null, theme = / team scaling$/.test(label) ? label.replace(" team scaling", "") : null;
    let name = label;
    if (kind === "Sync MP") {
      const uses = builds[0].pair.moves.find((m) => m.name === detail)?.uses;
      name = `${named((m) => m.kind === "sync-mp-power" && m.moveName === detail) ?? label} (while ${detail} has MP${uses ? `, ${uses} at the start` : ""})`;
    } else if (kind === "Spec") name = named((m) => m.kind === "spec-rule" && m.family === detail) ?? "Passive";
    else if (kind === "Passive") name = named((m) => m.kind === "damage-boost" && m.condition.kind === detail && Math.round(m.additive * 100) === Math.round(amount)) ?? (detail === "super-effective" ? "Super Powered 3" : "Passive");
    else if (stat) name = named((m) => m.kind === "stat-rank-scaled-damage-boost" && m.stat === stat) ?? `raised ${RANK_NAMES[stat] ?? stat}`;
    else if (theme) name = named((m) => m.kind === "team-scaled-damage-boost" && m.theme === theme) ?? `${theme} team`;
    else if (label === "Target total lowered ranks") name = named((m) => m.kind === "total-stat-rank-scaled-damage-boost") ?? "lowered stats";
    found.set(name, (found.get(name) ?? 0) + Number(amount));
  }
  return [...found].map(([name, percent]) => ({ name, percent: Math.round(percent) })).sort((a, b) => b.percent - a.percent);
}

/** What to know about a move's number, in words. */
function moveNotes({ move, follows }, form) {
  const chance = /chance \((\d+)%\) of increasing this attack.s power by (\d+)%/.exec(move.description);
  return [...(follows ? [`once ${follows.name} has been used`] : []), ...(form.name && !form.tera ? [`as ${form.name}`] : []),
    ...(move.uses > 0 ? [`${move.uses} ${move.uses === 1 ? "use" : "uses"}`] : []), ...(chance ? [`without its ${chance[1]}% chance of ${chance[2]}% more power`] : [])];
}

/** One attack's results. `builds` have the grids for it. */
function attackRow(kit, builds, entry, setup) {
  const isMove = setup.attack === "move", { move } = entry;
  const at = (afterFirstSync) => evaluateIdeal(kit, builds, move, setup, { afterFirstSync });
  // Sync buffs until even the lowest roll reaches the cap; the engine multiplies by 1 + buffs / 2, so every step only adds damage.
  const buffsToCap = ({ field, status, form }, afterFirstSync) => {
    const caps = (syncBuffs) => evaluateIdeal(kit, builds, move, setup, { afterFirstSync, syncBuffs, only: { field, status, form } }).min >= DAMAGE_CAP;
    let low = 0, high = 60;
    if (!caps(high)) return null;
    while (low < high) { const middle = (low + high) >> 1; if (caps(middle)) high = middle; else low = middle + 1; }
    return low;
  };
  const first = entry.before.length ? at(false) : null, later = entry.after.length ? at(true) : null;
  // The conditions on the card: a sync's are the first one's, a move's those of its best moment.
  const shown = isMove ? later ?? first : first ?? later;
  return {
    shown,
    row: {
      attack: { name: move.name, typeId: move.typeId, category: shown.category, kind: setup.attack, power: move.basePower, notes: isMove ? moveNotes(entry, first && first.form.name !== shown.form.name ? { name: null } : shown.form) : [] },
      first: first && { ...summary(first), buffsToCap: buffsToCap(first, false) },
      later: later && { ...summary(later), buffsToCap: buffsToCap(later, true) },
      conditions: [
        ...(shown.field ? [shown.field.label] : []), ...shown.circles, ...(shown.rebuff || !setup.target ? [`rebuff −${shown.rebuff}`] : []),
        ...(isMove && shown.conditions.breaks.includes(shown.category) ? [`${shown.category === "physical" ? "Physical" : "Special"} Move Break`] : []),
        ...(shown.superEffective && shown.conditions.superEffectiveNext ? ["Supereffective ↑ Next"] : []), ...(shown.status ? [`target ${shown.status}`] : []),
      ],
      boosts: powerBoosts(kit, shown.team, shown.evaluation),
      grid: gridSkills(kit, builds[0]),
      steps: shown.evaluation.damage.trace.map((t) => ({ label: t.label, operation: t.operation, output: t.output })),
      incomplete: [...new Set([...notCalculated(kit, shown.team), ...shown.evaluation.warnings.filter((w) => w.code === "unsupported-move-power").map((w) => w.message)])],
    },
  };
}
export const strongest = (row) => Math.max(row.first?.max ?? 0, row.later?.max ?? 0);

/**
 * One row of the comparison: the sync move, or the strongest attack move with the pair's `others` behind it (same team, each with its own best
 * grid). `partners` = two pairs, or null to use the known team or search for the best one. Throws when the pair has no such attack.
 */
export function idealDamage(kit, pair, { setup: given = {}, partners = null } = {}) {
  const setup = { ...DEFAULT_SETUP, ...given };
  for (const [key, [low, high]] of Object.entries(SETUP_LIMITS)) if (!Number.isFinite(setup[key]) || setup[key] < low || setup[key] > high) throw new Error(`${key} must be from ${low} to ${high}.`);
  const isMove = setup.attack === "move";
  // A sync move that only Mega Evolution brings has no first use, which the card is about.
  const attacks = battleAttacks(kit, pair, setup.attack).filter((a) => isMove || a.before.length);
  if (!attacks.length) throw new Error(`${pair.displayName} has no ${isMove ? "attack" : "sync"} move that deals damage.`);
  let team = partners, source = "chosen";
  // The usual teams are picked for syncs; a move often wants other partners.
  if (!team && !isMove && KNOWN_TEAMS[pair.trackerPairId]) {
    const known = KNOWN_TEAMS[pair.trackerPairId].map((id) => kit.pairs.find((p) => p.trackerPairId === id));
    if (known.every(Boolean)) { team = known; source = "known"; }
  }
  if (team && (team.length !== 2 || new Set([pair.id, ...team.map((p) => p.id)]).size !== 3)) throw new Error("A team is the pair plus two different partners.");
  // A move is prepared best once the pair's own first sync has set up its part, so its team and grid are chosen for then.
  const stateOf = (entry) => preparedState(setup.attack, entry);
  if (!team) {
    source = "found";
    // One search, for the attack that is strongest without partners: a search takes seconds.
    const alone = (entry) => evaluateIdeal(kit, [maxedBuild(pair, setup), blankBuild(pair, setup), blankBuild(pair, setup)], entry.move, setup, stateOf(entry)).max;
    const main = attacks.reduce((a, b) => (alone(b) > alone(a) ? b : a));
    team = findTeam(kit, pair, main.move, setup, stateOf(main)).slice(1).map((b) => b.pair);
  }
  const options = attacks.map((entry) => {
    const builds = withGrids(kit, [pair, ...team].map((p) => maxedBuild(p, setup)), entry.move, setup, stateOf(entry));
    return { builds, ...attackRow(kit, builds, entry, setup) };
  }).sort((a, b) => strongest(b.row) - strongest(a.row));
  const [{ builds, shown, row }, ...others] = options;
  return {
    pairId: pair.trackerPairId, name: pair.displayName, typeId: pair.typeId, setup, source, ...row,
    team: builds.slice(1).map((b) => ({ pairId: b.pair.trackerPairId, name: b.pair.displayName, gives: partnerRole(b, shown) })),
    awakening: builds[0].superawakeningLevel,
    // The card has one block for a pair's syncs: the strongest, when it has several.
    others: isMove ? others.map((o) => o.row) : [],
  };
}

/**
 * Every attack of a team as it is: the given builds with their own levels, grids and gear, against `setup.target`. One entry for each pair, strongest
 * first, with its attacks: the sync move, then the moves from strongest to weakest.
 */
export function teamIdealDamage(kit, builds, given = {}) {
  return builds.map((focal, index) => {
    const team = [focal, ...builds.filter((_, i) => i !== index)];
    const rows = (attack) => battleAttacks(kit, focal.pair, attack).map((entry) => {
      const { row, shown } = attackRow(kit, team, entry, { ...DEFAULT_SETUP, ...given, attack });
      return { ...row, targetsHit: shown.evaluation.targetsHit };
    });
    return { index, attacks: [...rows("sync").sort((a, b) => strongest(b) - strongest(a)), ...rows("move").sort((a, b) => strongest(b) - strongest(a))] };
  }).sort((a, b) => Math.max(0, ...b.attacks.map(strongest)) - Math.max(0, ...a.attacks.map(strongest)));
}

/** Names of the selected grid passives that change damage (stat and power cells are left out). */
function gridSkills(kit, build) {
  const cells = new Map(build.pair.grid.map((c) => [c.cellId, c.abilityId]));
  return build.selectedGridCellIds.map((id) => kit.mechanics.gridAbilities.get(cells.get(id))?.passiveSkillId).filter(Boolean)
    .filter((id) => (kit.mechanics.passives.get(id) ?? []).some((m) => m.kind === "damage-boost" || m.kind.endsWith("-damage-boost") || (m.kind === "spec-rule" && m.rule.kind === "modifier")
      || m.kind === "guaranteed-critical" || m.kind === "type-rebuff-change")).map((id) => kit.passiveTexts.get(id)?.name).filter(Boolean);
}

/** Rows, strongest first: by first sync, or by strongest move. */
export function compareIdeal(kit, pairs, options = {}) {
  return pairs.map((p) => idealDamage(kit, p.pair ?? p, { ...options, partners: p.partners ?? null })).sort((a, b) => (a.setup.attack === "move" ? strongest(b) - strongest(a) : b.first.max - a.first.max));
}

/** What every row assumes, in words. */
export function setupText(setup, attack = setup.attack) {
  return [
    "5/5, EX and EX role, level 200, best grid for each attack, lucky skill Super Powered 3", ...(setup.awakening ? [`Superawakening ${setup.awakening} where the pair has it`] : []),
    `${setup.syncBuffs} sync buffs, ${attack === "sync" ? "also for later syncs" : "before and after the pair's own sync"}`, `${attack === "sync" ? "Sync Move" : "Physical/Special Moves"} ↑ Next ${setup.next}`, `opponent's rebuff −${setup.rebuff} before the team's own`,
    `${attack === "sync" ? "sync" : "move"} gear +${setup.gear}% and +${setup.gearStat} Atk/Sp. Atk`, setup.cheer ? `cheer from an earlier player +${setup.cheer}%` : "no cheer", "own stats +6, opponent's Def and Sp. Def −6 (bosses undo half)", "critical and supereffective hit",
    "full HP", "one gym boss target with Def/Sp. Def 83, no battle rules",
  ];
}
