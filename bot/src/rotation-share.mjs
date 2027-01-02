// A saved rotation shared by its link: its moves as text, its timeline and every pair's sync grid as pictures, all made on the bot's
// computer. The site's own code works it out in a worker (rotation-share-worker.mjs); timeline-card.mjs and grid-card.mjs draw it.
// Any saved rotation works, also one of a Gym Battle that isn't the current one and attacks in a row (&chain=).
import { fileURLToPath } from "node:url";
import { escapeMarkdown } from "discord.js";
import { findBattlePlannerRoot } from "../../scripts/lib/battleplanner-root.mjs";
import { nameWithGuest } from "../../shared/guest-tag.mjs";
import { isDamageChallengeRotation, lineOf, sharedOf } from "../../shared/rotation-versions.mjs";
import { gridEnergyLimit, pomaToolsLinkFor, validateGrid } from "../../shared/sync-grid.mjs";
import { loadEffectIcons, loadIcons, renderPng, tidy } from "./card-kit.mjs";
import { namedGridSvg } from "./grid-card.mjs";
import { pairLabel } from "./pairs.mjs";
import { createQueue, runWorker } from "./run-worker.mjs";
import { iconsOf, timelineSvgs } from "./timeline-card.mjs";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KEEP_MS = 5 * 60_000, KEEP = 3, LIMIT = 1900, FILES = 10;
/** Discord refuses a message with more than 10 MB of files. */
const BYTES = 9_000_000;

/** A rotation's link from the site (?rotation= or ?chain=, with ?plan=), or only its id: { id, plan }. */
export function readRotationLink(given) {
  const text = String(given ?? "").trim().replace(/^<|>$/g, "");
  if (UUID.test(text)) return { id: text.toLowerCase(), plan: null };
  const query = new URLSearchParams(text.includes("?") ? text.slice(text.indexOf("?") + 1).split("#")[0] : ""), id = query.get("rotation") ?? query.get("chain"), plan = query.get("plan");
  if (!UUID.test(id ?? "")) throw new Error("That isn't a rotation's link. Open the rotation on the site, press **Copy link** and paste it here.");
  return { id: id.toLowerCase(), plan: UUID.test(plan ?? "") ? plan.toLowerCase() : null };
}

/** Plays it in a worker thread. */
export async function playShared(request, { root = findBattlePlannerRoot(fileURLToPath(new URL("../../", import.meta.url))), dataDir = fileURLToPath(new URL("../../public/battle-data/", import.meta.url)), timeoutMs = 90_000 } = {}) {
  if (!root) throw new Error("No BattlePlanner checkout on the bot host (git submodule update --init vendor/battleplanner).");
  return (await runWorker("./rotation-share-worker.mjs", { ...request, root, dataDir }, { timeoutMs, late: "Drawing the rotation took too long.", stopped: "Drawing the rotation stopped unexpectedly." })).shared;
}

/** Lines as messages that Discord takes. */
export function splitLines(lines) {
  const messages = [""];
  for (const line of lines) {
    if (messages.at(-1).length + line.length + 1 > LIMIT) messages.push("");
    messages[messages.length - 1] += `${line}\n`;
  }
  return messages.map((m) => m.trim()).filter(Boolean);
}
/** Pictures as groups that fit in one message each. */
export function splitFiles(files) {
  const groups = [[]];
  for (const f of files) {
    const last = groups.at(-1), size = last.reduce((n, x) => n + x.attachment.length, 0);
    if (last.length && (last.length === FILES || size + f.attachment.length > BYTES)) groups.push([f]); else last.push(f);
  }
  return groups.filter((g) => g.length);
}

const tickets = (attacks) => `${attacks.map((a) => a.tickets).join("-")} ${attacks.length === 1 && attacks[0].tickets === 1 ? "ticket" : "tickets"}`;
const gridKey = (b) => [b.pairId, b.moveLevel, b.superawakening, b.luckySkillId, ...[...b.gridCellIds].sort()].join();

/**
 * The Gym Battle to play a rotation for every one of them in: the link's, the current one or else the newest, as long as it has a leader
 * weak to what the rotation is for. `battles` = backend.gymBattles().
 */
export function battleFor({ shared, circuit }, battles, { plan = null, current = null } = {}) {
  const order = [plan, current, ...battles.map((b) => b.id)].flatMap((id) => battles.find((b) => b.id === id) ?? []), known = order.filter((b) => b.circuits.includes(circuit));
  const weakTo = (type) => known.find((b) => b.weaknesses.includes(type));
  return (weakTo(shared.leaderType) ?? weakTo(shared.attackType) ?? known[0] ?? order[0])?.id ?? null;
}

export function createRotationShare(backend, { battle, play = playShared, render = renderPng, icons = loadIcons, effectIcons = loadEffectIcons, now = Date.now } = {}) {
  const queued = createQueue();
  /** Link → { at, rotation }: posting right after reading doesn't draw it again. */
  const drawn = new Map();

  /** What the worker needs; refuses what this person may not see. */
  async function load({ id, plan }, context, actor) {
    const [found, hidden, catalog, templates] = await Promise.all([backend.sharedById(id), backend.privateRotations(actor), backend.pairCatalog(), backend.teamLibrary()]);
    if (!found) throw new Error("I can't find that rotation. It may have been deleted, or the link is of something else.");
    if (hidden.rotations.includes(id) || hidden.chains.includes(id)) throw new Error("That rotation is only for the gym's members.");
    const chain = found.kind === "chain" ? found : null;
    const lines = chain ? [...new Set(chain.attempts.flatMap((a) => a.play?.rotation ? [a.play.rotation, a.play.rotation.replace(/#\d+$/, "")] : []))] : [found.line];
    const sims = (await backend.rotationsByLine(lines)).filter((s) => !hidden.rotations.includes(s.id));
    const current = context.challenge?.id ?? null, versions = sims.filter((s) => lineOf(s) === found.line).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), shared = sharedOf(versions);
    const wanted = found.challengeId ?? (shared ? battleFor({ shared, circuit: versions[0].circuit }, await backend.gymBattles(), { plan, current }) : plan ?? current);
    const setup = wanted && await backend.battleSetup(wanted);
    if (!setup) throw new Error("No Gym Battle is set up yet. An officer chooses it on the site.");
    const pairIds = [...new Set([...(chain?.attempts ?? []).flatMap((a) => [...(a.team ?? []), ...(a.play?.own?.builds ?? []).map((b) => b.pairId)]), ...sims.flatMap((s) => [...s.pairIds, ...(s.recipe?.next ?? []).flatMap((a) => a.builds.map((b) => b.pairId))])])];
    const pairs = pairIds.map((pairId) => { const label = tidy(pairLabel(catalog, pairId)); return { pairId, label, trainerName: label.split(" & ")[0], type: catalog.find((p) => p.id === pairId)?.type ?? "", image: catalog.find((p) => p.id === pairId)?.image }; });
    return { battle: setup, inBattle: (setup.id !== current || (shared && plan !== setup.id)) && !isDamageChallengeRotation(versions[0] ?? {}) ? setup.name : null, sims, line: chain ? null : found.line, chain, templates: templates.map((t) => ({ ...t, guestId: t.guestName ? "guest" : null })), builds: await backend.buildsFor(null, pairIds), pairs };
  }

  async function gridOf(build, pair, icon) {
    const kit = await battle.grid(build.pairId), { energy } = validateGrid(kit.pair, build.gridCellIds, build.moveLevel), lucky = build.luckySkillId ? (await battle.luckySkills(build.pairId)).find((s) => s.id === build.luckySkillId)?.name : null;
    const level = `${build.superawakening ? `5/5 SA ${build.superawakening}` : `${build.moveLevel}/5`}`;
    const about = [level, `${energy}/${gridEnergyLimit(build.moveLevel)} energy`, lucky ? `Lucky skill: ${lucky}` : "No lucky skill"].join(" · ");
    return { about, svg: namedGridSvg({ kit, cellIds: build.gridCellIds, moveLevel: build.moveLevel }, { name: pair.label, about, icon }), link: pomaToolsLinkFor(kit.pair, build.gridCellIds, build) };
  }

  async function draw(link, request) {
    const shared = await queued(() => play(request)), { attacks, outcome } = shared, place = [shared.place, request.inBattle].filter(Boolean).join(", "), name = nameWithGuest(shared);
    const byId = new Map(request.pairs.map((p) => [p.pairId, p])), addresses = attacks.flatMap((a) => (a.timeline ? iconsOf(a.timeline) : []));
    const [faces, effects] = await Promise.all([icons(request.pairs.map((p) => [p.pairId, p.image])), effectIcons(addresses)]);
    const pairs = new Map(request.pairs.map((p) => [p.pairId, { name: p.label, icon: faces.get(p.pairId) }])), messages = [], seen = new Set();
    const picture = async (svg, file, description) => ({ attachment: await render(svg), name: file, description: description.slice(0, 1000) });
    for (const [i, attack] of attacks.entries()) {
      const label = attacks.length > 1 ? attack.label || `Attack ${i + 1}` : "", team = (attack.pairIds ?? attack.builds.map((b) => b.pairId)).map((id) => byId.get(id)?.label.split(" & ")[0] ?? id).join(", ");
      const facts = [tickets([attack]), attack.damage && `${attack.damage} damage`].filter(Boolean).join(" · ");
      const texts = splitLines([...(i ? [] : [`**${escapeMarkdown(name)}** · ${escapeMarkdown(place)} · ${tickets(attacks)}`, ...(outcome ? [`${outcome}.`] : [])]),
        [label && `__${label}__`, escapeMarkdown(team), facts].filter(Boolean).join(" · "), ...attack.notes.map((n) => `-# ${escapeMarkdown(n)}`), "", ...escapeMarkdown(attack.text).split("\n")]);
      const files = [];
      if (attack.timeline) for (const [k, svg] of timelineSvgs(attack, { title: [name, label].filter(Boolean).join(" · "), about: `${place} · ${facts}`, pairs, icons: effects }).entries()) files.push(await picture(svg, `timeline-${i + 1}-${k + 1}.png`, `Timeline of ${name}${label ? `, ${label}` : ""}. ${attack.text}`));
      const [first = [], ...rest] = splitFiles(files);
      messages.push(...texts.slice(0, -1).map((content) => ({ content, files: [] })), { content: texts.at(-1), files: first }, ...rest.map((f) => ({ content: "", files: f })));
      // A pair that has the same grid in an earlier attack isn't drawn again.
      const grids = [], links = [];
      for (const build of attack.builds) {
        if (seen.has(gridKey(build))) continue;
        seen.add(gridKey(build));
        const pair = byId.get(build.pairId), short = pair.label.split(" & ")[0];
        if (!build.gridCellIds.length) { links.push(`${escapeMarkdown(short)}: no grid saved`); continue; }
        try {
          const grid = await gridOf(build, pair, faces.get(build.pairId));
          grids.push(await picture(grid.svg, `grid-${i + 1}-${grids.length + 1}.png`, `Sync grid of ${pair.label}. ${grid.about}`));
          links.push(`[${escapeMarkdown(short)}](<${grid.link}>)`);
        } catch (error) {
          console.error(`Grid of ${build.pairId} failed: ${error?.message ?? error}`);
          links.push(`${escapeMarkdown(short)}: the grid couldn't be drawn`);
        }
      }
      if (links.length) {
        const [head, ...others] = splitLines([`**Grids**${label ? ` · ${label}` : ""}, also on PoMaTools:`, ...links]), [some = [], ...more] = splitFiles(grids);
        messages.push({ content: head, files: some }, ...others.map((content) => ({ content, files: [] })), ...more.map((f) => ({ content: "", files: f })));
      }
    }
    return { title: name, messages };
  }

  return {
    /** A shared rotation: { title, messages: [{ content, files }] in order }. `link` = readRotationLink(). */
    async drawn(link, context, actor) {
      // What this person may see is checked every time, also when the pictures are still there.
      const request = await load(link, context, actor);
      const key = JSON.stringify([link.id, request.battle.id, request.sims.map((s) => s.id).sort(), request.chain?.attempts, request.builds.map((b) => b.updatedAt)]);
      for (const [k, { at }] of drawn) if (now() - at > KEEP_MS) drawn.delete(k);
      if (!drawn.has(key)) {
        const rotation = draw(link, request);
        drawn.set(key, { at: now(), rotation });
        rotation.catch(() => drawn.delete(key));
        while (drawn.size > KEEP) drawn.delete(drawn.keys().next().value);
      }
      return drawn.get(key).rotation;
    },
  };
}
