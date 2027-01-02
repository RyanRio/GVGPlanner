// Worker thread for a shared rotation (rotation-share.mjs): opens it as the site's rotation window does, on its own circuit and with every
// pair at full investment or at its variant's levels, and answers what its timeline shows (RotationTimeline.tsx) and the builds it uses.
// workerData: { root, dataDir, battle, sims, line, chain, templates, builds, pairs }. `battle` = backend.battleSetup(), `sims` = every
// version of the rotations in it, `line` = the linked one's, or `chain` = the linked attack chain. Answers { shared } or { error }.
import { parentPort, workerData } from "node:worker_threads";
import { buildChallengeExport } from "../../shared/challenge-export.mjs";
import { isDamageChallengeRotation, lineOf } from "../../shared/rotation-versions.mjs";
import { cantLoad, loadSiteKit } from "./site-kit.mjs";
import { loadTypeScript } from "./ts-hooks.mjs";

const { root, dataDir, battle, sims, line, chain, templates, builds, pairs } = workerData;

async function loadSite() {
  loadTypeScript(root);
  try {
    const [engine, ...files] = await Promise.all([import("../../battle-engine/entry.ts"), ...["attack-chain", "attempt-play", "battle-engine-bridge", "battle-screen", "chain-ends", "damage-challenge", "damage-log", "effect-icons", "enemy-health", "enemy-moves", "play-chain",
      "rotation-list", "rotation-rows", "rotation-text", "rotation-work"].map((f) => import(`../../src/lib/${f}.ts`))]);
    return Object.assign({ engine }, ...files);
  } catch (error) {
    throw cantLoad(error);
  }
}

const site = await loadSite().catch((error) => { parentPort.postMessage({ error: error.message }); return null; });
const catalog = { byId: new Map(pairs.map((p) => [p.pairId, p])) }, trainer = (id) => catalog.byId.get(id)?.trainerName ?? id;

const chip = (effect, state = "") => {
  const icons = site.effectIcons(effect);
  return { icons, text: site.effectText(effect, effect.kinds && icons.length ? effect.label.replace(/ \(.*\)$/, "") : effect.label), ...(state ? { state } : {}) };
};
const healthOf = (list) => list.map((e) => ({ label: e.label, down: e.down, share: e.left && e.maxHp ? e.left.mean / e.maxHp : null, text: e.down ? "Down" : e.left ? site.formatDamage(e.left.mean) : `${site.formatDamage(e.dealt)} dealt` }));

/** The timeline of one attack as plain data. */
function timeline(view) {
  const { session, played, steps } = view, list = session.builds.map((b) => b.pair), ids = list.map((p) => p.id), bases = Object.fromEntries(list.map((p) => [p.id, p.baseForm]));
  const t = site.timelineOf(session, played.map((s, i) => ({ kind: s.kind, turn: steps[i].turn, damage: steps[i].damage })), view.rows);
  const names = site.shortNames(list.map((p) => trainer(p.trackerPairId)));
  const nameOf = ({ side, who }) => (side === "field" ? "Field" : side === "enemies" ? ({ all: "Enemies", center: "Center", sides: "Sides" })[who] ?? session.enemies.find((e) => e.id === who)?.label ?? "" : who === "all" ? "Team" : names[ids.indexOf(who)] ?? "");
  const stateOf = (lines) => lines.map((l) => ({ name: nameOf(l), chips: l.effects.filter((e) => !site.isMinor(l.side, e)).map((e) => chip(e, e.change === "new" ? "new" : "")) })).filter((l) => l.chips.length);
  const tile = ({ index, turn, downed, lostBefore }) => {
    const step = played[index], result = steps[index], ally = turn?.action.targetPairId, sync = turn?.action.kind === "sync";
    return {
      pairId: list.find((p) => p.id === step.actorId)?.trackerPairId ?? null, sync, move: step.label.replace(/ → .*$/, ""), on: ally ? nameOf({ side: "pairs", who: ally }) : "",
      figure: result.over ? "Not needed" : result.status === "skipped" ? "Not possible" : result.damage > 0 ? site.formatDamage(result.damage) : "", problem: result.status === "skipped" && !result.over,
      countdown: turn && step.kind === "action" ? turn.after.syncCountdown : null, used: turn ? site.spentEffects(turn).map((e) => chip(e)) : [], downed,
      changes: turn ? site.turnChanges(turn, ids, bases).map((l) => ({ name: nameOf(l), chips: l.effects.filter((e) => !site.isMinor(l.side, e)).map((e) => chip(e, e.ended ? "ended" : "")) })).filter((l) => l.chips.length) : [],
      lost: lostBefore,
      notes: [...result.luck.map(site.luckLine), ...(turn && site.isMpTrick(turn.before, turn.action) ? ["MP trick"] : []), ...(result.waited > 0 ? [`Waits for ${result.waited} gauge`] : []), step.note, ...result.notes].filter(Boolean),
    };
  };
  return {
    start: { countdown: t.start.countdown.to, health: healthOf(t.start.health), state: stateOf(t.start.state) },
    rows: t.rows.map((row, r) => {
      const at = steps[row.steps[0].index]?.turn, since = session.history[at ?? -1]?.before.enemyClock?.since;
      return { enemies: r ? (since ? site.enemyTurnText(session, since) : "Enemies attack") : "", countdown: row.countdown, buffs: row.buffs, damage: row.damage > 0 ? site.formatDamage(row.damage) : "", tiles: row.steps.map(tile), health: healthOf(row.health), state: stateOf(row.state) };
    }),
  };
}

function attackOf(kit, attack, label, leaderType, notes = []) {
  const view = site.viewOf(kit, attack), { cheer, parameter, ...setup } = attack.enemySetup ?? {}, needs = site.setupParts(setup, leaderType);
  return {
    label, tickets: attack.tickets, damage: site.formatDamage(view.total), timeline: timeline(view), text: site.rotationText(view, trainer),
    notes: [...(needs.length ? [`On enemies that an earlier attack left with ${needs.join(", ")}`] : []), ...(cheer ? ["With a cheer"] : []), ...notes],
    builds: attack.session.builds.map((b) => ({ pairId: b.pair.trackerPairId, moveLevel: b.moveLevel, superawakening: b.superawakeningLevel ?? 0, isEx: Boolean(b.isEx), exRoleUnlocked: Boolean(b.exRoleUnlocked), luckySkillId: b.luckySkillId ?? null, gridCellIds: [...b.selectedGridCellIds] })),
  };
}

async function share() {
  const kit = await loadSiteKit({ root, dataDir, ...site });
  const saved = sims.filter((s) => lineOf(s) === line).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), dc = saved.some(isDamageChallengeRotation), kind = sims.filter((s) => chain || isDamageChallengeRotation(s) === dc);
  const shared = saved.find((s) => s.recipe?.shared)?.recipe.shared ?? null, challenge = dc ? site.DAMAGE_CHALLENGE : battle, circuit = dc ? site.DC_CIRCUIT : chain?.circuit ?? saved[0].circuit;
  const weakTo = (type) => challenge.leaders.find((l) => l.weaknessType === type)?.slotNumber;
  const slot = chain?.slot ?? (!shared ? saved[0].leaderSlot : weakTo(shared.leaderType) ?? weakTo(shared.attackType) ?? challenge.leaders[0]?.slotNumber), leader = challenge.leaders.find((l) => l.slotNumber === slot);
  const exported = dc ? site.DAMAGE_CHALLENGE_EXPORT : buildChallengeExport({ challenge, circuitCount: circuit, exportedAt: "", source: "hosted" });
  const field = site.fieldIn(exported, slot, circuit), entries = site.rotationsForLeader(challenge, slot, templates, kind), access = { builds, gearSets: [], teamGear: [], memberIds: new Map() };
  if (!leader || !field) throw new Error("This rotation's Gym Battle has no enemy stats for its circuit yet, so its damage can't be worked out.");
  const place = dc ? `Damage Challenge, ${leader.weaknessType}` : `${leader.leaderName} C${circuit}`, context = { battles: exported.battles, slot, circuit, ticketTable: exported.tickets, leaderType: leader.weaknessType, access, catalog, cheer: false };
  if (chain) {
    const attempts = chain.attempts, options = site.rotationOptions(entries);
    const played = await site.playChain(kit, await site.readyChain(attempts, { exported, challenge, options, templates, access, catalog, members: [] }, { slot, circuit, players: false }));
    let at = 0;
    return { name: chain.name, guestName: chain.guestName, place, outcome: site.outcomeText(played.outcome, attempts.length), attacks: attempts.map((a, i) => {
      const step = played.steps[i], label = `Attack ${i + 1}`;
      // Only what was really played has a battle of its own; the rest is said in words.
      if (step.actions !== undefined) return attackOf(kit, played.attacks[at++], label, leader.weaknessType, step.notes);
      const why = a.play?.ends ? `Leaves ${site.endsText(a.play.ends, leader.weaknessType) || "nothing"}` : step.over ? "Not needed: every enemy is already down" : step.notes.join(". ") || "Only the team is planned";
      return { label, tickets: a.tickets, pairIds: a.team ?? [], text: why, timeline: null, damage: "", notes: [], builds: [] };
    }) };
  }
  const entry = entries.find((e) => e.runs.some((r) => r.key === line));
  if (!entry) throw new Error("This rotation's team or leader isn't in its Gym Battle any more. Open it on the site.");
  const row = site.isChain(entry), groups = row ? [entry.runs] : entry.runs.map((r) => [r]), attacks = [];
  let outcome = "";
  for (const runs of groups) {
    const opened = (await site.openAttacks(runs, context, kit)).attacks;
    if (groups.length === 1 && !dc) outcome = site.outcomeText(site.outcomeOf(kit, opened, field).outcome, opened.length) + (site.setupParts(((({ cheer, parameter, ...setup }) => setup)(opened[0].enemySetup ?? {})), leader.weaknessType).length ? " after the setup run" : "");
    attacks.push(...opened.map((a, i) => attackOf(kit, a, runs[i].label, leader.weaknessType, i === 0 && runs[0].shared?.note ? [runs[0].shared.note] : [])));
  }
  return { name: entry.name, guestName: saved.find((s) => s.guestName)?.guestName ?? null, place, outcome, attacks };
}

if (site) try {
  if (sims.some((s) => !s.recipe?.steps)) throw new Error("This rotation was saved without its steps. Open it on the site and save it again.");
  const { readRecipe } = await import("../../src/lib/rotation-replay.ts");
  for (const s of sims) s.recipe = readRecipe(s.recipe);
  parentPort.postMessage({ shared: await share() });
} catch (error) {
  parentPort.postMessage({ error: error?.message ?? "The rotation couldn't be played." });
}
