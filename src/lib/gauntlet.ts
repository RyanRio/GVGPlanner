// Legendary Gauntlet planning: pure logic shared by the web app, the sheet sync script and the tests.
//
// A Legendary Gauntlet (LG) is a set of Legendary Arena bosses. One round = one solo clear of every boss, each with a
// different sync pair, and a pair can be used once in the whole gauntlet. Community solo data comes from the PoMa
// "Legendary Arena Solos & Info" sheet (cached in public/gauntlet/lg.json by `npm run gauntlet:sync`). Pair identity is
// the SyncPairsTracker canonical id, never the sheet's display label.

// ---------------------------------------------------------------------------------------------------------------------
// Cached sheet data
// ---------------------------------------------------------------------------------------------------------------------

export interface GauntletSolo {
  /** Index into GauntletData.bosses. */
  b: number;
  /** SyncPairsTracker canonical pair id. */
  p: string;
  /** Move level & upgrades as the sheet writes it ("5 EX R +10E"). */
  ml: string;
  /** Pair level the run used (PoMa Tools grid link), when known. */
  lv: number | null;
  /** PoMa Tools grid link. */
  grid: string | null;
  lucky: string;
  /** Runner credited in the sheet. */
  src: string;
  /** Video link, when the sheet carries one. */
  vid: string | null;
  /** Difficulty icons ("⚠️🔁💦"). */
  diff: string;
  note: string;
}

export interface BossStatRow { stat: string; bars: string[]; mitigation: string }
export interface BossBar {
  summary: string;
  skills: string[];
  start: string[];
  startMoves: string;
  half: string[];
  halfMoves: string;
}
export interface BossIntel {
  stats: BossStatRow[];
  /** Status name -> mitigation. */
  statuses: Array<{ status: string; mitigation: string }>;
  syncMove: { type: string; power: string; category: string } | null;
  special: string;
  bars: BossBar[];
  weakness: string[];
}
export interface GauntletBoss {
  name: string;
  /** Unique solo count the sheet reports. */
  soloCount: number;
  inCurrentLG: boolean;
  intel: BossIntel | null;
}
export interface GauntletData {
  version: 1;
  source: { url: string; fetchedAt: string; lgName: string };
  bosses: GauntletBoss[];
  solos: GauntletSolo[];
  /** Sheet entries that could not be tied to a SyncPairsTracker pair (labels with solos). */
  unmatched: Array<{ label: string; solos: number }>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Investment: what a solo needs vs what a roster entry has
// ---------------------------------------------------------------------------------------------------------------------

export interface Investment {
  /** 1–5 move level, 6–10 = 5/5 plus superawakening 1–5. */
  level: number;
  ex: boolean;
  /** EX role unlocked ("R"). */
  role: boolean;
  /** "20/20" potential. Not tracked by rosters. */
  potential: boolean;
  /** Sync grid energy above the base (the sheet's "+10E"; 0 = base 60). */
  energy: number;
}

export function parseInvestment(text: string): Investment {
  const t = String(text ?? "").trim();
  const lead = t.match(/^\s*(\d+)/);
  const level = lead ? Math.min(10, Math.max(1, Number(lead[1]))) : 1;
  const energy = t.match(/\+?\s*(\d+)\s*E\b/i);
  return {
    level,
    ex: /\bEX\b/i.test(t),
    role: /(^|[\s+])R(?=$|[\s+])/.test(t.replace(/\bEX\b/gi, " ")),
    potential: /20\s*\/\s*20/.test(t),
    energy: energy ? Math.min(10, Number(energy[1])) : 0,
  };
}

export interface RosterEntryLike { syncLevel: number; isEx: boolean; rawValue: string }

/** A SyncPairsTracker roster entry ("level|image|star|fav|exRole|grid") expressed like a sheet investment. */
export function rosterInvestment(entry: RosterEntryLike): Investment {
  const parts = String(entry.rawValue ?? "").split("|");
  const levelIndex = Number.parseInt(parts[0] ?? "", 10);
  const grid = Number.parseInt(parts[5] ?? "0", 10);
  return {
    level: Number.isFinite(levelIndex) && levelIndex >= 0 ? Math.min(10, levelIndex + 1) : Math.max(1, entry.syncLevel),
    ex: entry.isEx,
    role: parts[4] === "1",
    potential: false,
    energy: Number.isFinite(grid) && grid > 0 ? Math.min(10, grid * 2) : 0,
  };
}

const LEVEL_COST = [0, 0, 0.7, 1.5, 2.8, 4.2];
const EX_COST = 1.5;
const ROLE_COST = 2;
const POTENTIAL_COST = 0.3;
const SUPERAWAKENING_COST = 1;
function levelCost(level: number) { return level <= 5 ? LEVEL_COST[Math.max(1, level)] : LEVEL_COST[5] + (level - 5) * SUPERAWAKENING_COST; }
function energyCost(n: number) { return n <= 0 ? 0 : 1 + (Math.min(10, Math.max(2, n)) - 2) / 8; }

/** Rough investment cost of a build, in "20/20 units" (the old planner's scale). Used only to rank. */
export function investmentCost(inv: Investment) {
  return levelCost(inv.level) + (inv.ex ? EX_COST : 0) + (inv.role ? ROLE_COST : 0) + (inv.potential ? POTENTIAL_COST : 0) + energyCost(inv.energy);
}

export function levelLabel(level: number) { return level <= 5 ? `${level}/5` : `5/5 SA${level - 5}`; }

export interface Gap { cost: number; missing: string[] }

/** What a roster entry still lacks for a solo. `have` null = the pair isn't owned. */
export function investmentGap(have: Investment | null, need: Investment): Gap {
  if (!have) return { cost: investmentCost(need), missing: ["Not owned"] };
  const missing: string[] = [];
  let cost = 0;
  if (have.level < need.level) { missing.push(`Move level ${levelLabel(have.level)} → ${levelLabel(need.level)}`); cost += levelCost(need.level) - levelCost(have.level); }
  if (need.ex && !have.ex) { missing.push("EX"); cost += EX_COST; }
  if (need.role && !have.role) { missing.push("EX role"); cost += ROLE_COST; }
  if (need.energy > have.energy) { missing.push(`Grid energy +${have.energy} → +${need.energy}`); cost += energyCost(need.energy) - energyCost(have.energy); }
  if (need.potential) cost += POTENTIAL_COST;
  return { cost, missing };
}

// ---------------------------------------------------------------------------------------------------------------------
// Difficulty icons
// ---------------------------------------------------------------------------------------------------------------------

export interface DifficultyIcon { icon: string; label: string; penalty: number }

export const DIFFICULTY_ICONS: DifficultyIcon[] = [
  { icon: "🔰", label: "Beginner: very consistent, or you spam a single move.", penalty: -0.3 },
  { icon: "✔", label: "Normal: minimal strategy, usually consistent with little RNG.", penalty: 0 },
  { icon: "⚠", label: "Moderate: takes some practice, consistent once you know the strategy.", penalty: 0.8 },
  { icon: "⛔", label: "Difficult / RNG heavy / precise: expect several attempts.", penalty: 2 },
  { icon: "🚫", label: "Not recommended: too troublesome to be worthwhile in a gauntlet.", penalty: 6 },
  { icon: "🕗", label: "Time consuming: a long battle.", penalty: 0.5 },
  { icon: "🔁", label: "Reset heavy: expect many resets for procs, dodges and MPRs.", penalty: 1 },
  { icon: "⚙", label: "Skill gear required: likely needs specific, high-value skill gear.", penalty: 0.3 },
  { icon: "🪽", label: "Dodge reliant: the plan depends on the enemy missing.", penalty: 0.8 },
  { icon: "💦", label: "Disable spam: relies on flinch, sleep or freeze to survive.", penalty: 1 },
  { icon: "⚡", label: "Energy overcap: uses more than 60 grid energy.", penalty: 0.3 },
  { icon: "*️⃣", label: "Lvl 181–200: uses Plaques of Perfection.", penalty: 0.2 },
  { icon: "🥠", label: "Special cookie required: a Personal or Tower Lucky Cookie.", penalty: 0.5 },
];

const stripVariation = (s: string) => s.replace(/️/g, "");

/** Difficulty icons in a sheet cell (variation selectors ignored; 💤/🧊 count as the disable-spam icon 💦). */
export function difficultyIcons(text: string): DifficultyIcon[] {
  const t = stripVariation(String(text ?? ""));
  const found: DifficultyIcon[] = [];
  for (const entry of DIFFICULTY_ICONS) {
    const key = stripVariation(entry.icon);
    const hit = entry.icon === "💦" ? /[💦💤🧊]/u.test(t) : t.includes(key);
    if (hit) found.push(entry);
  }
  return found;
}

/** Cost of a solo nobody has rated: worse than ✔/🔰 (known easy), better than ⚠ (known to take practice). */
export const UNRATED_PENALTY = 0.5;

/** No difficulty icon at all: the sheet doesn't say how hard the solo is, so it may be time consuming or reset heavy. */
export function isUnrated(text: string) {
  return difficultyIcons(text).length === 0;
}

export function difficultyPenalty(text: string) {
  const icons = difficultyIcons(text);
  return icons.length ? icons.reduce((sum, icon) => sum + icon.penalty, 0) : UNRATED_PENALTY;
}

export const DEFAULT_EXCLUDED_ICONS = ["🚫"];

export interface SoloPrefs {
  /** Icons that disqualify a solo (e.g. 🚫 not recommended). */
  excludeIcons: string[];
  /** How much a difficulty point weighs against an upgrade cost point. */
  difficultyWeight: number;
  /** Push solos that need a personal Event / Tower / Gym cookie (the sheet's 🥠) to the back. */
  avoidCookies: boolean;
  /** Push solos whose lucky skill comes from a Deluxe Lucky Cookie (Fast Track 2, Critical Strike 2, …) back a little. */
  avoidDeluxe: boolean;
  /** Level 2-3 skills (normalised names) that are easy to get and so don't count as deluxe. */
  deluxeOff: string[];
}
export const DEFAULT_PREFS: SoloPrefs = { excludeIcons: DEFAULT_EXCLUDED_ICONS, difficultyWeight: 1, avoidCookies: true, avoidDeluxe: true, deluxeOff: ["critical strike 2", "critical strike 3"] };

/** Cost of a solo that needs a hard-to-get lucky cookie: more than an EX role, so it only wins when nothing else does. */
export const COOKIE_PENALTY = 4;
/** Deluxe-cookie skills are common and gettable, just annoying: a smaller push than a personal cookie. */
export const DELUXE_PENALTY = 2.5;
const COOKIE_NOTE = /\b(tower|personal|event|deluxe|exclusive)\b[^.,]{0,20}\b(skill|cookie)|\bcookie\b/i;
/** Lucky skill name without a "(recommended)" note, lowercased: the key for the deluxe on/off list. */
export const skillKey = (lucky: string) => lucky.replace(/\(.*\)/, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Whether a lucky skill comes from a Deluxe Lucky Cookie: the upgraded tiers (level 2 or 3) of the common skills, e.g.
 * "Fast Track 2", "Stoic 2". Plain skills (Vigilance, the Guards) and level 1 come from ordinary cookies; 4+ are
 * personal/tower/event skills, which the special-cookie rule covers. `off` lists level 2-3 skills that are easy to get
 * anyway (Critical Strike 2).
 */
export function needsDeluxeCookie(solo: Pick<GauntletSolo, "lucky">, off: string[] = DEFAULT_PREFS.deluxeOff) {
  const lucky = (solo.lucky ?? "").trim();
  return /\s[23]\s*(\(.*\))?$/.test(lucky) && !off.includes(skillKey(lucky));
}

/** Whether a solo needs a special lucky cookie: tagged 🥠, or the notes/source say a tower/event/personal skill is needed. */
export function needsCookie(solo: Pick<GauntletSolo, "diff" | "note">) {
  return stripVariation(solo.diff ?? "").includes("🥠") || COOKIE_NOTE.test(solo.note ?? "");
}

// ---------------------------------------------------------------------------------------------------------------------
// Candidate edges: the best solo per (pair, boss)
// ---------------------------------------------------------------------------------------------------------------------

export interface PlanEdge {
  pairId: string;
  boss: number;
  /** Index into GauntletData.solos. */
  solo: number;
  ready: boolean;
  /** Upgrade cost + weighted difficulty; what the planner minimises. */
  cost: number;
  gap: Gap;
}

export interface RosterView { byPair: Map<string, Investment> }

export function rosterView(entries: Array<RosterEntryLike & { pairId: string }>): RosterView {
  return { byPair: new Map(entries.map((entry) => [entry.pairId, rosterInvestment(entry)])) };
}

/**
 * The best solo for each (pair, boss) among the chosen bosses. With a roster, `ownedOnly` keeps owned pairs (what the
 * member can plan with); without one every pair counts as fully built so the planner shows what the sheet supports.
 */
export function buildEdges(data: Pick<GauntletData, "solos">, bosses: number[], roster: RosterView | null, prefs: SoloPrefs, options: { ownedOnly?: boolean } = {}): PlanEdge[] {
  const wanted = new Set(bosses);
  const excluded = prefs.excludeIcons.map(stripVariation);
  const best = new Map<string, PlanEdge>();
  data.solos.forEach((solo, index) => {
    if (!wanted.has(solo.b)) return;
    const have = roster ? roster.byPair.get(solo.p) ?? null : null;
    if (roster && options.ownedOnly && !have) return;
    const icons = stripVariation(solo.diff);
    if (excluded.some((icon) => icon && (icon === "💦" ? /[💦💤🧊]/u.test(icons) : icons.includes(icon)))) return;
    const need = parseInvestment(solo.ml);
    const gap = roster ? investmentGap(have, need) : { cost: need.potential ? POTENTIAL_COST : 0, missing: [] };
    const cost = gap.cost + prefs.difficultyWeight * difficultyPenalty(solo.diff) + (prefs.avoidCookies && needsCookie(solo) ? COOKIE_PENALTY : prefs.avoidDeluxe && needsDeluxeCookie(solo, prefs.deluxeOff) ? DELUXE_PENALTY : 0);
    const key = `${solo.p}|${solo.b}`;
    const edge: PlanEdge = { pairId: solo.p, boss: solo.b, solo: index, ready: gap.missing.length === 0, cost, gap };
    const prior = best.get(key);
    if (!prior || cost < prior.cost || (cost === prior.cost && investmentCost(need) < investmentCost(parseInvestment(data.solos[prior.solo]!.ml)))) best.set(key, edge);
  });
  return [...best.values()];
}

// ---------------------------------------------------------------------------------------------------------------------
// Round planning: a min-cost flow
// ---------------------------------------------------------------------------------------------------------------------
//
// T rounds need T distinct pairs per boss and no pair twice anywhere: a bipartite b-matching (pairs have capacity 1,
// each boss needs T). That makes "how many rounds are possible" and "which pairs give the cheapest T rounds" exact,
// instead of the greedy per-round search the standalone planner used.

export interface PlanOptions {
  bosses: number[];
  edges: PlanEdge[];
  /** Pairs that can't be planned: already used in this gauntlet, or reserved. */
  blocked: ReadonlySet<string>;
  /** Clears already made per boss (pairs consumed). */
  done: ReadonlyMap<number, number>;
  readyOnly?: boolean;
}

interface FlowEdge { to: number; cap: number; cost: number }

class MinCostFlow {
  private edges: FlowEdge[] = [];
  private graph: number[][];
  constructor(private nodes: number) { this.graph = Array.from({ length: nodes }, () => []); }
  add(from: number, to: number, cap: number, cost: number) {
    this.graph[from]!.push(this.edges.length); this.edges.push({ to, cap, cost });
    this.graph[to]!.push(this.edges.length); this.edges.push({ to: from, cap: 0, cost: -cost });
    return this.edges.length - 2;
  }
  flowOn(edge: number) { return this.edges[edge ^ 1]!.cap; }
  run(source: number, sink: number, limit: number) {
    let flow = 0, cost = 0;
    const dist = new Array<number>(this.nodes);
    const prevEdge = new Array<number>(this.nodes);
    const inQueue = new Array<boolean>(this.nodes);
    while (flow < limit) {
      dist.fill(Infinity); prevEdge.fill(-1); inQueue.fill(false);
      dist[source] = 0;
      const queue = [source];
      for (let head = 0; head < queue.length; head++) {
        const u = queue[head]!;
        inQueue[u] = false;
        for (const id of this.graph[u]!) {
          const edge = this.edges[id]!;
          if (edge.cap > 0 && dist[u]! + edge.cost < dist[edge.to]!) {
            dist[edge.to] = dist[u]! + edge.cost; prevEdge[edge.to] = id;
            if (!inQueue[edge.to]) { inQueue[edge.to] = true; queue.push(edge.to); }
          }
        }
        if (queue.length > 4_000_000) break;
      }
      if (!Number.isFinite(dist[sink]!)) break;
      let push = limit - flow;
      for (let v = sink; v !== source; v = this.edges[prevEdge[v]! ^ 1]!.to) push = Math.min(push, this.edges[prevEdge[v]!]!.cap);
      for (let v = sink; v !== source; v = this.edges[prevEdge[v]! ^ 1]!.to) { this.edges[prevEdge[v]!]!.cap -= push; this.edges[prevEdge[v]! ^ 1]!.cap += push; }
      flow += push; cost += push * dist[sink]!;
    }
    return { flow, cost };
  }
}

const COST_SCALE = 1000;

export interface PlanAssignment { boss: number; edge: PlanEdge; round: number }
export interface PlanResult {
  /** Rounds requested (total, counting clears already made). */
  target: number;
  feasible: boolean;
  /** One entry per planned boss slot, in round order. */
  assignments: PlanAssignment[];
  totalCost: number;
  /** Slots that could not be filled (infeasible targets only). */
  missing: Array<{ boss: number; count: number }>;
}

function usableEdges(options: PlanOptions) {
  const wanted = new Set(options.bosses);
  return options.edges.filter((edge) => wanted.has(edge.boss) && !options.blocked.has(edge.pairId) && (!options.readyOnly || edge.ready));
}

export function planRounds(options: PlanOptions, target: number): PlanResult {
  const edges = usableEdges(options);
  const bosses = options.bosses;
  const need = bosses.map((boss) => Math.max(0, target - (options.done.get(boss) ?? 0)));
  const pairIds = [...new Set(edges.map((edge) => edge.pairId))];
  const pairNode = new Map(pairIds.map((id, index) => [id, 1 + bosses.length + index]));
  const source = 0, sink = 1 + bosses.length + pairIds.length;
  const flow = new MinCostFlow(sink + 1);
  bosses.forEach((_, i) => { if (need[i]! > 0) flow.add(source, 1 + i, need[i]!, 0); });
  const bossIndex = new Map(bosses.map((boss, i) => [boss, i]));
  const edgeIds: Array<{ id: number; edge: PlanEdge }> = [];
  for (const edge of edges) {
    const i = bossIndex.get(edge.boss)!;
    if (need[i]! <= 0) continue;
    edgeIds.push({ id: flow.add(1 + i, pairNode.get(edge.pairId)!, 1, Math.round(Math.max(0, edge.cost) * COST_SCALE)), edge });
  }
  pairIds.forEach((id) => flow.add(pairNode.get(id)!, sink, 1, 0));
  const wanted = need.reduce((a, b) => a + b, 0);
  const result = flow.run(source, sink, wanted);

  const perBoss = new Map<number, PlanEdge[]>(bosses.map((boss) => [boss, []]));
  for (const { id, edge } of edgeIds) if (flow.flowOn(id) > 0) perBoss.get(edge.boss)!.push(edge);
  const assignments: PlanAssignment[] = [];
  for (const boss of bosses) {
    const chosen = perBoss.get(boss)!.sort((a, b) => a.cost - b.cost || a.pairId.localeCompare(b.pairId));
    chosen.forEach((edge, i) => assignments.push({ boss, edge, round: (options.done.get(boss) ?? 0) + i + 1 }));
  }
  assignments.sort((a, b) => a.round - b.round || a.boss - b.boss);
  const missing = bosses.map((boss, i) => ({ boss, count: need[i]! - (perBoss.get(boss)?.length ?? 0) })).filter((m) => m.count > 0);
  return { target, feasible: result.flow >= wanted, assignments, totalCost: result.cost / COST_SCALE, missing };
}

/** Most total rounds (counting clears already made) the usable edges can fill. */
export function maxRounds(options: PlanOptions): number {
  if (!options.bosses.length) return 0;
  const edges = usableEdges(options);
  const done = options.bosses.map((boss) => options.done.get(boss) ?? 0);
  const perBoss = options.bosses.map((boss, i) => new Set(edges.filter((e) => e.boss === boss).map((e) => e.pairId)).size + done[i]!);
  // Rounds every boss already has are trivially covered; the pool bounds the rest.
  let lo = Math.min(...done), hi = Math.max(lo, Math.min(...perBoss));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (planRounds(options, mid).feasible) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export interface PlanSummary {
  readyRounds: number;
  possibleRounds: number;
  /** Boss with the smallest pool of unused pairs (what limits more rounds). */
  bottleneck: { boss: number; pool: number } | null;
  pools: Map<number, number>;
}

export function summarisePlan(options: PlanOptions): PlanSummary {
  const readyRounds = maxRounds({ ...options, readyOnly: true });
  const possibleRounds = maxRounds({ ...options, readyOnly: false });
  const edges = usableEdges({ ...options, readyOnly: false });
  const pools = new Map(options.bosses.map((boss) => [boss, new Set(edges.filter((e) => e.boss === boss).map((e) => e.pairId)).size]));
  let bottleneck: PlanSummary["bottleneck"] = null;
  for (const [boss, pool] of pools) if (!bottleneck || pool < bottleneck.pool) bottleneck = { boss, pool };
  return { readyRounds, possibleRounds, bottleneck, pools };
}

// ---------------------------------------------------------------------------------------------------------------------
// Boss effects: which pairs can apply the stat drops and statuses a boss is weak to
// ---------------------------------------------------------------------------------------------------------------------

export type EffectKind = "drop" | "status" | "interference";
export interface PairEffect { kind: EffectKind; key: string; label: string; wide: boolean }

const STAT_KEYS: Record<string, string> = {
  attack: "Attack", defense: "Defense", spatk: "Sp. Attack", spdef: "Sp. Defense", speed: "Speed", accuracy: "Accuracy", evasiveness: "Evasion",
};

/** Debuffs and statuses a SyncPairsTracker tag list says a pair can inflict on opponents. */
export function pairEffects(tags: readonly string[] | undefined): PairEffect[] {
  const out: PairEffect[] = [];
  for (const tag of tags ?? []) {
    let m = tag.match(/^Stat Drop: (\w+): (An Opponent|All Opponents)$/);
    if (m && STAT_KEYS[m[1]!.toLowerCase()]) {
      const stat = STAT_KEYS[m[1]!.toLowerCase()]!;
      out.push({ kind: "drop", key: stat, label: `${stat} drop`, wide: m[2] === "All Opponents" });
      continue;
    }
    m = tag.match(/^Status: (.+)$/);
    if (m) { const status = m[1] === "Badly Poison" ? "(Bad) Poison" : m[1]!; out.push({ kind: "status", key: status, label: status, wide: false }); continue; }
    m = tag.match(/^Interference: (.+)$/);
    if (m) out.push({ kind: "interference", key: m[1]!, label: m[1]!, wide: false });
  }
  return out;
}

/** Boss mitigation for an effect key (stat name or status name), or null when the sheet lists none. */
export function effectMitigation(intel: BossIntel | null, effect: PairEffect): number | null {
  if (!intel) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  if (effect.kind === "drop") {
    const row = intel.stats.find((s) => norm(s.stat) === norm(effect.key) || (norm(effect.key) === "evasion" && norm(s.stat) === "evasion"));
    const value = row ? Number(row.mitigation) : NaN;
    return Number.isFinite(value) ? value : null;
  }
  const row = intel.statuses.find((s) => norm(s.status) === norm(effect.key) || (norm(effect.key) === "poison" && norm(s.status) === "badpoison"));
  const value = row ? Number(row.mitigation) : NaN;
  return Number.isFinite(value) ? value : null;
}


// ---------------------------------------------------------------------------------------------------------------------
// Editing a roster entry / reusing a sheet grid
// ---------------------------------------------------------------------------------------------------------------------

export const NEW_ROSTER_VALUE = "0|0|0|000|0|0";

/**
 * A SyncPairsTracker raw value ("level|image|star|fav|exRole|grid") with the investment replaced. Everything else (the
 * image chosen, star, favourite) is kept; EX picks the pair's first EX image, un-EX picks the first normal one.
 */
export function withInvestment(rawValue: string | null | undefined, inv: Pick<Investment, "level" | "ex" | "role" | "energy">, imagePaths: string[] = []) {
  const parts = String(rawValue || NEW_ROSTER_VALUE).split("|");
  while (parts.length < 6) parts.push(NEW_ROSTER_VALUE.split("|")[parts.length]!);
  const isEx = (i: number) => (imagePaths[i] ?? "").includes("_EX");
  const image = Number.parseInt(parts[1]!, 10);
  const current = Number.isFinite(image) && image >= 0 ? image : 0;
  if (inv.ex && !isEx(current)) { const first = imagePaths.findIndex((_, i) => isEx(i)); if (first >= 0) parts[1] = String(first); }
  if (!inv.ex && isEx(current)) { const first = imagePaths.findIndex((_, i) => !isEx(i)); parts[1] = String(Math.max(0, first)); }
  parts[0] = String(Math.max(0, Math.min(9, inv.level - 1)));
  parts[4] = inv.role ? "1" : "0";
  parts[5] = String(Math.max(0, Math.min(5, Math.round(inv.energy / 2))));
  return { rawValue: parts.slice(0, 6).join("|"), syncLevel: Math.min(5, inv.level), isEx: inv.ex && (imagePaths.length === 0 || isEx(Number(parts[1]))) };
}

/** A sheet PoMa grid link with the move level (`s`) swapped for the member's own; the rest of the grid is the example's. */
export function adjustGridLink(url: string | null | undefined, have: Pick<Investment, "level"> | null) {
  if (!url) return "";
  if (!have) return url;
  try {
    const u = new URL(url);
    const hash = u.hash;
    const q = hash.indexOf("?");
    if (q < 0) return url;
    const params = new URLSearchParams(hash.slice(q + 1));
    params.set("s", String(Math.min(5, have.level)));
    u.hash = `${hash.slice(0, q)}?${params.toString()}`;
    return u.toString();
  } catch { return url; }
}
