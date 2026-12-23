// A battle's parameter (rule) from the challenge datamine, or the three typed modifiers when there
// is no datamine. Shared by the planner UI, the Rampardos bot and the agent CLI. Pure: no I/O.

/**
 * @param {unknown} datamine
 * @param {string[]} modifiers
 * @param {number} round circuit number
 * @param {number} slot leader slot
 * @returns {string}
 */
export function roundParameter(datamine, modifiers, round, slot) {
  if (datamine != null) {
    const tiers = /** @type {any} */ (datamine).tiers;
    if (!Array.isArray(tiers) || !tiers.length) throw new Error("Datamine is missing battle tiers");
    const tierIndex = Math.min(round - 1, tiers.length - 1);
    const leader = tiers[tierIndex]?.leaders?.find((entry) => entry.slot_number === slot);
    const rules = leader?.rules;
    if (!rules?.length) throw new Error(`Missing rules for round ${round}, leader ${slot}`);
    const rule = rules[(round - 1 - tierIndex) % rules.length]?.text;
    if (!rule) throw new Error(`Missing parameter for round ${round}, leader ${slot}`);
    return rule;
  }
  if (round <= 3) return "No rules";
  const rule = modifiers[(round - 4 + slot - 1) % 3]?.trim();
  if (!rule) throw new Error("Configure all three challenge modifiers before exporting the ticket plan");
  return rule;
}

/**
 * What a preparation draft already knows about a battle's rule, "" when nothing. The game announces the super-effective-only
 * rule ahead of time; the draft keeps it in its modifiers as "zero damage when not super effective from circuit N" (N = overall
 * circuit). Which battle gets which other rule is only known from the datamine, so that is never filled in here.
 * @param {string[]} modifiers
 * @param {number} round circuit number
 */
export function draftKnownRule(modifiers, round) {
  const m = String(modifiers?.[0] ?? "").match(/(zero damage when not super effective) from circuit (\d+)/i);
  return m && round >= Number(m[2]) ? m[1] : "";
}

/** Short rule text for chat posts ("Physical only"); "" when the battle has no rule. */
export function shortRuleLabel(rule) {
  const text = String(rule ?? "").trim();
  if (!text || /^no rules?$/i.test(text)) return "";
  return text.replace(/Zero special damage/gi, "Physical only").replace(/Zero physical damage/gi, "Special only");
}
