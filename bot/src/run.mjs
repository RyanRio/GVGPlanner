// Quick run submissions: a results screenshot (read by the Supabase Edge Function) or typed
// HP % becomes a report draft, shown on a confirm card before anything is saved.
import { randomBytes } from "node:crypto";
import { dayFor, mapWorkspace, openingSteps, pendingAttempts, resolveMember, stableUuid } from "./domain.mjs";
import { inCrew, stepLabel, stepsForCell } from "../../shared/opening-lineup.mjs";
import { interpretRun, parseHpPercentText, unitMaxHp, damageFraction, hpFromPercent } from "../../shared/run-result.mjs";
import { rotationsOf, teamOf } from "./run-team.mjs";
import { compareRun, describeComparison, setupRanBefore, tentativeReason } from "../../shared/damage-chain.mjs";


/** Lowest candidate circuit that this leader hasn't cleared yet (for the shared last score tier). */
export function openCircuit(workspace, slot, candidates) {
  const cleared = new Set(workspace.reports.filter((r) => r.leader_slot === slot && r.status === "completed" && r.cleared).map((r) => r.circuit));
  return candidates.find((c) => !cleared.has(c)) ?? null;
}

/** HP after the latest completed report on this battle, or full HP if nothing was reported. */
export function previousHp(workspace, roundStats, slot, circuit) {
  const last = workspace.reports
    .filter((r) => r.leader_slot === slot && r.circuit === circuit && r.status === "completed")
    .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0];
  if (last) return last.hp;
  return unitMaxHp(roundStats, circuit);
}

/** Turn typed options (hp "41/23/33", score) into the same shape as a screenshot reading. */
export function quickExtraction(options, context, leaderSlot, circuit) {
  const percent = options.hp ? parseHpPercentText(options.hp) : null;
  if (options.hp && !percent) throw new Error("HP must be three percentages: center/left/right, e.g. 41/23/33.");
  const leader = context.challenge.leaders.find((l) => l.slot === leaderSlot);
  const stats = (context.challenge.roundStats ?? []).filter((r) => r.roundNumber <= circuit).at(-1);
  return {
    leaderName: leader?.name ?? null,
    tickets: options.tickets ?? null,
    baseScore: stats?.points ?? null,
    score: options.score ?? null,
    cleared: Boolean(options.cleared),
    units: percent ? [{ hpPercent: percent.center }, { hpPercent: percent.left }, { hpPercent: percent.right }] : [],
  };
}

const squash = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Roster member whose name is closest to an OCR'd cheer name (≤2 edits, or ≤25% of the name). */
export function matchMemberName(name, members) {
  const wanted = squash(name);
  if (wanted.length < 3) return null;
  let best = null;
  for (const m of members ?? []) {
    for (const candidate of [m.name, m.id]) {
      const dist = editDistance(wanted, squash(candidate));
      if (dist <= Math.max(2, Math.floor(0.25 * wanted.length)) && (!best || dist < best.dist)) best = { member: m, dist };
    }
  }
  return best?.member ?? null;
}

/**
 * When the header can't be matched (e.g. another client language: "VS. Débora" is Clair),
 * use the player's plan: their one attack in progress, or the one leader where they have a
 * pending attempt on that leader's open circuit for this score tier.
 */
export function leaderFromPlan(workspace, memberId, candidates) {
  const running = workspace.reports.filter((r) => r.memberId === memberId && r.status === "in_progress");
  if (running.length === 1) return { slot: running[0].leader_slot, circuit: running[0].circuit };
  const options = new Map();
  for (const { cell } of pendingAttempts(workspace, memberId)) {
    if (candidates.length && !candidates.includes(cell.circuit)) continue;
    const open = openCircuit(workspace, cell.leader_slot, candidates.length ? candidates : [cell.circuit]);
    if (open === cell.circuit) options.set(cell.leader_slot, cell.circuit);
  }
  return options.size === 1 ? { slot: [...options.keys()][0], circuit: [...options.values()][0] } : null;
}

const circuitsOf = (context, workspace) =>
  Array.from({ length: context.challenge.circuitCount ?? workspace.plan.circuit_count ?? 15 }, (_, i) => i + 1);

/**
 * Leaders where this player has a planned attempt on the leader's open (first uncleared) circuit,
 * i.e. the runs they can do right now. Each: { slot, circuit, attempts }.
 */
export function openLeadersFor(context, workspace, memberId) {
  const circuits = circuitsOf(context, workspace);
  const out = [];
  for (const leader of context.challenge.leaders ?? []) {
    const circuit = openCircuit(workspace, leader.slot, circuits);
    if (!circuit) continue;
    const attempts = pendingAttempts(workspace, memberId).filter(({ cell }) => cell.leader_slot === leader.slot && cell.circuit === circuit);
    if (attempts.length) out.push({ slot: leader.slot, circuit, attempts });
  }
  return out;
}

/** Leader slot from what was typed or picked: a slot number, the leader's name or its weakness type. */
export function resolveLeaderSlot(context, value) {
  if (value === undefined || value === null || value === "") return null;
  const leaders = context.challenge.leaders ?? [];
  const text = String(value).trim();
  if (/^[1-8]$/.test(text) && leaders.some((l) => l.slot === Number(text))) return Number(text);
  const wanted = squash(text);
  const hit =
    leaders.find((l) => squash(l.name) === wanted) ??
    leaders.find((l) => squash(l.weakness) === wanted) ??
    leaders.filter((l) => squash(l.name).startsWith(wanted)).at(0);
  if (!hit) throw new Error(`No leader "${text}" in ${context.challenge.name ?? "this challenge"}. Pick one from the list: ${leaders.map((l) => l.name).join(", ")}.`);
  return hit.slot;
}

/** Autocomplete entries for leader:, your open runs first ("Blaine · C7 · your attack 2t"). */
export function leaderChoices(context, workspace, memberId, query = "") {
  const mine = new Map(openLeadersFor(context, workspace, memberId).map((o) => [o.slot, o]));
  const circuits = circuitsOf(context, workspace);
  const q = squash(query);
  return (context.challenge.leaders ?? [])
    .filter((l) => !q || squash(`${l.name}${l.weakness ?? ""}${l.slot}`).includes(q))
    .map((l) => {
      const own = mine.get(l.slot);
      const circuit = own?.circuit ?? openCircuit(workspace, l.slot, circuits);
      const first = own?.attempts[0]?.attempt;
      const detail = !circuit ? "all cleared" : first ? `C${circuit} · your ${first.purpose} ${first.tickets}t` : `C${circuit}`;
      return { name: `${l.name} · ${detail}`, value: String(l.slot), own: Boolean(own) };
    })
    .sort((a, b) => Number(b.own) - Number(a.own))
    .map(({ name, value }) => ({ name, value }));
}

/** Planned attempts this run could be: the player's pending/in-progress work on this battle. */
export function attemptChoices(workspace, memberId, slot, circuit) {
  const running = workspace.reports.filter((r) => r.memberId === memberId && r.status === "in_progress" && r.leader_slot === slot && r.circuit === circuit);
  const pending = pendingAttempts(workspace, memberId).filter(({ cell }) => cell.leader_slot === slot && cell.circuit === circuit);
  const list = [];
  for (const r of running) {
    const cell = workspace.cells.find((c) => c.leader_slot === slot && c.circuit === circuit);
    const attempt = cell?.attempts.find((a) => a.id === r.attemptId);
    list.push({ id: r.attemptId, attempt: attempt ?? { id: r.attemptId, purpose: r.purpose, tickets: r.tickets, team: r.team }, report: r, label: `In progress · ${r.purpose} ${r.tickets}t` });
  }
  for (const { attempt, index } of pending)
    if (!list.some((x) => x.id === attempt.id)) list.push({ id: attempt.id, attempt, report: null, label: `Planned #${index + 1} · ${attempt.purpose} ${attempt.tickets}t` });
  return list;
}

/**
 * Build the draft: the interpreted run, who it's for, and which attempt it completes.
 * Throws a friendly error when the run can't be placed (unknown leader/circuit).
 */
export function draftRun({ context, workspace, actorUserId, forUserId, interactionId, extraction, options = {}, source, screenshotPath = null, now }) {
  const memberId = resolveMember(context, actorUserId, forUserId);
  if (!context.actor.officer && memberId !== context.actor.memberId)
    throw new Error("Only officers may report runs for another player.");
  const roundStats = context.challenge.roundStats ?? [];
  const run = interpretRun(extraction, {
    leaders: context.challenge.leaders ?? [],
    roundStats,
    circuitCount: context.challenge.circuitCount ?? workspace.plan.circuit_count ?? 15,
    openCircuit: (slot, c) => openCircuit(workspace, slot, c),
    previousHp: (slot, circuit) => previousHp(workspace, roundStats, slot, circuit),
  });
  if (!run.leaderSlot && !options.leader) {
    const guess = leaderFromPlan(workspace, memberId, run.circuitCandidates);
    if (guess) {
      run.leaderSlot = guess.slot;
      run.circuit = run.circuit ?? guess.circuit;
      const name = context.challenge.leaders.find((l) => l.slot === guess.slot)?.name ?? `Leader ${guess.slot}`;
      run.warnings = run.warnings.filter((w) => !/match leader/.test(w));
      run.warnings.push(`Header "${extraction.leaderName ?? "?"}" isn't a leader name I know; using ${name} from your plan.`);
      if (run.hpPercent && !run.cleared) run.hp = hpFromPercent(run.hpPercent, unitMaxHp(roundStats, run.circuit));
    }
  }
  if (options.leader) run.leaderSlot = options.leader;
  if (options.circuit) run.circuit = options.circuit;
  if (options.tickets) run.tickets = options.tickets;
  if (options.cleared) { run.cleared = true; run.hp = { center: 0, left: 0, right: 0 }; }
  if ((options.leader || options.circuit) && run.hpPercent && !run.cleared)
    run.hp = hpFromPercent(run.hpPercent, unitMaxHp(roundStats, run.circuit));
  if (!run.leaderSlot) throw new Error(`${run.warnings[0] ?? "Couldn't tell the leader."} Try again with /gvg run and pick the leader.`);
  if (!run.circuit) throw new Error("Couldn't tell the circuit from the base score. Try again with /gvg run and give the circuit.");

  // cheer: (picked from the roster) wins over the name read from the screenshot.
  const cheerOption = options.cheer ? resolveCheerMember(context, options.cheer) : null;
  const cheer = cheerOption ?? (extraction.cheer ? matchMemberName(extraction.cheer, context.members) : null);
  if (extraction.cheer && !cheer) run.warnings.push(`Cheered by "${extraction.cheer}" (not matched to a roster name).`);
  const choices = attemptChoices(workspace, memberId, run.leaderSlot, run.circuit);
  // purpose: picks the setup/attack attempt when both are planned here; otherwise it's the
  // purpose of an unplanned run.
  // attemptId: the job whose Report button was pressed.
  if (options.attemptId && !choices.some((c) => c.id === options.attemptId)) throw new Error("That job is already reported, or the plan changed. Open /gvg next again.");
  const chosen = (options.attemptId ? choices.find((c) => c.id === options.attemptId) : options.purpose ? choices.find((c) => c.attempt.purpose === options.purpose) : choices[0]) ?? null;
  const skipped = Boolean(options.skipped);
  if (skipped && !choices.length)
    throw new Error(`You have nothing planned on ${context.challenge.leaders.find((l) => l.slot === run.leaderSlot)?.name ?? "that leader"} C${run.circuit} to skip.`);
  if (skipped && options.cleared) throw new Error("A skipped run can't clear the leader.");
  // Opening lineup (group effort): a crew member's run on any battle of their step is expected
  // even when the plan put them on another leader; it counts toward their lineup runs.
  const leaderName = (slot) => context.challenge.leaders.find((l) => l.slot === slot)?.name ?? `Leader ${slot}`;
  const cellSteps = stepsForCell(openingSteps(workspace), run.leaderSlot, run.circuit);
  const ownStep = cellSteps.find((s) => inCrew(s, memberId));
  const lineup = !chosen && ownStep ? stepLabel(ownStep, leaderName) : null;
  if (!ownStep && cellSteps.length && !cellSteps.some((s) => s.othersHelp)) {
    const crew = [...new Set(cellSteps.flatMap((s) => s.crew.map((c) => context.members.find((m) => m.id === c.memberId)?.name ?? c.memberId)))];
    run.warnings.push(`${leaderName(run.leaderSlot)} C${run.circuit} is in the opening lineup for ${crew.join(", ")}.`);
  }
  const day = dayFor(workspace, options.day, now);
  return {
    token: randomBytes(9).toString("base64url"),
    interactionId,
    actorUserId,
    memberId,
    run,
    choices,
    attemptId: chosen?.id ?? null,
    day,
    source,
    screenshotPath,
    note: options.notes?.trim() || "",
    notes: [run.hpEstimated?.length && !options.cleared ? `${run.hpEstimated.join("/")} HP estimated (cut off in screenshot)` : "", cheer ?`Cheer: ${cheer.name}` : extraction.cheer ? `Cheer: ${extraction.cheer}` : ""].filter(Boolean).join(" · "),
    cheer: cheer?.name ?? extraction.cheer ?? null,
    cheerMemberId: cheer?.id ?? null,
    // Filled in by the handler from the cheering player's roster (cheerPairChoices); null = unknown.
    cheerPairs: [],
    cheerPairId: null,
    // null = follow the battle's report chain (setupBefore()); true/false = set by the submitter.
    setupOverride: typeof options.setup_before === "boolean" ? options.setup_before : null,
    rotationText: options.rotation?.trim() ? options.rotation.trim().slice(0, 500) : null,
    lineup,
    // What the card asks (run-team.mjs). null = the planned team; [] = not sure.
    team: null,
    rotationId: null,
    known: null,
    teamChoices: [],
    skipped,
    purpose: options.purpose ?? null,
    extraction,
  };
}

/** Roster member for cheer: (autocomplete sends the member id; typed names are fuzzy-matched). */
export function resolveCheerMember(context, value) {
  const text = String(value ?? "").trim();
  const member = (context.members ?? []).find((m) => m.id === text) ?? matchMemberName(text, context.members);
  if (!member) throw new Error(`No roster player "${text}" to credit the cheer to. Pick one from the list.`);
  return member;
}

/** Autocomplete entries for cheer: active roster players. */
export function cheerChoices(context, query = "") {
  const q = squash(query);
  return (context.members ?? [])
    .filter((m) => m.active !== false && (!q || squash(`${m.name}${m.id}`).includes(q)))
    .map((m) => ({ name: m.name, value: m.id }));
}

/** Did a setup run before this draft's run in its battle (the submitter's choice, else from the report chain)? */
export function draftSetupBefore(draft, workspace) {
  if (draft.setupOverride !== null && draft.setupOverride !== undefined) return draft.setupOverride;
  const cell = workspace.cells.find((c) => c.leader_slot === draft.run.leaderSlot && c.circuit === draft.run.circuit);
  const choice = draft.choices.find((c) => c.id === draft.attemptId) ?? null;
  return setupRanBefore(
    (cell?.attempts ?? []).map((a) => a.id),
    workspace.reports.map((r) => ({ ...r, leaderSlot: r.leader_slot, updatedAt: r.updated_at ?? null })),
    { leaderSlot: draft.run.leaderSlot, circuit: draft.run.circuit, attemptId: choice?.id ?? null },
  );
}

/** Use the cheering player's cheer pairs: the only one is taken as the cheer pair; several are offered on the card. */
export function setCheerPairs(draft, pairs) {
  draft.cheerPairs = (pairs ?? []).filter((p) => p?.pairId).slice(0, 24);
  draft.cheerPairId = draft.cheerPairs.length === 1 ? draft.cheerPairs[0].pairId : null;
  return draft;
}

/** This run's damage: from the score when read, else the drop from the last reported HP. */
export function runDamage(run, workspace, roundStats) {
  if (run.damage != null) return run.damage;
  const before = previousHp(workspace, roundStats, run.leaderSlot, run.circuit);
  const after = run.cleared ? { center: 0, left: 0, right: 0 } : run.hp;
  const keys = ["center", "left", "right"];
  if (!before || !after || keys.some((k) => before[k] == null || after[k] == null)) return null;
  return keys.reduce((s, k) => s + Math.max(0, before[k] - after[k]), 0);
}

/**
 * Is the draft's run tentative (saved and shown, but left out of team damage)? Unplanned (no planned
 * attempt or opening-lineup step), or its score and HP drop disagree by more than 5% of full HP.
 * Returns null or { reason, text } (shared tentativeReason).
 */
export function draftTentative(draft, workspace, roundStats) {
  if (draft.skipped) return null;
  const run = draft.run;
  const before = previousHp(workspace, roundStats, run.leaderSlot, run.circuit);
  const after = run.cleared ? { center: 0, left: 0, right: 0 } : run.hp;
  const keys = ["center", "left", "right"];
  const known = before && after && keys.every((k) => before[k] != null && after[k] != null);
  const full = unitMaxHp(roundStats, run.circuit);
  return tentativeReason({
    planned: Boolean(draft.choices.find((c) => c.id === draft.attemptId)) || Boolean(draft.lineup),
    chainTotal: known ? keys.reduce((s, k) => s + Math.max(0, before[k] - after[k]), 0) : null,
    scoreTotal: run.score != null ? run.damage ?? null : null,
    fullTotal: full ? full.center + full.left + full.right : null,
  });
}

/**
 * Lines comparing the draft's damage per ticket with earlier runs on this leader: the team of the
 * attempt picked on the card (or other teams on this leader when there is none). Empty when skipped.
 * history (optional, from backend.damageHistory): { scores, earlier } — screenshot scores mark
 * earlier runs whose score and HP drop disagree as tentative; earlier challenges are the fallback
 * for a team with no runs on this leader yet. The run itself is flagged tentative when it's
 * unplanned (no planned attempt or opening-lineup step) or its score and HP drop disagree.
 */
export function comparisonLines(draft, context, workspace, templates, history = null) {
  if (draft.skipped) return [];
  const choice = draft.choices.find((c) => c.id === draft.attemptId) ?? null;
  const roundStats = context.challenge.roundStats ?? [];
  const run = draft.run;
  const tickets = run.tickets ?? choice?.attempt.tickets ?? null;
  if (!tickets) return ["📊 Can't compare: ticket count unknown (add tickets:1–3)."];
  const comparison = compareRun(
    {
      leaderSlot: run.leaderSlot,
      circuit: run.circuit,
      tickets,
      purpose: choice?.attempt.purpose ?? draft.purpose ?? "attack",
      team: teamOf(draft),
      damage: runDamage(run, workspace, roundStats),
      hpBefore: previousHp(workspace, roundStats, run.leaderSlot, run.circuit),
      hpAfter: run.cleared ? { center: 0, left: 0, right: 0 } : run.hp,
      excludeAttemptId: choice?.id ?? null,
      planned: Boolean(choice) || Boolean(draft.lineup),
      scoreDamage: run.score != null ? run.damage ?? null : null,
    },
    {
      reports: workspace.reports.map((r) => ({ ...r, leaderSlot: r.leader_slot, updatedAt: r.updated_at ?? null })),
      cells: workspace.cells.map((c) => ({ leaderSlot: c.leader_slot, circuit: c.circuit, attemptIds: (c.attempts ?? []).map((a) => a.id) })),
      roundStats,
      templates: templates ?? [],
      scores: history?.scores ?? null,
      opening: openingSteps(workspace),
      earlier: history?.earlier ?? [],
    },
  );
  const leaderName = context.challenge.leaders.find((l) => l.slot === run.leaderSlot)?.name ?? "this leader";
  const lines = describeComparison(comparison, { leaderName, runScore: run.score ?? null });
  if (!templates) lines.push("(Saved teams couldn't be loaded; matched by exact pairs.)");
  return lines;
}

/** The report + evidence to save for a confirmed draft. */
export function finalizeRun(draft, context) {
  const choice = draft.choices.find((c) => c.id === draft.attemptId) ?? null;
  if (draft.skipped && !choice) throw new Error("Pick the planned attempt you're skipping.");
  const tickets = draft.skipped ? 0 : draft.run.tickets ?? choice?.attempt.tickets;
  if (!draft.skipped && ![1, 2, 3].includes(tickets)) throw new Error("Ticket count unknown. Re-run with tickets:1–3.");
  const report = {
    attemptId: choice?.id ?? stableUuid(`${context.challenge.id}:${draft.interactionId}:attempt`),
    leaderSlot: draft.run.leaderSlot,
    circuit: draft.run.circuit,
    memberId: draft.memberId,
    purpose: choice?.attempt.purpose ?? draft.purpose ?? "attack",
    tickets,
    day: draft.day,
    team: teamOf(draft),
    status: draft.skipped ? "skipped" : "completed",
    cleared: !draft.skipped && draft.run.cleared,
    hp: draft.skipped ? { center: null, left: null, right: null } : draft.run.cleared ? { center: 0, left: 0, right: 0 } : draft.run.hp,
    notes: [[draft.note, draft.notes].filter(Boolean).join(" · ") || (draft.skipped ? "Skipped" : draft.source === "screenshot" ? "Reported from screenshot" : "Quick report"), draft.lineup ? `Lineup: ${draft.lineup}` : ""].filter(Boolean).join(" · "),
  };
  // Run context for comparing calculated with recorded damage (not for skipped runs).
  if (!draft.skipped)
    Object.assign(report, {
      setupBefore: draftSetupBefore(draft, mapWorkspace(context.workspace)),
      cheerMemberId: draft.cheerMemberId ?? null,
      cheerPairId: draft.cheerPairId ?? null,
      rotationText: draft.rotationText ?? null,
      // Only what the player picked, for the team it was picked for. Every other match is worked out from the team and tickets, so it follows later rotations.
      rotationSimulationId: (draft.rotationId && rotationsOf(draft).find((r) => r.ids.includes(draft.rotationId)) ? draft.rotationId : null),
    });
  // A removed report still holds its attempt's place (one report per attempt), so reporting it again brings that one back.
  const existing = choice?.report ?? (choice && mapWorkspace(context.workspace).reports.find((r) => r.attemptId === choice.id)) ?? null;
  const fraction = draft.run.damageFraction ?? damageFraction(draft.run.score, draft.run.baseScore);
  return {
    id: existing?.id ?? stableUuid(`${context.challenge.id}:${draft.interactionId}:report`),
    revision: existing?.revision ?? 0,
    report,
    evidence: {
      source: draft.source,
      screenshotFile: draft.screenshotPath,
      messageUrl: draft.messageUrl ?? null,
      baseScore: draft.run.baseScore,
      score: draft.run.score,
      damage: draft.run.damage,
      damageFraction: fraction,
      hpPercent: draft.run.hpPercent,
      extraction: draft.extraction,
    },
  };
}

/** In-memory drafts awaiting Confirm (the bot is one process; drafts expire after 15 min). */
export function createDraftStore(ttlMs = 15 * 60 * 1000, clock = Date.now) {
  const drafts = new Map();
  const sweep = () => { for (const [k, v] of drafts) if (v.expires < clock()) drafts.delete(k); };
  return {
    put(draft) { sweep(); drafts.set(draft.token, { draft, expires: clock() + ttlMs }); return draft.token; },
    get(token) { sweep(); return drafts.get(token)?.draft ?? null; },
    take(token) { const d = this.get(token); drafts.delete(token); return d; },
  };
}
