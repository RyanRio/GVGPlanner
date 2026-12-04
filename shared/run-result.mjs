// Turns a GVG results screen (read from a screenshot or typed quickly) into a planner report draft.
// Pure: shared by the Discord bot, the Supabase Edge Function and the web app.
//
// What the results screen tells us:
// - "Challenge <Leader>" header → leader slot.
// - Base score = the circuit's clear points (datamine tiers), so it identifies the circuit
//   (the last tier, e.g. 450,000 = C15 "and onward", is shared by every later circuit).
// - Score obtained = base score × fraction of the circuit's combined HP dealt this run
//   (more precise than the rounded "Damage dealt %" line).
// - Three bars, top to bottom = center (the leader), then the two sides: HP % left,
//   with this run's damage shown as the red segment. A cheer pushes the list down, so the
//   last bar can be cut off: it is then estimated (see interpretRun) and marked approximate.

const POSITIONS = ["center", "left", "right"];

/** "41/23/33", "41 23 33", "41,23,33%" → { center: 41, left: 23, right: 33 }; null if not three 0–100 numbers. */
export function parseHpPercentText(text) {
  const parts = String(text ?? "").match(/\d+(?:\.\d+)?/g);
  if (!parts || parts.length !== 3) return null;
  const values = parts.map(Number);
  if (values.some((v) => !(v >= 0 && v <= 100))) return null;
  return { center: values[0], left: values[1], right: values[2] };
}

const normalize = (s) => String(s ?? "").toLowerCase().replace(/^challenge\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Leader slot for a header like "Challenge Lt. Surge"; null when no single leader matches. */
export function matchLeader(name, leaders) {
  const wanted = normalize(name);
  if (!wanted) return null;
  const exact = leaders.filter((l) => normalize(l.name) === wanted);
  if (exact.length === 1) return exact[0].slot;
  const partial = leaders.filter((l) => normalize(l.name).includes(wanted) || wanted.includes(normalize(l.name)));
  return partial.length === 1 ? partial[0].slot : null;
}

/** Stats for a circuit: the exact round, else the latest earlier round (later circuits repeat the last tier). */
export function statsFor(roundStats, circuit) {
  const sorted = [...(roundStats ?? [])].sort((a, b) => a.roundNumber - b.roundNumber);
  return sorted.find((r) => r.roundNumber === circuit) ?? [...sorted].reverse().find((r) => r.roundNumber <= circuit) ?? null;
}

export function unitMaxHp(roundStats, circuit) {
  const s = statsFor(roundStats, circuit);
  return s ? { center: s.middleHp, left: s.sideHp, right: s.sideHp } : null;
}

/** Circuits whose clear points equal the base score (all circuits from the last tier on, up to circuitCount). */
export function circuitsForBaseScore(baseScore, roundStats, circuitCount = 60) {
  if (!Number.isFinite(baseScore) || baseScore <= 0) return [];
  const sorted = [...(roundStats ?? [])].sort((a, b) => a.roundNumber - b.roundNumber);
  const last = sorted[sorted.length - 1];
  const out = sorted.filter((r) => Math.round(r.points) === Math.round(baseScore)).map((r) => r.roundNumber);
  if (last && Math.round(last.points) === Math.round(baseScore))
    for (let c = last.roundNumber + 1; c <= circuitCount; c += 1) out.push(c);
  return out;
}

/** A misread base score (one digit off a known tier, e.g. an italic 1 read as 7) → that tier. */
export function snapBaseScore(baseScore, roundStats) {
  if (!Number.isFinite(baseScore)) return null;
  const text = String(Math.round(baseScore));
  const tiers = [...new Set((roundStats ?? []).map((r) => Math.round(r.points)))];
  if (tiers.includes(Math.round(baseScore))) return Math.round(baseScore);
  const near = tiers.filter((t) => {
    const s = String(t);
    if (s.length !== text.length) return false;
    let diff = 0;
    for (let i = 0; i < s.length; i += 1) if (s[i] !== text[i]) diff += 1;
    return diff === 1;
  });
  return near.length === 1 ? near[0] : null;
}

/** Fraction of the circuit's combined HP dealt this run, from the score line. */
export function damageFraction(score, baseScore) {
  if (!Number.isFinite(score) || !Number.isFinite(baseScore) || baseScore <= 0 || score < 0) return null;
  return Math.min(1, score / baseScore);
}

/** Absolute HP left per unit from percentages (rounded to whole HP). */
export function hpFromPercent(percent, max) {
  if (!percent || !max) return { center: null, left: null, right: null };
  const out = {};
  for (const p of POSITIONS)
    out[p] = Number.isFinite(percent[p]) ? Math.round((percent[p] / 100) * max[p]) : null;
  return out;
}

const sum = (hp) => POSITIONS.reduce((s, p) => s + (hp[p] ?? 0), 0);

/**
 * Interpret a results screen for one circuit.
 * extraction: { leaderName, tickets, baseScore, score, units: [{ hpPercent, damagePercent? }] (top→bottom), cleared? }
 * context: { leaders: [{slot,name}], roundStats: [{roundNumber, points, middleHp, sideHp}], circuitCount,
 *            openCircuit?: (slot, candidates) => number|null, previousHp?: (slot, circuit) => {center,left,right}|null }
 */
export function interpretRun(extraction, context) {
  const warnings = [];
  const leaderSlot = matchLeader(extraction.leaderName, context.leaders ?? []);
  if (!leaderSlot) warnings.push(`Couldn't match leader "${extraction.leaderName ?? "?"}"; pick it below.`);

  let baseScore = extraction.baseScore ?? null;
  const snapped = snapBaseScore(baseScore, context.roundStats);
  if (snapped !== null && snapped !== baseScore) {
    warnings.push(`Read base score ${baseScore} as ${snapped}.`);
    baseScore = snapped;
  }
  const candidates = circuitsForBaseScore(baseScore, context.roundStats, context.circuitCount);
  let circuit = candidates.length === 1 ? candidates[0] : null;
  if (!circuit && candidates.length > 1 && leaderSlot && context.openCircuit)
    circuit = context.openCircuit(leaderSlot, candidates) ?? null;
  if (!candidates.length) warnings.push("Base score doesn't match a circuit tier; check the circuit.");

  const units = extraction.units ?? [];
  const fraction = damageFraction(extraction.score, baseScore);
  const max = circuit ? unitMaxHp(context.roundStats, circuit) : null;
  const damage = fraction !== null && max ? Math.round(fraction * sum(max)) : null;
  const previous = leaderSlot && circuit && context.previousHp ? context.previousHp(leaderSlot, circuit) : null;

  let hpPercent = units.length === 3
    ? Object.fromEntries(POSITIONS.map((p, i) => [p, Number(units[i]?.hpPercent)]))
    : null;
  // Right side cut off (center + left read): from the score when the last HP is known, else
  // the same as the other side.
  const estimated = [];
  let estimatedFromScore = false;
  if (units.length === 2 && !extraction.cleared) {
    hpPercent = { center: Number(units[0]?.hpPercent), left: Number(units[1]?.hpPercent), right: null };
    const known = hpFromPercent(hpPercent, max);
    const usable = damage !== null && max && previous && POSITIONS.every((p) => Number.isFinite(previous[p])) && Number.isFinite(known.center) && Number.isFinite(known.left);
    // Unclamped estimate; if it's far outside 0..last HP, the last report doesn't fit this run.
    const raw = usable ? previous.right - (damage - (previous.center - known.center + (previous.left - known.left))) : null;
    const slack = max ? 0.05 * max.right : 0;
    if (usable && raw >= -slack && raw <= previous.right + slack) {
      hpPercent.right = Math.round((1000 * Math.min(previous.right, Math.max(0, raw))) / max.right) / 10;
      estimatedFromScore = true;
      warnings.push(`Right side cut off; estimated ${hpPercent.right}% from the score and the last reported HP.`);
    } else {
      hpPercent.right = hpPercent.left;
      warnings.push(`Right side cut off; assumed ${hpPercent.right}% like the left side. Check it before saving.`);
    }
    estimated.push("right");
  }
  const cleared = Boolean(extraction.cleared) || Boolean(hpPercent && POSITIONS.every((p) => hpPercent[p] === 0));
  if (!hpPercent && !cleared) warnings.push(`Read ${units.length} of 3 HP bars; check the HP before saving.`);

  const tickets = [1, 2, 3].includes(extraction.tickets) ? extraction.tickets : null;
  if (!tickets) warnings.push("Ticket count not read; using the planned cost.");

  const hp = cleared ? { center: 0, left: 0, right: 0 } : hpFromPercent(hpPercent, max);

  // Cross-checks: the red segments and the HP change since the last report should match the score.
  if (damage !== null && max && !cleared && units.length === 3 && units.every((u) => Number.isFinite(u?.damagePercent))) {
    const fromBars = POSITIONS.reduce((s, p, i) => s + (units[i].damagePercent / 100) * max[p], 0);
    if (Math.abs(fromBars - damage) > 0.05 * sum(max)) warnings.push("HP bars and score disagree; double-check the numbers.");
  }
  if (damage !== null && previous && !cleared && !estimatedFromScore && POSITIONS.every((p) => Number.isFinite(previous[p]) && Number.isFinite(hp[p]))) {
    const fromHp = sum(previous) - sum(hp);
    if (Math.abs(fromHp - damage) > 0.05 * sum(max)) warnings.push("This doesn't follow from the last reported HP; was a run missed?");
  }
  return { leaderSlot, circuit, circuitCandidates: candidates, tickets, cleared, hpPercent, hpEstimated: cleared ? [] : estimated, hp, damage, damageFraction: fraction, score: extraction.score ?? null, baseScore, warnings };
}

/** One-line summary for confirm cards and receipts. */
export function describeRun(run, leaderName) {
  const pct = (p) => (Number.isFinite(run.hpPercent[p]) ? `${run.hpEstimated?.includes(p) ? "~" : ""}${run.hpPercent[p]}%` : "?");
  const hp = run.cleared ? "CLEARED" : run.hpPercent ? `HP left ${pct("center")} / ${pct("left")} / ${pct("right")}` : "HP unknown";
  const dmg = run.damageFraction !== null && run.damageFraction !== undefined ? ` · dealt ${(run.damageFraction * 100).toFixed(1)}%${run.damage ? ` (${run.damage.toLocaleString("en-US")})` : ""}` : "";
  return `${leaderName ?? "Leader ?"} · C${run.circuit ?? "?"} · ${run.tickets ?? "?"}t · ${hp}${dmg}`;
}
