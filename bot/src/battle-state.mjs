// What a gym member wants to know about a planned attempt: is it my turn, what is left of the enemies, and what do I do. Pure.
import { leavesText, playText } from "../../shared/attempt-play-text.mjs";
import { rotationVersions, runLabel, sharedOf } from "../../shared/rotation-versions.mjs";
import { unitMaxHp } from "../../shared/run-result.mjs";
import { memberName, pendingAttempts } from "./domain.mjs";
import { previousHp } from "./run.mjs";

const SIDES = ["center", "left", "right"];
const percent = (value, max) => (value === null || value === undefined || !max ? null : Math.round((1000 * value) / max) / 10);
/** Remaining HP in % per enemy; an enemy nobody reported is null. */
export function hpPercents(hp, roundStats, circuit) {
  const max = unitMaxHp(roundStats, circuit);
  return Object.fromEntries(SIDES.map((s) => [s, percent(hp?.[s], max?.[s])]));
}
const weaknessOf = (context, slot) => context.challenge.leaders?.find((l) => l.slot === slot)?.weakness ?? "";
const nameOfLeader = (context, slot) => context.challenge.leaders?.find((l) => l.slot === slot)?.name ?? `Leader ${slot}`;
const clearedSet = (workspace) => new Set(workspace.reports.filter((r) => r.status === "completed" && r.cleared).map((r) => `${r.leader_slot}:${r.circuit}`));
const list = new Intl.ListFormat("en-US");

/** Leaders a circuit still needs, by name. */
export function leadersToGo(context, workspace, circuit) {
  const cleared = clearedSet(workspace);
  return (context.challenge.leaders ?? []).filter((l) => !cleared.has(`${l.slot}:${circuit}`)).map((l) => l.name);
}

/** What an attempt is played with (see playText), with the names from `names` (rotationNames). */
export const whatToDo = (context, slot, attempt, names) => playText(attempt.play, weaknessOf(context, slot), (key) => (names ? names.get(key) ?? null : ""));

/** { ready, status, expects }: whether it can be played now, that in words, and what earlier attempts should have left on the enemies. */
export function jobState(context, workspace, { cell, attempt, index }, open = new Set(pendingAttempts(workspace).map((p) => p.attempt.id))) {
  const { circuit, leader_slot: slot } = cell, stats = context.challenge.roundStats ?? [];
  const report = (id) => workspace.reports.find((r) => r.attemptId === id && r.status !== "void");
  const earlier = cell.attempts.slice(0, index);
  const expects = [...earlier.filter((a) => report(a.id)?.status !== "skipped").map((a) => a.play?.ends), attempt.play?.ends ? null : attempt.play?.before]
    .map((ends) => leavesText(ends && { ...ends, damage: undefined, hp: undefined }, weaknessOf(context, slot))).filter(Boolean).join(", then ");
  // A circuit opens for the whole gym once every leader of the one before is down. Reports from it, or later ones, show that it is.
  const opened = circuit === 1 || workspace.reports.some((r) => r.circuit >= circuit && ["completed", "in_progress"].includes(r.status));
  const left = opened ? [] : leadersToGo(context, workspace, circuit - 1);
  if (left.length) return { ready: false, expects, status: `Opens when C${circuit - 1} is cleared, ${left.length > 3 ? `${left.length} leaders` : list.format(left)} to go` };
  const waiting = earlier.filter((a) => open.has(a.id));
  if (waiting.length) return { ready: false, expects, status: `After ${list.format(waiting.map((a) => `${!a.memberId ? "an unassigned" : a.memberId === attempt.memberId ? "your own" : `${memberName(context, a.memberId)}'s`} ${a.purpose}`))}` };
  const hp = hpPercents(previousHp(workspace, stats, slot, circuit), stats, circuit), known = SIDES.every((s) => hp[s] !== null);
  const health = !stats.length ? "" : !known ? "HP left wasn't reported" : SIDES.every((s) => hp[s] === 100) ? "enemies at full HP" : `HP left: ${SIDES.map((s) => `${s} ${hp[s]}%`).join(", ")}`;
  return { ready: true, expects, status: ["Your turn", health].filter(Boolean).join(" · ") };
}

/** Who goes next on a battle after a report, or what its circuit still needs. */
export function whatsNext(context, workspace, slot, circuit) {
  if (clearedSet(workspace).has(`${slot}:${circuit}`)) {
    const left = leadersToGo(context, workspace, circuit);
    return left.length ? `C${circuit} still needs ${left.length > 4 ? `${left.length} leaders` : list.format(left)}.` : `Every leader of C${circuit} is down.${circuit < (context.challenge.circuitCount ?? Infinity) ? ` C${circuit + 1} is open!` : ""}`;
  }
  const next = pendingAttempts(workspace).find(({ cell }) => cell.leader_slot === slot && cell.circuit === circuit);
  if (!next) return "Nobody is planned after this, so it needs another attack.";
  const { attempt: a } = next;
  return `${a.memberId ? memberName(context, a.memberId) : "Unassigned"} · ${a.purpose} · ${a.tickets} ticket${a.tickets === 1 ? "" : "s"}`;
}
export { nameOfLeader };

/** Rotation keys as the plan has them ("<line>", or "<line>#2" for the second attack of one saved with several) → names, like the site's. */
export function rotationNames(saved) {
  const names = new Map();
  for (const [line, versions] of rotationVersions(saved)) {
    const shared = sharedOf(versions), newest = versions[0], attacks = newest.attacks ?? 1;
    const name = shared?.chain ?? (newest.name || "Untitled"), run = shared ? runLabel(shared).toLowerCase() : attacks > 1 ? "attack 1" : "";
    names.set(line, [name, run].filter(Boolean).join(" · "));
    for (let n = 2; n <= attacks; n += 1) names.set(`${line}#${n}`, `${name} · attack ${n}`);
  }
  return names;
}

/** The version and attack that a rotation key of the plan means, among `saved` (rotationTitles); null: it was deleted. */
function savedAttack(key, saved) {
  const lines = rotationVersions(saved), [, line, attack] = key.match(/^(.*)#(\d+)$/) ?? [];
  if (lines.has(key)) return { id: lines.get(key)[0].id, attack: 0 };
  return lines.has(line) ? { id: lines.get(line)[0].id, attack: Number(attack) - 1 } : null;
}
/** The grids and lucky skills that attempts are played with, by attempt id: those of their rotation, or of the moves made for them. `load` = the backend's rotationBuilds. */
export async function playedBuilds(attempts, saved, load) {
  const found = new Map(attempts.flatMap((a) => { const at = a.play?.rotation && !a.play.own && saved ? savedAttack(a.play.rotation, saved) : null; return at ? [[a.id, at]] : []; }));
  const builds = found.size && load ? await load([...new Set([...found.values()].map((f) => f.id))]) : new Map();
  return new Map(attempts.map((a) => [a.id, a.play?.own?.builds ?? (found.has(a.id) ? builds.get(found.get(a.id).id)?.[found.get(a.id).attack] : null) ?? []]));
}
