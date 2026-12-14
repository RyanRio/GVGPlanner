// Damage from reported remaining HP, shared by the planner's Damage log and the Discord bot.
// Reports use the planner's camelCase shape: { id, attemptId, leaderSlot, circuit, memberId,
// purpose, tickets, team, status, cleared, hp: { center, left, right }, updatedAt }.
import { statsFor, unitMaxHp } from "./run-result.mjs";

export const POSITIONS = ["center", "left", "right"];
const counts = (r) => r.status === "completed" || r.status === "in_progress";

/** One battle's counted reports in play order: planned rotation order first, then unplanned by time. */
export function orderCellReports(attemptIds, reports, slot, circuit) {
  const order = new Map((attemptIds ?? []).map((id, i) => [id, i]));
  return reports
    .filter((r) => r.leaderSlot === slot && r.circuit === circuit && counts(r))
    .sort((a, b) => {
      const ia = order.get(a.attemptId) ?? Number.MAX_SAFE_INTEGER;
      const ib = order.get(b.attemptId) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib || String(a.updatedAt ?? "").localeCompare(String(b.updatedAt ?? "")) || String(a.id).localeCompare(String(b.id));
    });
}

/**
 * Damage per report along one battle's HP chain, starting from full HP. Damage is the drop in
 * remaining HP since the previous report (a clear counts as zero left); unknown HP gives null.
 */
export function chainDamage(startHp, ordered) {
  let before = { ...startHp };
  const entries = [];
  for (const report of ordered) {
    const after = report.cleared ? { center: 0, left: 0, right: 0 } : { ...report.hp };
    const reportedNothing = !report.cleared && POSITIONS.every((p) => report.hp?.[p] === null || report.hp?.[p] === undefined);
    // An in-progress report without HP says nothing about damage yet; keep the chain intact.
    if (report.status === "in_progress" && reportedNothing) {
      entries.push({ report, damage: { center: null, left: null, right: null }, total: 0, complete: false, lowerBound: false, perTicket: null, hpAfter: { ...before } });
      continue;
    }
    const damage = Object.fromEntries(
      POSITIONS.map((p) => [p, before[p] != null && after[p] != null ? Math.max(0, before[p] - after[p]) : null]),
    );
    const total = POSITIONS.reduce((s, p) => s + (damage[p] ?? 0), 0);
    const complete = POSITIONS.every((p) => damage[p] !== null);
    // A clear or a side brought to 0 only shows a minimum: the team could have done more (thread C analysis).
    const lowerBound = Boolean(report.cleared) || POSITIONS.some((p) => after[p] === 0);
    entries.push({ report, damage, total, complete, lowerBound, perTicket: complete && report.tickets > 0 ? total / report.tickets : null, hpAfter: after });
    before = after;
  }
  return entries;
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
  const tickets = entries.reduce((s, e) => s + e.report.tickets, 0);
  const damage = entries.reduce((s, e) => s + e.total, 0);
  const center = entries.reduce((s, e) => s + e.damage.center, 0);
  const rates = entries.map((e) => e.perTicket);
  return {
    attempts: entries.length,
    tickets,
    perTicket: tickets ? damage / tickets : null,
    centerPerTicket: tickets ? center / tickets : null,
    min: Math.min(...rates),
    max: Math.max(...rates),
    // A side that died caps total damage (overkill is lost); a dead center caps center damage.
    sidesDown: entries.some((e) => sidesDown(e.hpAfter)),
    centerDown: entries.some((e) => e.hpAfter.center === 0),
  };
}

/**
 * Compare a run's damage per ticket with earlier completed runs on the same leader (any circuit),
 * in absolute HP so runs on circuits with different HP and points compare fairly. Basis: the same
 * team (saved team incl. alternates, else the exact pairs); failing that, other teams on this
 * leader; failing that, none. Runs with the same ticket count are preferred when there are any.
 *
 * Early circuits often kill the sides with damage to spare, so total damage per ticket undercounts
 * what a team can do. When a side died (in this run or the runs compared against), the comparison
 * is made on center damage per ticket instead (`mode: "center"`), with total shown alongside.
 *
 * run: { leaderSlot, circuit, tickets, purpose, team, damage, hpBefore, hpAfter, excludeAttemptId }
 * Returns { damage, perTicket, center, mode: "total"|"center", sidesDown, centerDown, basis:
 *           "team"|"leader"|"none", team, reference, sameTickets, ratio, centerRatio, expectedScore,
 *           points, others } (others: per-team rows on this leader, best first).
 */
export function compareRun(run, { reports, cells = [], roundStats, templates = [] }) {
  const perTicket = run.damage != null && run.tickets > 0 ? run.damage / run.tickets : null;
  const center = run.hpBefore?.center != null && run.hpAfter?.center != null ? Math.max(0, run.hpBefore.center - run.hpAfter.center) : null;
  const centerPerTicket = center != null && run.tickets > 0 ? center / run.tickets : null;
  const orderOf = (slot, circuit) => cells.find((c) => c.leaderSlot === slot && c.circuit === circuit)?.attemptIds ?? [];
  const circuits = [...new Set(reports.filter((r) => r.leaderSlot === run.leaderSlot).map((r) => r.circuit))];
  const history = circuits.flatMap((circuit) => {
    const full = unitMaxHp(roundStats, circuit);
    return full ? chainDamage(full, orderCellReports(orderOf(run.leaderSlot, circuit), reports, run.leaderSlot, circuit)) : [];
  }).filter((e) =>
    e.complete && e.report.status === "completed" && e.report.tickets > 0 && e.report.purpose === run.purpose &&
    !(run.excludeAttemptId && e.report.attemptId === run.excludeAttemptId));

  const saved = run.team?.length ? savedTeamFor(run.team, run.purpose, templates) : null;
  const isThisTeam = (team) => (run.team?.length ? (saved ? reportMatchesTeam(saved, team) : sameSet(team, run.team)) : false);
  const own = history.filter((e) => isThisTeam(e.report.team));
  const pool = own.length ? own : history;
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
  const full = unitMaxHp(roundStats, run.circuit);
  const fullTotal = full ? full.center + full.left + full.right : 0;
  const expectedScore = reference?.perTicket != null && stats?.points && fullTotal
    ? Math.round(Math.min(1, (reference.perTicket * run.tickets) / fullTotal) * stats.points)
    : null;
  const runSidesDown = sidesDown(run.hpAfter);
  const mode = (runSidesDown || reference?.sidesDown) && centerPerTicket != null && reference?.centerPerTicket ? "center" : "total";
  return {
    damage: run.damage ?? null,
    perTicket,
    center,
    centerPerTicket,
    mode,
    sidesDown: runSidesDown,
    centerDown: run.hpAfter?.center === 0,
    centerRatio: centerPerTicket != null && reference?.centerPerTicket ? centerPerTicket / reference.centerPerTicket : null,
    basis: !history.length ? "none" : own.length ? "team" : "leader",
    team: saved ? { name: saved.name } : run.team?.length ? { name: null } : null,
    reference,
    sameTickets: sameTicketPool.length > 0,
    ratio: perTicket != null && reference?.perTicket ? perTicket / reference.perTicket : null,
    expectedScore,
    points: stats?.points ?? null,
    others: others.slice(0, 5),
  };
}

const fmt = (v) => (v == null ? "?" : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v)));

const change = (ratio) => {
  const pct = Math.round((ratio - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%, ${Math.abs(pct) <= 10 ? "in line" : pct > 0 ? "higher" : "lower"}`;
};

/** Discord lines for a comparison. */
export function describeComparison(c, { leaderName = "this leader", runScore = null } = {}) {
  if (c.basis === "none") return [`📊 No earlier ${leaderName} runs with known damage to compare against yet.`];
  const lines = [];
  const teamLabel = c.team?.name ? `**${c.team.name}**` : c.team ? "this lineup" : null;
  const ref = c.reference;
  const sample = `${ref.attempts} run${ref.attempts === 1 ? "" : "s"}${c.sameTickets ? "" : ", other ticket counts"}`;
  const refRate = c.mode === "center" ? `center ${ref.centerDown ? "≥" : ""}${fmt(ref.centerPerTicket)}/ticket` : `${fmt(ref.perTicket)}/ticket`;
  if (c.basis === "team") lines.push(`📊 ${teamLabel} on ${leaderName} before: **${refRate}** (${sample}${ref.attempts > 1 && c.mode === "total" ? `, ${fmt(ref.min)}–${fmt(ref.max)}` : ""}).`);
  else
    lines.push(
      `📊 ${teamLabel ? `No earlier ${leaderName} runs with ${teamLabel}; c` : "No team on this run; c"}omparing with all ${leaderName} runs: **${refRate}** (${sample}).`,
    );
  if (c.mode === "center") {
    const who = [c.sidesDown ? "this run" : null, ref.sidesDown ? "earlier runs" : null].filter(Boolean).join(" and ");
    lines.push(
      `Sides went down in ${who}, so total damage undercounts (overkill is lost); comparing **center** damage: this run **${c.centerDown ? "≥" : ""}${fmt(c.centerPerTicket)}/ticket** → ${change(c.centerRatio)}.`,
    );
    if (c.centerDown || ref.centerDown)
      lines.push(`(≥: the center died${c.centerDown && ref.centerDown ? " in both" : c.centerDown ? " in this run" : " in earlier runs"}, so that figure is a minimum.)`);
    if (c.perTicket != null) lines.push(`Total: ${fmt(c.perTicket)}/ticket vs ${fmt(ref.perTicket)}/ticket before.`);
  } else if (c.perTicket == null) lines.push("This run's damage is unknown (no score or HP), so it can't be compared.");
  else {
    lines.push(`This run: **${fmt(c.perTicket)}/ticket** (${fmt(c.damage)} total) → ${change(c.ratio)}.`);
    if (c.expectedScore != null) lines.push(`At this circuit that rate would score about ${c.expectedScore.toLocaleString("en-US")}${runScore != null ? ` (you got ${runScore.toLocaleString("en-US")})` : ""}.`);
  }
  if (c.basis === "leader" && c.others.length)
    lines.push(`Teams on ${leaderName}: ${c.others.map((o) => `${o.name ?? "unsaved lineup"} ${fmt(c.mode === "center" ? o.centerPerTicket : o.perTicket)}/t${c.mode === "center" ? " center" : ""} (${o.attempts})`).join(" · ")}`);
  return lines;
}
