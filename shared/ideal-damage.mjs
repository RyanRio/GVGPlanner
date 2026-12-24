// Damage of a pair's sync move (or each of its attack moves) once everything is prepared: the best field, circles, statuses and stat changes its own
// team can set up, on top of a stated baseline (sync buffs, Sync Move ↑ Next, type rebuff, gear). See docs/IDEAL-DAMAGE.md.
//
// Numbers come from BattlePlanner's engine, passed in as `kit`; this file only decides which conditions a team can reach, from the
// game's own move and passive texts. Pure: no files, no network, no Discord.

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

const passiveIds = (build, kit) => {
  const cells = new Map(build.pair.grid.map((c) => [c.cellId, c.abilityId]));
  const grid = [...build.pair.grid.filter((c) => c.energyCost === 0 && c.requiredMoveLevel <= build.moveLevel).map((c) => c.cellId), ...build.selectedGridCellIds];
  return [...build.pair.passiveSkillIds, ...(build.superawakeningLevel === 5 ? build.pair.superawakening?.passiveSkillIds ?? [] : []),
    ...new Set(grid).values().map((id) => kit.mechanics.gridAbilities.get(cells.get(id))?.passiveSkillId).filter(Boolean)];
};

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
  for (const move of build.pair.moves) add(move.description, move.name);
  // What the sync move itself does happens after its damage.
  if (build.pair.syncMove && (!focal || afterFirstSync)) add(build.pair.syncMove.description, build.pair.syncMove.name);
  for (const id of passiveIds(build, kit)) { const text = kit.passiveTexts.get(id); if (text) add(text.description, text.name); }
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
export const attacksOf = (pair, attack) => (attack === "move" ? pair.moves.filter((m) => isDamaging(m) && !/max/i.test(m.group) && moveTiming(m).usable) : isDamaging(pair.syncMove) ? [pair.syncMove] : []);
/** Attack moves that take another move's place once that one has been used (Glorious Thunder after The Original Thunder): [{ move, after }]. Moves of other forms are left out. */
export const replacementAttacks = (pair) => (pair.inBattleMoves ?? []).filter((x) => x.forms === null && x.replaces !== null && isDamaging(x.move) && moveTiming(x.move).usable)
  .map((x) => ({ move: x.move, after: pair.moves.find((m) => m.id === x.replaces)?.name }));
/** The attacks the card and the damage check list. Rankings and default grids count the moves the pair starts with (attacksOf). */
const listedAttacks = (pair, attack) => [...attacksOf(pair, attack), ...(attack === "move" ? replacementAttacks(pair).map((x) => x.move) : [])];

/** Conditions and lowered stats an enemy can't get are left out of what a team sets up. */
const immuneTo = (enemy, kind) => new Set((kind === "stat" ? enemy.statDropImmunities : enemy.conditionImmunities) ?? []);

/**
 * Best evaluation of one attack over the team's field and status choices (only one weather, terrain or zone, and one status, at a time).
 * `only` = { field, status } of an earlier result: just that choice, for searches that evaluate an attack many times.
 * `setup.target` = { enemy, weaknessTypeId, weather, count }: a real opponent of a battle instead of the plain boss, with its own Def, protections,
 * battle rules and weather, `count` of them on the field. Results are per target.
 */
export function evaluateIdeal(kit, builds, move, setup, { afterFirstSync = false, syncBuffs = setup.syncBuffs, only = null } = {}) {
  const { engine, mechanics } = kit;
  const cond = teamConditions(builds, kit, { afterFirstSync });
  const target = setup.target ?? null, foe = target?.enemy ?? {};
  const noDrop = immuneTo(foe, "stat"), noCondition = immuneTo(foe, "condition");
  cond.statuses = cond.statuses.filter((x) => !noCondition.has(x));
  cond.interference = cond.interference.filter((x) => !noCondition.has(x));
  cond.lowered = cond.lowered.filter((key) => !noDrop.has(key.replace(/Rank$/, "")));
  const isSync = builds[0].pair.syncMove?.id === move.id;
  let pairs = builds.map((b) => b.pair);
  // A pair that Mega Evolves with its sync move attacks in its Mega form, and stays in it.
  const mega = isSync || afterFirstSync ? /Become Mega/i.test(builds[0].pair.syncMove?.description ?? "") && builds[0].pair.forms?.find((f) => f.kind === "mega") : null;
  if (mega) pairs = [engine.pairInForm(pairs[0], mega.name), pairs[1], pairs[2]];
  const team = builds.map((b, i) => ({ ...b, pair: pairs[i] }));
  const type = move.typeId;
  const category = move.category === "Physical" ? "physical" : "special";
  const superEffective = !target || type === target.weaknessTypeId;
  // Whoever went before lowers the rebuff of the type the opponent is weak to.
  const rebuff = Math.min(3, (superEffective ? setup.rebuff : 0) + (cond.rebuffs[type] ?? 0));
  // The engine adds the attacker's own entry rebuffs by itself; the enemy's rank is stated so that the sum is `rebuff`.
  const byEngine = pairs[0].passiveSkillIds.concat(passiveIds(team[0], kit).filter((id) => !pairs[0].passiveSkillIds.includes(id)))
    .flatMap((id) => mechanics.passives.get(id) ?? []).filter((m) => m.kind === "type-rebuff-change" && m.target === "opponents" && m.type === typeName(type)).reduce((sum, m) => sum - m.ranks, 0);
  const circleIds = [...cond.circles.keys()];
  const uses = Object.fromEntries(pairs[0].moves.filter((m) => m.uses > 0).map((m) => [m.name, m.uses]));
  const multistrike = engine.multistrikeOf(move);
  const run = (field, status) => engine.evaluateAttack({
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
      ...(multistrike ? { hits: multistrike.max } : {}),
    },
  }, mechanics);
  let best = null;
  // A field that boosts nothing leaves the damage alone, so ties keep the earlier choice: none.
  for (const field of only ? [only.field] : [null, ...cond.fields]) for (const status of only ? [only.status] : [null, ...cond.statuses]) {
    const evaluation = run(field, status);
    const max = evaluation.scoreRolls.at(-1).damage / evaluation.targetsHit;
    if (!best || max > best.max) best = { max, min: evaluation.scoreRolls[0].damage / evaluation.targetsHit, evaluation, field, status };
  }
  return { ...best, conditions: cond, rebuff, superEffective, circles: circleIds.filter((id) => engine.circleMultiplier([id], category, pairs) > 1), category };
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
function moveNotes(pair, move) {
  const chance = /chance \((\d+)%\) of increasing this attack.s power by (\d+)%/.exec(move.description);
  const after = replacementAttacks(pair).find((x) => x.move.id === move.id)?.after;
  return [...(after ? [`once ${after} has been used`] : []), ...(move.uses > 0 ? [`${move.uses} ${move.uses === 1 ? "use" : "uses"}`] : []), ...(chance ? [`without its ${chance[1]}% chance of ${chance[2]}% more power`] : [])];
}

/** One attack's results. `builds` have the grids for it. */
function attackRow(kit, builds, move, setup) {
  const isMove = setup.attack === "move", timing = isMove ? moveTiming(move) : { before: true, after: true };
  const at = (afterFirstSync) => evaluateIdeal(kit, builds, move, setup, { afterFirstSync });
  // Sync buffs until even the lowest roll reaches the cap; the engine multiplies by 1 + buffs / 2, so every step only adds damage.
  const buffsToCap = ({ field, status }, afterFirstSync) => {
    const caps = (syncBuffs) => evaluateIdeal(kit, builds, move, setup, { afterFirstSync, syncBuffs, only: { field, status } }).min >= DAMAGE_CAP;
    let low = 0, high = 60;
    if (!caps(high)) return null;
    while (low < high) { const middle = (low + high) >> 1; if (caps(middle)) high = middle; else low = middle + 1; }
    return low;
  };
  const first = timing.before ? at(false) : null, later = timing.after ? at(true) : null;
  // The conditions on the card: a sync's are the first one's, a move's those of its best moment.
  const shown = isMove ? later ?? first : first;
  return {
    shown,
    row: {
      attack: { name: move.name, typeId: move.typeId, category: shown.category, kind: setup.attack, power: move.basePower, notes: isMove ? moveNotes(builds[0].pair, move) : [] },
      first: first && { ...summary(first), buffsToCap: buffsToCap(first, false) },
      later: later && { ...summary(later), buffsToCap: buffsToCap(later, true) },
      conditions: [
        ...(shown.field ? [shown.field.label] : []), ...shown.circles, ...(shown.rebuff || !setup.target ? [`rebuff −${shown.rebuff}`] : []),
        ...(isMove && shown.conditions.breaks.includes(shown.category) ? [`${shown.category === "physical" ? "Physical" : "Special"} Move Break`] : []),
        ...(shown.superEffective && shown.conditions.superEffectiveNext ? ["Supereffective ↑ Next"] : []), ...(shown.status ? [`target ${shown.status}`] : []),
      ],
      boosts: powerBoosts(kit, builds, shown.evaluation),
      grid: gridSkills(kit, builds[0]),
      steps: shown.evaluation.damage.trace.map((t) => ({ label: t.label, operation: t.operation, output: t.output })),
      incomplete: [...new Set([...notCalculated(kit, builds), ...shown.evaluation.warnings.filter((w) => w.code === "unsupported-move-power").map((w) => w.message)])],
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
  const attacks = listedAttacks(pair, setup.attack);
  if (!attacks.length) throw new Error(`${pair.displayName} has no ${isMove ? "attack" : "sync"} move that deals damage.`);
  let team = partners, source = "chosen";
  // The usual teams are picked for syncs; a move often wants other partners.
  if (!team && !isMove && KNOWN_TEAMS[pair.trackerPairId]) {
    const known = KNOWN_TEAMS[pair.trackerPairId].map((id) => kit.pairs.find((p) => p.trackerPairId === id));
    if (known.every(Boolean)) { team = known; source = "known"; }
  }
  if (team && (team.length !== 2 || new Set([pair.id, ...team.map((p) => p.id)]).size !== 3)) throw new Error("A team is the pair plus two different partners.");
  // A move is prepared best once the pair's own first sync has set up its part, so its team and grid are chosen for then.
  const stateOf = (move) => ({ afterFirstSync: isMove && moveTiming(move).after });
  if (!team) {
    source = "found";
    // One search, for the attack that is strongest without partners: a search takes seconds.
    const alone = (move) => evaluateIdeal(kit, [maxedBuild(pair, setup), blankBuild(pair, setup), blankBuild(pair, setup)], move, setup, stateOf(move)).max;
    const main = attacks.reduce((a, b) => (alone(b) > alone(a) ? b : a));
    team = findTeam(kit, pair, main, setup, stateOf(main)).slice(1).map((b) => b.pair);
  }
  const options = attacks.map((move) => {
    const builds = withGrids(kit, [pair, ...team].map((p) => maxedBuild(p, setup)), move, setup, stateOf(move));
    return { builds, ...attackRow(kit, builds, move, setup) };
  }).sort((a, b) => strongest(b.row) - strongest(a.row));
  const [{ builds, shown, row }, ...others] = options;
  return {
    pairId: pair.trackerPairId, name: pair.displayName, typeId: pair.typeId, setup, source, ...row,
    team: builds.slice(1).map((b) => ({ pairId: b.pair.trackerPairId, name: b.pair.displayName, gives: partnerRole(b, shown) })),
    awakening: builds[0].superawakeningLevel,
    others: others.map((o) => o.row),
  };
}

/**
 * Every attack of a team as it is: the given builds with their own levels, grids and gear, against `setup.target`. One entry for each pair, strongest
 * first, with its attacks: the sync move, then the moves from strongest to weakest.
 */
export function teamIdealDamage(kit, builds, given = {}) {
  return builds.map((focal, index) => {
    const team = [focal, ...builds.filter((_, i) => i !== index)];
    const rows = (attack) => listedAttacks(focal.pair, attack).map((move) => {
      const { row, shown } = attackRow(kit, team, move, { ...DEFAULT_SETUP, ...given, attack });
      return { ...row, targetsHit: shown.evaluation.targetsHit };
    });
    return { index, attacks: [...rows("sync"), ...rows("move").sort((a, b) => strongest(b) - strongest(a))] };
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
