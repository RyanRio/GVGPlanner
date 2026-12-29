// Damage from reported remaining HP, shared by the planner's Damage log and the Discord bot.
// Reports use the planner's camelCase shape: { id, attemptId, leaderSlot, circuit, memberId,
// purpose, tickets, team, status, cleared, hp: { center, left, right }, updatedAt }.
import { statsFor, unitMaxHp } from "./run-result.mjs";
import { inCrew, stepCovers } from "./opening-lineup.mjs";

export const POSITIONS = ["center", "left", "right"];
const counts = (r) => r.status === "completed" || r.status === "in_progress";

/** HP left on all enemies together; null while one of them isn't known. */
const hpLeft = (r) => {
  const left = r.cleared ? [0] : POSITIONS.map((p) => r.hp?.[p] ?? null);
  return left.includes(null) ? null : left.reduce((sum, hp) => sum + hp, 0);
};

/**
 * One battle's counted reports in play order: planned rotation order first, then unplanned by time. Enemies never get HP back, so where
 * that order would make it rise, the reports with known HP go by the HP they left. (A report's time changes with every correction.)
 */
export function orderCellReports(attemptIds, reports, slot, circuit) {
  const order = new Map((attemptIds ?? []).map((id, i) => [id, i]));
  const listed = reports
    .filter((r) => r.leaderSlot === slot && r.circuit === circuit && counts(r))
    .sort((a, b) => {
      const ia = order.get(a.attemptId) ?? Number.MAX_SAFE_INTEGER;
      const ib = order.get(b.attemptId) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib || String(a.updatedAt ?? "").localeCompare(String(b.updatedAt ?? "")) || String(a.id).localeCompare(String(b.id));
    });
  const byHp = listed.filter((r) => hpLeft(r) !== null).sort((a, b) => hpLeft(b) - hpLeft(a));
  return listed.map((r) => (hpLeft(r) === null ? r : byHp.shift()));
}

const noFlags = () => ({ center: false, left: false, right: false });

/**
 * Damage per report along one battle's HP chain, starting from full HP. Damage is the drop in
 * remaining HP since the previous report (a clear counts as zero left); unknown HP gives null.
 *
 * Per enemy: `killed` = it went from alive to 0 HP in this run, so its damage is only a minimum
 * (overkill is lost); `exact` = it survived the run, so its damage is exactly what the team did to
 * it. An enemy that was already dead is neither. Kills cap only that enemy: damage to the enemies
 * that survived the same run stays exact.
 */
export function chainDamage(startHp, ordered) {
  let before = { ...startHp };
  const entries = [];
  for (const report of ordered) {
    const after = report.cleared ? { center: 0, left: 0, right: 0 } : { ...report.hp };
    const reportedNothing = !report.cleared && POSITIONS.every((p) => report.hp?.[p] === null || report.hp?.[p] === undefined);
    // An in-progress report without HP says nothing about damage yet; keep the chain intact.
    if (report.status === "in_progress" && reportedNothing) {
      entries.push({ report, damage: { center: null, left: null, right: null }, total: 0, complete: false, lowerBound: false, killed: noFlags(), exact: noFlags(), perTicket: null, hpAfter: { ...before }, tentative: null });
      continue;
    }
    const damage = Object.fromEntries(
      POSITIONS.map((p) => [p, before[p] != null && after[p] != null ? Math.max(0, before[p] - after[p]) : null]),
    );
    const total = POSITIONS.reduce((s, p) => s + (damage[p] ?? 0), 0);
    const complete = POSITIONS.every((p) => damage[p] !== null);
    const killed = Object.fromEntries(POSITIONS.map((p) => [p, damage[p] !== null && after[p] === 0 && before[p] > 0]));
    const exact = Object.fromEntries(POSITIONS.map((p) => [p, damage[p] !== null && after[p] > 0]));
    // Some damage is only a minimum (a clear, or an enemy brought to 0); see killed/exact for which.
    const lowerBound = Boolean(report.cleared) || POSITIONS.some((p) => after[p] === 0);
    entries.push({ report, damage, total, complete, lowerBound, killed, exact, perTicket: complete && report.tickets > 0 ? total / report.tickets : null, hpAfter: after, tentative: null });
    before = after;
  }
  return entries;
}

/* ---------------- Tentative runs ---------------- */

/** Score total vs HP-chain total may differ by this share of the circuit's full HP (as in run-result.mjs). */
export const TENTATIVE_TOLERANCE = 0.05;

const scoreOf = (scores, id) => (scores instanceof Map ? scores.get(id) : scores?.[id]) ?? null;

/** Damage the results screen's score says the run dealt: score ÷ base score × the circuit's full HP. */
export function scoreDamage(score, fullTotal, points = null) {
  const base = score?.baseScore ?? points;
  if (!score || !Number.isFinite(Number(score.score)) || !(base > 0) || !(fullTotal > 0)) return null;
  return Math.min(1, Number(score.score) / base) * fullTotal;
}

/**
 * Is a run tentative? Tentative runs are recorded and shown, but left out of everything that works
 * out how much damage a team does. Returns null, or { reason, text }:
 * - "uncertain": someone marked the report as possibly wrong (wrong team, missing damage);
 * - "unplanned": no planned attempt (planned === false);
 * - "mismatch": the score total and the HP-chain total disagree by more than 5% of full HP.
 */
export function tentativeReason({ uncertain = false, planned = true, chainTotal = null, scoreTotal = null, fullTotal = null }) {
  if (uncertain) return { reason: "uncertain", text: "marked as uncertain" };
  if (planned === false) return { reason: "unplanned", text: "unplanned run" };
  if (chainTotal != null && scoreTotal != null && fullTotal > 0 && Math.abs(chainTotal - scoreTotal) > TENTATIVE_TOLERANCE * fullTotal)
    return { reason: "mismatch", text: `score says ${fmt(scoreTotal)}, HP drop ${fmt(chainTotal)}` };
  return null;
}

/**
 * Was this report planned? A planned attempt of the battle plan, or a run by an opening-lineup crew
 * member on a battle of their step (group work). plannedIds null/empty = no plan to check against.
 */
export function isPlannedReport(report, plannedIds, opening = []) {
  if (!plannedIds || !plannedIds.size) return true;
  if (plannedIds.has(report.attemptId)) return true;
  return (opening ?? []).some((s) => stepCovers(s, report.leaderSlot, report.circuit) && inCrew(s, report.memberId));
}

/**
 * Set `tentative` on one battle's chain entries. options: { plannedIds: Set|null, opening, scores
 * (Map or object by report id: { score, baseScore }), fullHp: { center, left, right }, points }.
 */
export function markTentative(entries, { plannedIds = null, opening = [], scores = null, fullHp = null, points = null } = {}) {
  const fullTotal = fullHp ? POSITIONS.reduce((s, p) => s + (fullHp[p] ?? 0), 0) : null;
  for (const e of entries) {
    if (!["completed", "in_progress"].includes(e.report.status)) continue;
    e.tentative = tentativeReason({
      uncertain: Boolean(e.report.uncertain),
      planned: isPlannedReport(e.report, plannedIds, opening),
      chainTotal: e.complete ? e.total : null,
      scoreTotal: scoreDamage(scoreOf(scores, e.report.id), fullTotal, points),
      fullTotal,
    });
  }
  return entries;
}

/**
 * Every battle's chain for one challenge's reports, tentative runs marked. data: { reports, cells:
 * [{ leaderSlot, circuit, attemptIds }], roundStats, scores?, opening? }. Battles without HP data are skipped.
 */
export function challengeEntries({ reports, cells = [], roundStats, scores = null, opening = [] }, leaderSlot = null) {
  const plannedIds = new Set(cells.flatMap((c) => c.attemptIds ?? []));
  const battles = [...new Set(reports.filter((r) => leaderSlot == null || r.leaderSlot === leaderSlot).map((r) => `${r.leaderSlot}:${r.circuit}`))];
  return battles.flatMap((key) => {
    const [slot, circuit] = key.split(":").map(Number);
    const full = unitMaxHp(roundStats, circuit);
    if (!full) return [];
    const order = cells.find((c) => c.leaderSlot === slot && c.circuit === circuit)?.attemptIds ?? [];
    return markTentative(chainDamage(full, orderCellReports(order, reports, slot, circuit)), {
      plannedIds, opening, scores, fullHp: full, points: statsFor(roundStats, circuit)?.points ?? null,
    });
  });
}

/* ---------------- Per-enemy damage summaries ---------------- */

/**
 * Center, per-side and total damage over runs, from per-enemy exact values: a value is exact when
 * that enemy survived the run. When there is no exact value, the killed values give a floor
 * (atLeast). Tentative runs are left out. perTicket: Σ damage ÷ Σ tickets; otherwise the mean per run.
 * Each part: { value: number|null, atLeast: boolean, samples }.
 */
export function enemySummary(entries, { perTicket = false } = {}) {
  const usable = entries.filter((e) => !e.tentative && e.report.tickets > 0);
  const part = (pick) => {
    const exact = [], floor = [];
    for (const e of usable) for (const s of pick(e)) (s.exact ? exact : floor).push({ value: s.value, tickets: e.report.tickets });
    const list = exact.length ? exact : floor;
    if (!list.length) return { value: null, atLeast: false, samples: 0 };
    const sum = list.reduce((s, x) => s + x.value, 0);
    const value = perTicket ? sum / list.reduce((s, x) => s + x.tickets, 0) : sum / list.length;
    return { value, atLeast: !exact.length, samples: list.length };
  };
  const hit = (e, p) => (e.damage[p] !== null && (e.exact?.[p] || e.killed?.[p]) ? [{ value: e.damage[p], exact: Boolean(e.exact?.[p]) }] : []);
  return {
    center: part((e) => hit(e, "center")),
    side: part((e) => [...hit(e, "left"), ...hit(e, "right")]),
    total: part((e) => (e.complete ? [{ value: e.total, exact: !POSITIONS.some((p) => e.killed?.[p]) }] : [])),
  };
}

/** "center 14.0M · left ≥10.0M (killed) · right ≥10.0M (killed)" (unknown positions are left out). */
export function describeHits(damage, killed) {
  return POSITIONS.filter((p) => damage?.[p] != null)
    .map((p) => `${p} ${killed?.[p] ? `≥${fmt(damage[p])} (killed)` : fmt(damage[p])}`)
    .join(" · ");
}

/** "Pasio Gym Battle No. 5" → "No. 5"; other names unchanged. */
export function challengeShortName(name) {
  const m = /No\.?\s*(\d+)/i.exec(String(name ?? ""));
  return m ? `No. ${m[1]}` : String(name ?? "an earlier challenge");
}

/**
 * Did a setup run before this run in its battle? A run reported for the first time comes after
 * everything already reported there, so any counted setup report on the battle counts. A run that
 * already has a report keeps its place in the battle's play order (planned rotation order, then
 * unplanned by time) and only setups ahead of it count. Its own report never counts. This is only a
 * default the submitter can override. run: { leaderSlot, circuit, attemptId? }
 */
export function setupRanBefore(attemptIds, reports, run) {
  const battle = reports.filter((r) => r.leaderSlot === run.leaderSlot && r.circuit === run.circuit && counts(r));
  const own = run.attemptId ? battle.find((r) => r.attemptId === run.attemptId) : null;
  if (!own) return battle.some((r) => r.purpose === "setup");
  const ordered = orderCellReports(attemptIds, battle, run.leaderSlot, run.circuit);
  return ordered.slice(0, ordered.indexOf(own)).some((r) => r.purpose === "setup");
}

/** A report used this team when every slot is covered by its primary pair or an alternate. */
export function reportMatchesTeam(team, reportTeam) {
  if (!reportTeam || reportTeam.length !== team.slots.length) return false;
  const remaining = new Set(reportTeam);
  for (const slot of team.slots) {
    const hit = [slot.pairId, ...(slot.alternates ?? [])].find((id) => remaining.has(id));
    if (!hit) return false;
    remaining.delete(hit);
  }
  return true;
}

/** The saved team a lineup is, preferring one saved for the same kind of run (attack vs setup/cheer). */
export function savedTeamFor(pairIds, purpose, templates) {
  const matches = (templates ?? []).filter((t) => reportMatchesTeam(t, pairIds));
  return matches.find((t) => (t.purpose === "attack") === (purpose === "attack")) ?? matches[0] ?? null;
}

const sameSet = (a, b) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");

/* ---------------- Comparing a new run with past damage ---------------- */

const sidesDown = (hp) => hp?.left === 0 || hp?.right === 0;

function summarize(entries) {
  const s = enemySummary(entries, { perTicket: true });
  const used = entries.filter((e) => !e.tentative);
  const rates = used.filter((e) => e.complete && e.perTicket !== null && !POSITIONS.some((p) => e.killed?.[p])).map((e) => e.perTicket);
  return {
    attempts: used.length,
    tickets: used.reduce((s, e) => s + e.report.tickets, 0),
    // Total per ticket from runs where no enemy died; else a floor from runs with kills (totalAtLeast).
    perTicket: s.total.value,
    totalAtLeast: s.total.atLeast,
    // Center per ticket from runs the center survived (sides may have died); else a floor.
    centerPerTicket: s.center.value,
    centerAtLeast: s.center.atLeast,
    sidePerTicket: s.side.value,
    sideAtLeast: s.side.atLeast,
    min: rates.length ? Math.min(...rates) : null,
    max: rates.length ? Math.max(...rates) : null,
    sidesDown: used.some((e) => sidesDown(e.hpAfter)),
    centerDown: used.some((e) => e.hpAfter.center === 0),
  };
}

const hasDamage = (e) => POSITIONS.some((p) => e.damage[p] !== null);

/**
 * Compare a run's damage per ticket with earlier completed runs on the same leader (any circuit),
 * in absolute HP so runs on circuits with different HP and points compare fairly. Basis: the same
 * team (saved team incl. alternates, else the exact pairs) on this leader; failing that, the same
 * team in the most recent earlier challenge that has runs with it (`data.earlier`, any leader);
 * failing that, other teams on this leader; failing that, none. Runs with the same ticket count are
 * preferred when there are any. Tentative runs (unplanned, or score and HP disagree) are left out.
 *
 * Per enemy: an enemy that died gives only a minimum for that enemy; the enemies that survived the
 * same run are exact. Totals come from runs where nothing died. When this run's sides died, or the
 * reference total is only a floor, the comparison is made on center damage per ticket (`mode: "center"`).
 *
 * run: { leaderSlot, circuit, tickets, purpose, team, damage, hpBefore, hpAfter, excludeAttemptId,
 *        planned? (false = unplanned), scoreDamage? (from the results screen) }
 * data: { reports, cells, roundStats, templates, scores?, opening?, earlier?: [{ name, reports, cells,
 *         roundStats, scores?, opening? }] (most recent first) }
 */
export function compareRun(run, { reports, cells = [], roundStats, templates = [], scores = null, opening = [], earlier = [] }) {
  const perTicket = run.damage != null && run.tickets > 0 ? run.damage / run.tickets : null;
  const hits = run.hpBefore && run.hpAfter
    ? Object.fromEntries(POSITIONS.map((p) => [p, run.hpBefore[p] != null && run.hpAfter[p] != null ? Math.max(0, run.hpBefore[p] - run.hpAfter[p]) : null]))
    : { center: null, left: null, right: null };
  const killed = Object.fromEntries(POSITIONS.map((p) => [p, hits[p] !== null && run.hpAfter?.[p] === 0 && run.hpBefore?.[p] > 0]));
  const center = hits.center;
  const centerPerTicket = center != null && run.tickets > 0 ? center / run.tickets : null;
  const full = unitMaxHp(roundStats, run.circuit);
  const fullTotal = full ? full.center + full.left + full.right : 0;
  const tentative = tentativeReason({
    planned: run.planned !== false,
    chainTotal: POSITIONS.every((p) => hits[p] !== null) ? POSITIONS.reduce((s, p) => s + hits[p], 0) : null,
    scoreTotal: run.scoreDamage ?? null,
    fullTotal,
  });

  const relevant = (e) => e.report.status === "completed" && e.report.tickets > 0 && e.report.purpose === run.purpose && hasDamage(e);
  const all = challengeEntries({ reports, cells, roundStats, scores, opening }, run.leaderSlot)
    .filter((e) => relevant(e) && !(run.excludeAttemptId && e.report.attemptId === run.excludeAttemptId));
  const history = all.filter((e) => !e.tentative);
  const leftOut = all.length - history.length;

  const saved = run.team?.length ? savedTeamFor(run.team, run.purpose, templates) : null;
  const isThisTeam = (team) => (run.team?.length ? (saved ? reportMatchesTeam(saved, team) : sameSet(team, run.team)) : false);
  const own = history.filter((e) => isThisTeam(e.report.team));
  // Same team in an earlier challenge (most recent first), for teams new to this challenge's leader.
  let from = null;
  let earlierOwn = [];
  if (!own.length && run.team?.length)
    for (const past of earlier ?? []) {
      earlierOwn = challengeEntries(past).filter((e) => relevant(e) && !e.tentative && isThisTeam(e.report.team));
      if (earlierOwn.length) { from = challengeShortName(past.name); break; }
    }
  const pool = own.length ? own : earlierOwn.length ? earlierOwn : history;
  const sameTicketPool = pool.filter((e) => e.report.tickets === run.tickets);
  const used = sameTicketPool.length ? sameTicketPool : pool;
  const reference = used.length ? summarize(used) : null;

  // Other teams on this leader, for context when this team has no history.
  const groups = new Map();
  for (const e of history) {
    if (!e.report.team?.length) continue;
    const t = savedTeamFor(e.report.team, e.report.purpose, templates);
    const key = t ? t.id : [...e.report.team].sort().join(",");
    const g = groups.get(key) ?? { name: t?.name ?? null, pairIds: e.report.team, entries: [] };
    g.entries.push(e);
    groups.set(key, g);
  }
  const others = [...groups.values()]
    .map((g) => ({ name: g.name, pairIds: g.pairIds, ...summarize(g.entries) }))
    .sort((a, b) => (b.perTicket ?? 0) - (a.perTicket ?? 0));

  const stats = statsFor(roundStats, run.circuit);
  const expectedScore = reference?.perTicket != null && stats?.points && fullTotal
    ? Math.round(Math.min(1, (reference.perTicket * run.tickets) / fullTotal) * stats.points)
    : null;
  const runSidesDown = sidesDown(run.hpAfter);
  const mode = (runSidesDown || reference?.totalAtLeast) && centerPerTicket != null && reference?.centerPerTicket ? "center" : "total";
  return {
    damage: run.damage ?? null,
    perTicket,
    center,
    centerPerTicket,
    hits,
    killed,
    mode,
    sidesDown: runSidesDown,
    centerDown: run.hpAfter?.center === 0,
    centerRatio: centerPerTicket != null && reference?.centerPerTicket ? centerPerTicket / reference.centerPerTicket : null,
    basis: own.length ? "team" : earlierOwn.length ? "earlier" : history.length ? "leader" : "none",
    from,
    team: saved ? { name: saved.name } : run.team?.length ? { name: null } : null,
    reference,
    sameTickets: sameTicketPool.length > 0,
    ratio: perTicket != null && reference?.perTicket ? perTicket / reference.perTicket : null,
    expectedScore,
    points: stats?.points ?? null,
    others: others.slice(0, 5),
    tentative,
    leftOut,
  };
}

function fmt(v) {
  return v == null ? "?" : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v));
}

const change = (ratio) => {
  const pct = Math.round((ratio - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%, ${Math.abs(pct) <= 10 ? "in line" : pct > 0 ? "higher" : "lower"}`;
};

const ge = (atLeast) => (atLeast ? "≥" : "");

/** Discord lines for a comparison. */
export function describeComparison(c, { leaderName = "this leader", runScore = null } = {}) {
  const lines = [];
  if (c.tentative) lines.push(`⚠ Tentative (${c.tentative.text}): saved and shown, but not used for team damage.`);
  if (POSITIONS.some((p) => c.hits?.[p] != null)) lines.push(`Damage: ${describeHits(c.hits, c.killed)}.`);
  if (c.basis === "none") {
    lines.push(`📊 No earlier ${leaderName} runs with known damage to compare against yet${c.leftOut ? ` (${c.leftOut} tentative left out)` : ""}.`);
    return lines;
  }
  const teamLabel = c.team?.name ? `**${c.team.name}**` : c.team ? "this lineup" : null;
  const ref = c.reference;
  const sample = `${ref.attempts} run${ref.attempts === 1 ? "" : "s"}${c.sameTickets ? "" : ", other ticket counts"}${c.basis !== "earlier" && c.leftOut ? `, ${c.leftOut} tentative left out` : ""}`;
  const refRate = c.mode === "center" ? `center ${ge(ref.centerAtLeast)}${fmt(ref.centerPerTicket)}/ticket` : `${ge(ref.totalAtLeast)}${fmt(ref.perTicket)}/ticket`;
  const range = ref.attempts > 1 && c.mode === "total" && ref.min != null && ref.max > ref.min ? `, ${fmt(ref.min)}–${fmt(ref.max)}` : "";
  if (c.basis === "team") lines.push(`📊 ${teamLabel} on ${leaderName} before: **${refRate}** (${sample}${range}).`);
  else if (c.basis === "earlier") lines.push(`📊 ${teamLabel} has no ${leaderName} runs yet; from ${c.from}: **${refRate}** (${sample}${range}).`);
  else
    lines.push(
      `📊 ${teamLabel ? `No earlier ${leaderName} runs with ${teamLabel}; c` : "No team on this run; c"}omparing with all ${leaderName} runs: **${refRate}** (${sample}).`,
    );
  if (c.mode === "center") {
    const who = [c.sidesDown ? "this run" : null, ref.totalAtLeast ? "earlier runs" : null].filter(Boolean).join(" and ");
    lines.push(`Sides died in ${who} (overkill is lost), so comparing **center** damage: this run **${ge(c.centerDown)}${fmt(c.centerPerTicket)}/ticket** → ${change(c.centerRatio)}.`);
    if (c.perTicket != null) lines.push(`Total: ${ge(c.sidesDown || c.centerDown)}${fmt(c.perTicket)}/ticket vs ${ge(ref.totalAtLeast)}${fmt(ref.perTicket)}/ticket before.`);
  } else if (c.perTicket == null) lines.push("This run's damage is unknown (no score or HP), so it can't be compared.");
  else {
    lines.push(`This run: **${ge(c.centerDown)}${fmt(c.perTicket)}/ticket** (${fmt(c.damage)} total) → ${change(c.ratio)}.`);
    if (c.expectedScore != null) lines.push(`At this circuit that rate would score ${ref.totalAtLeast ? "at least " : ""}about ${c.expectedScore.toLocaleString("en-US")}${runScore != null ? ` (you got ${runScore.toLocaleString("en-US")})` : ""}.`);
  }
  if (c.basis === "leader" && c.others.length)
    lines.push(`Teams on ${leaderName}: ${c.others.map((o) => `${o.name ?? "unsaved lineup"} ${c.mode === "center" ? `${ge(o.centerAtLeast)}${fmt(o.centerPerTicket)}` : `${ge(o.totalAtLeast)}${fmt(o.perTicket)}`}/t${c.mode === "center" ? " center" : ""} (${o.attempts})`).join(" · ")}`);
  if (lines.some((l) => !l.startsWith("Damage:") && l.includes("≥"))) lines.push("(≥: an enemy died, so that figure is a minimum.)");
  return lines;
}
