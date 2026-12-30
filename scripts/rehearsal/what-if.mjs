// Other assumptions about a Gym Battle that is only announced, for `rehearsal:plan` (docs/REHEARSAL.md). Pure: no I/O.

/** First Extra Battle, and the first one with the supereffective rule and, in No. 5, a quarter more HP. */
const EXTRA = 4, LATE = 7;
const clauses = (rule) => (rule ?? "").split(";").map((c) => c.trim()).filter((c) => c && !/^no rules?$/i.test(c));
const LATE_CLAUSE = /super ?effective/i;

/** Each changes one battle of a challenge-export. Several can be combined. */
export const CHANGES = {
  /** No. 5's HP: 1.25 times No. 4's from C7 on. */
  hp: (b) => (b.circuit < LATE ? b : { ...b, units: b.units.map((u) => ({ ...u, hp: Math.round(u.hp * 1.25) })) }),
  /** No. 5's +50% for supereffective attacks from C7 on. */
  bonus: (b) => (b.circuit < LATE ? b : { ...b, rule: [...clauses(b.rule), "ally supereffective power ↑5"].join("; ") }),
  /** No physical damage in every Extra Battle, instead of a rule that changes from leader to leader. */
  special: (b) => (b.circuit < EXTRA ? b : { ...b, rule: ["Zero physical damage", ...clauses(b.rule).filter((c) => LATE_CLAUSE.test(c))].join("; ") }),
  /** Bosses without passives: a practice datamine has those of No. 5's leaders, which say nothing about the next ones. */
  plain: (b) => ({ ...b, units: b.units.map((u) => ({ ...u, passives: [], adjustments: [], damageReduction: null, focus: null })) }),
};

/** `exported` with each change of `names` ("hp,bonus"). */
export function whatIf(exported, names) {
  const changes = names.split(",").map((n) => n.trim()).filter(Boolean).map((n) => { if (!CHANGES[n]) throw new Error(`Unknown change "${n}". There are: ${Object.keys(CHANGES).join(", ")}.`); return CHANGES[n]; });
  return { ...exported, battles: exported.battles.map((b) => changes.reduce((now, change) => change(now), b)) };
}

/** Rosters with other levels. `cap` = "3:2": at most 3/5, except for the first 2 players. `give` = "084|0025|2:3": everyone has at least 3/5 of it.
 * @param {any[]} members @param {{ cap?: string, give?: string }} levels @param {(id: string, level: number, had: any) => any} make */
export function otherLevels(members, { cap, give = "" }, make) {
  const [most, spared = 0] = (cap ?? "").split(":").map(Number), given = give.split(",").filter(Boolean).map((g) => { const at = g.lastIndexOf(":"); return [g.slice(0, at), Number(g.slice(at + 1))]; });
  return members.map((m, i) => {
    const pairs = new Map(m.pairs.map((p) => [p.pairId, !most || i < spared ? p : make(p.pairId, Math.min(p.level, most), p)]));
    for (const [id, level] of given) if (!((pairs.get(id)?.level ?? 0) >= level)) pairs.set(id, make(id, level, null));
    return { ...m, pairs: [...pairs.values()] };
  });
}
