// Versioned snapshot of the current challenge for damage tools (BattlePlanner). One battle per
// circuit × leader with the enemy units (HP, stats, weakness, passives), the rule text and the
// ticket table, plus the pairs the gym flagged for each leader and for setup. Pure: no I/O, no
// member data. Consumers must check `schema` before reading.
import { draftKnownRule, roundParameter } from "./battle-rule.mjs";

export const CHALLENGE_EXPORT_SCHEMA = "gvgplanner.challenge.v1";

/** Ticket table used when the datamine has none (Pasio Gym Battle defaults). */
export const DEFAULT_TICKETS = [
  { tickets: 1, seconds: 90, syncBuff: 0 },
  { tickets: 2, seconds: 180, syncBuff: 2 },
  { tickets: 3, seconds: 270, syncBuff: 5 },
];

const num = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const pairRef = (pair) => ({ pairId: pair.pairId, label: pair.label });

function normalizeUnit(unit) {
  const position = String(unit?.position ?? "");
  return {
    // "Center" is one enemy; "Left/Right" describes each of the two side enemies (separate HP bars).
    position: /center|middle/i.test(position) ? "center" : "sides",
    hp: num(unit?.hp),
    attack: num(unit?.attack),
    defense: num(unit?.defense),
    specialAttack: num(unit?.specialAttack),
    specialDefense: num(unit?.specialDefense),
    speed: num(unit?.speed),
    weakness: unit?.weakness || null,
    focus: unit?.focus || null,
    passives: (unit?.passives ?? []).map((p) => (typeof p === "string" ? p : p?.name)).filter(Boolean),
    adjustments: (unit?.adjustments ?? []).filter(Boolean),
    damageReduction: unit?.damageReduction || null,
  };
}

/** Units from roundStats when there is no datamine (no passives or weakness detail). */
function unitsFromRoundStat(stat, weakness) {
  if (!stat) return [];
  const unit = (position, prefix) => ({
    position, hp: num(stat[`${prefix}Hp`]), attack: num(stat[`${prefix}Offenses`]), defense: num(stat[`${prefix}Defenses`]),
    specialAttack: num(stat[`${prefix}Offenses`]), specialDefense: num(stat[`${prefix}Defenses`]), speed: num(stat[`${prefix}Speed`]),
    weakness: weakness || null, focus: null, passives: [], adjustments: [], damageReduction: null,
  });
  return [unit("center", "middle"), unit("sides", "side")];
}

/**
 * @param {object} input
 * @param {import("../src/types").GymChallenge} input.challenge mapped current challenge
 * @param {number} input.circuitCount circuits to export (the Battle Plan's count)
 * @param {Array<{pairId:string,label:string,category:string}>} [input.setupPairs] every setup row
 *   with its raw category (physical_breaks, special_breaks, debuffs_chip, off_type, cheer)
 * @param {string} input.exportedAt ISO time
 * @param {"hosted"|"local"} input.source
 */
export function buildChallengeExport({ challenge, circuitCount, setupPairs, exportedAt, source }) {
  if (!Number.isInteger(circuitCount) || circuitCount < 1) throw new Error("circuitCount must be a positive integer");
  const datamine = challenge.datamine && typeof challenge.datamine === "object" ? challenge.datamine : null;
  const tiers = Array.isArray(datamine?.tiers) ? datamine.tiers : [];
  const modifiers = Object.values(challenge.modifiers ?? {});
  const draft = String(challenge.notes ?? "").startsWith("[Preparation draft]");
  const leaders = [...challenge.leaders].sort((a, b) => a.slotNumber - b.slotNumber);

  const battles = [];
  for (let circuit = 1; circuit <= circuitCount; circuit++) {
    const tier = tiers.length ? tiers[Math.min(circuit - 1, tiers.length - 1)] : null;
    const stat = (challenge.roundStats ?? []).find((r) => r.roundNumber === circuit) ?? null;
    for (const leader of leaders) {
      const entry = tier?.leaders?.find((l) => l.slot_number === leader.slotNumber) ?? null;
      let rule = null;
      if (draft) rule = draftKnownRule(modifiers, circuit) || null;
      else {
        try { rule = roundParameter(datamine, modifiers, circuit, leader.slotNumber); } catch { rule = null; }
      }
      battles.push({
        circuit,
        slot: leader.slotNumber,
        tierLabel: tier?.label ?? null,
        points: num(tier?.points) ?? num(stat?.points),
        battleName: entry?.battleName ?? null,
        rule,
        ruleDescriptions: entry?.ruleDescriptions ?? [],
        units: entry?.units?.length ? entry.units.map(normalizeUnit) : unitsFromRoundStat(stat, leader.weaknessType),
      });
    }
  }

  return {
    schema: CHALLENGE_EXPORT_SCHEMA,
    exportedAt,
    source,
    challenge: { id: challenge.id, name: challenge.name, draft },
    tickets: Array.isArray(datamine?.tickets) && datamine.tickets.length
      ? datamine.tickets.map((t) => ({ tickets: num(t.tickets), seconds: num(t.seconds), syncBuff: num(t.syncBuff) }))
      : DEFAULT_TICKETS,
    leaders: leaders.map((l) => ({
      slot: l.slotNumber,
      name: l.leaderName,
      bossType: l.bossType || null,
      weaknessType: l.weaknessType || null,
      effects: [l.battle1Effect, l.battle2Effect, l.battle3Effect].filter(Boolean),
      importantPairs: (l.importantPairs ?? []).map((p) => ({ ...pairRef(p), damageCategory: p.damageCategory ?? null })),
      rebuffPairs: (l.rebuffPairs ?? []).map(pairRef),
    })),
    setupPairs: (setupPairs ?? []).map((p) => ({ pairId: p.pairId, label: p.label, category: p.category })),
    battles,
  };
}
