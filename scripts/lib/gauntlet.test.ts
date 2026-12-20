import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEdges, DEFAULT_PREFS, difficultyIcons, effectMitigation, investmentGap, maxRounds, pairEffects, parseInvestment, planRounds,
  rosterInvestment, rosterView, summarisePlan, type GauntletSolo, type PlanEdge, type PlanOptions,
} from "../../src/lib/gauntlet";

test("parseInvestment reads the sheet's move level notation", () => {
  assert.deepEqual(parseInvestment("5 EX R +10E"), { level: 5, ex: true, role: true, potential: false, energy: 10 });
  assert.deepEqual(parseInvestment("3"), { level: 3, ex: false, role: false, potential: false, energy: 0 });
  assert.deepEqual(parseInvestment("1 20/20"), { level: 1, ex: false, role: false, potential: true, energy: 0 });
  assert.deepEqual(parseInvestment("10 EX R +4E"), { level: 10, ex: true, role: true, potential: false, energy: 4 });
  assert.deepEqual(parseInvestment("2 EX"), { level: 2, ex: true, role: false, potential: false, energy: 0 });
  assert.equal(parseInvestment("3 EX +2E").role, false);
});

test("rosterInvestment turns a tracker entry into the same shape", () => {
  // level index 6 = 5/5 + SA2, EX image, EX role unlocked, grid index 3 = 66 energy (+6E)
  assert.deepEqual(rosterInvestment({ syncLevel: 5, isEx: true, rawValue: "6|1|0|000|1|3" }), { level: 7, ex: true, role: true, potential: false, energy: 6 });
  assert.deepEqual(rosterInvestment({ syncLevel: 2, isEx: false, rawValue: "1|0|0|000|0|0" }), { level: 2, ex: false, role: false, potential: false, energy: 0 });
  assert.equal(rosterInvestment({ syncLevel: 3, isEx: false, rawValue: "" }).level, 3);
});

test("investmentGap lists what a roster entry lacks and costs more for bigger gaps", () => {
  const have = rosterInvestment({ syncLevel: 3, isEx: true, rawValue: "2|1|0|000|0|0" });
  assert.deepEqual(investmentGap(have, parseInvestment("3 EX")).missing, []);
  const gap = investmentGap(have, parseInvestment("5 EX R +4E"));
  assert.deepEqual(gap.missing, ["Move level 3/5 → 5/5", "EX role", "Grid energy +0 → +4"]);
  assert.ok(gap.cost > investmentGap(have, parseInvestment("4 EX")).cost);
  assert.deepEqual(investmentGap(null, parseInvestment("1")).missing, ["Not owned"]);
});

test("difficulty icons ignore variation selectors and group the disable icons", () => {
  assert.deepEqual(difficultyIcons("⚠️🔁💦").map((i) => i.icon), ["⚠", "🔁", "💦"]);
  assert.deepEqual(difficultyIcons("💤").map((i) => i.icon), ["💦"]);
  assert.deepEqual(difficultyIcons(""), []);
});

const solo = (b: number, p: string, ml: string, diff = ""): GauntletSolo => ({ b, p, ml, lv: null, grid: null, lucky: "", src: "", vid: null, diff, note: "" });

test("buildEdges keeps the cheapest ready solo per pair and boss, and honours excluded icons", () => {
  const solos = [solo(0, "a", "5 EX R"), solo(0, "a", "2"), solo(0, "b", "1", "🚫"), solo(1, "a", "4")];
  const roster = rosterView([{ pairId: "a", syncLevel: 2, isEx: false, rawValue: "1|0|0|000|0|0" }, { pairId: "b", syncLevel: 5, isEx: true, rawValue: "4|1|0|000|1|5" }]);
  const edges = buildEdges({ solos }, [0, 1], roster, DEFAULT_PREFS, { ownedOnly: true });
  const a0 = edges.find((e) => e.pairId === "a" && e.boss === 0)!;
  assert.equal(solos[a0.solo]!.ml, "2");
  assert.equal(a0.ready, true);
  assert.equal(edges.find((e) => e.pairId === "a" && e.boss === 1)!.ready, false);
  assert.equal(edges.some((e) => e.pairId === "b"), false, "🚫 solos are excluded by default");
  const open = buildEdges({ solos }, [0], roster, { ...DEFAULT_PREFS, excludeIcons: [] }, { ownedOnly: true });
  assert.ok(open.some((e) => e.pairId === "b"));
  assert.equal(buildEdges({ solos }, [0], roster, DEFAULT_PREFS, { ownedOnly: true }).some((e) => e.pairId === "c"), false);
});

const edge = (pairId: string, boss: number, cost = 0, ready = true): PlanEdge => ({ pairId, boss, solo: 0, ready, cost, gap: { cost, missing: ready ? [] : ["x"] } });
const options = (edges: PlanEdge[], extra: Partial<PlanOptions> = {}): PlanOptions => ({ bosses: [0, 1, 2], edges, blocked: new Set(), done: new Map(), ...extra });

test("maxRounds is exact where a greedy round-by-round search is not", () => {
  // x can do bosses 0 or 1, y only 0, z only 1, w/v only boss 2. Two rounds need x on neither's critical path: y→0, z→1 first round is
  // fine but a second round needs x for 0 or 1 and nothing else covers the other boss.
  const edges = [edge("x", 0), edge("x", 1), edge("y", 0), edge("z", 1), edge("w", 2), edge("v", 2)];
  assert.equal(maxRounds(options(edges)), 1);
  // Add a second spare for boss 0: now two rounds exist only if x goes to boss 1 and the new one to boss 0.
  assert.equal(maxRounds(options([...edges, edge("y2", 0)])), 2);
});

test("planRounds picks the cheapest set and numbers rounds after clears already made", () => {
  const edges = [edge("a", 0, 5), edge("b", 0, 1), edge("c", 1, 2), edge("d", 1, 9), edge("e", 2, 0), edge("f", 2, 4)];
  const plan = planRounds(options(edges), 1);
  assert.equal(plan.feasible, true);
  assert.deepEqual(plan.assignments.map((a) => a.edge.pairId).sort(), ["b", "c", "e"]);
  assert.equal(plan.totalCost, 3);

  const second = planRounds(options(edges), 2);
  assert.equal(second.feasible, true);
  assert.equal(second.totalCost, 21); // every pair used once

  // Boss 0 already has one clear (pair a, now blocked): round 2 needs one more pair there, round 1 is done for it.
  const resumed = planRounds(options(edges, { blocked: new Set(["a"]), done: new Map([[0, 1]]) }), 2);
  assert.equal(resumed.feasible, true);
  assert.deepEqual(resumed.assignments.filter((a) => a.boss === 0).map((a) => [a.edge.pairId, a.round]), [["b", 2]]);
  assert.equal(resumed.assignments.filter((a) => a.boss === 1).length, 2);
});

test("an infeasible target reports what is missing", () => {
  const plan = planRounds(options([edge("a", 0), edge("b", 1)]), 1);
  assert.equal(plan.feasible, false);
  assert.deepEqual(plan.missing, [{ boss: 2, count: 1 }]);
});

test("a pair is never used twice, and readyOnly limits rounds to what the roster can do now", () => {
  const edges = [edge("a", 0), edge("a", 1), edge("a", 2), edge("b", 0, 3, false), edge("c", 1, 3, false), edge("d", 2, 3, false)];
  const summary = summarisePlan(options(edges));
  assert.equal(summary.readyRounds, 0);
  assert.equal(summary.possibleRounds, 1);
  const plan = planRounds(options(edges), 1);
  const ids = plan.assignments.map((a) => a.edge.pairId);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.filter((x) => x === "a").length, 1, "a flexible pair fills one boss, not three");
  assert.equal(ids.length, 3);
});

test("pairEffects reads the opponent debuffs and statuses from tracker tags", () => {
  const effects = pairEffects(["Stat Drop: Defense: An Opponent", "Stat Drop: SpDef: All Opponents", "Stat Drop: Attack: Self", "Status: Badly Poison", "Interference: Flinch", "Stat Boost: Crit: Self"]);
  assert.deepEqual(effects.map((e) => [e.kind, e.key, e.wide]), [["drop", "Defense", false], ["drop", "Sp. Defense", true], ["status", "(Bad) Poison", false], ["interference", "Flinch", false]]);
  const intel = { stats: [{ stat: "Defense", bars: [], mitigation: "5" }, { stat: "Sp. Defense", bars: [], mitigation: "0" }], statuses: [{ status: "(Bad) Poison", mitigation: "10" }, { status: "Flinch", mitigation: "Immune" }], syncMove: null, special: "", bars: [], weakness: [] };
  assert.deepEqual(effects.map((e) => effectMitigation(intel, e)), [5, 0, 10, null]);
});

test("needsCookie spots tagged and described special-cookie solos", async () => {
  const { needsCookie } = await import("../../src/lib/gauntlet");
  assert.equal(needsCookie({ diff: "⛔🥠", note: "" }), true);
  assert.equal(needsCookie({ diff: "", note: "Tower skill needed" }), true);
  assert.equal(needsCookie({ diff: "✔", note: "Easy, spam move 2" }), false);
});

test("avoidCookies pushes a cookie solo behind an alternative but still allows it", async () => {
  const { buildEdges, DEFAULT_PREFS } = await import("../../src/lib/gauntlet");
  const solo = (p: string, note: string) => ({ b: 0, p, ml: "5 EX", lv: 0, grid: null, lucky: "", src: "", vid: "", diff: "", note });
  const data = { solos: [solo("a", "Tower skill needed"), solo("b", "")] };
  const on = buildEdges(data, [0], null, DEFAULT_PREFS);
  assert.equal(on.length, 2);
  assert.ok(on.find((e) => e.pairId === "a")!.cost > on.find((e) => e.pairId === "b")!.cost);
  const off = buildEdges(data, [0], null, { ...DEFAULT_PREFS, avoidCookies: false });
  assert.equal(off.find((e) => e.pairId === "a")!.cost, off.find((e) => e.pairId === "b")!.cost);
});

test("withInvestment rewrites level, role, energy and EX image but keeps the rest", async () => {
  const { withInvestment, rosterInvestment } = await import("../../src/lib/gauntlet");
  const images = ["a.png", "a_EX.png"];
  const next = withInvestment("2|0|1|010|0|0", { level: 8, ex: true, role: true, energy: 6 }, images);
  assert.equal(next.rawValue, "7|1|1|010|1|3");
  assert.equal(next.syncLevel, 5);
  assert.equal(next.isEx, true);
  const inv = rosterInvestment({ rawValue: next.rawValue, syncLevel: next.syncLevel, isEx: next.isEx });
  assert.deepEqual([inv.level, inv.ex, inv.role, inv.energy], [8, true, true, 6]);
  assert.equal(withInvestment("9|1|0|000|1|3", { level: 9, ex: false, role: false, energy: 0 }, images).rawValue, "8|0|0|000|0|0");
  assert.equal(withInvestment(undefined, { level: 1, ex: false, role: false, energy: 0 }).rawValue, "0|0|0|000|0|0");
});

test("adjustGridLink swaps only the move level", async () => {
  const { adjustGridLink } = await import("../../src/lib/gauntlet");
  const url = "https://pomatools.github.io/#/pairs/9901/21400?s=3&l=150&r=6&p=0&a=12021901&g=AAEC%3D";
  const out = adjustGridLink(url, { level: 5 });
  assert.match(out, /[?&]s=5/);
  assert.match(out, /l=150/);
  assert.match(out, /g=AAEC/);
  assert.equal(adjustGridLink(null, { level: 5 }), "");
  assert.equal(adjustGridLink(url, null), url);
});

test("unrated solos rank between known-easy and known-moderate", async () => {
  const { difficultyPenalty, isUnrated } = await import("../../src/lib/gauntlet");
  assert.equal(isUnrated(""), true);
  assert.equal(isUnrated("✔️"), false);
  const unrated = difficultyPenalty("");
  assert.ok(unrated > difficultyPenalty("✔"));
  assert.ok(unrated > difficultyPenalty("🔰"));
  assert.ok(unrated < difficultyPenalty("⚠"));
});

test("deluxe cookie skills are the level 2-3 tiers and rank behind ordinary skills", async () => {
  const { needsDeluxeCookie, buildEdges, DEFAULT_PREFS } = await import("../../src/lib/gauntlet");
  for (const yes of ["Fast Track 2", "Stoic 2", "Mind Games 2 (reccomended)"]) assert.equal(needsDeluxeCookie({ lucky: yes }), true, yes);
  for (const no of ["Critical Strike 2", "Critical Strike 3", "Vigilance", "Fast Track 1", "Enlightenment 9", "Grass Guard", "", "Rosa’s Focused Effort"]) assert.equal(needsDeluxeCookie({ lucky: no }), false, no);
  const solo = (p: string, lucky: string) => ({ b: 0, p, ml: "5 EX", lv: 0, grid: null, lucky, src: "", vid: "", diff: "", note: "" });
  const data = { solos: [solo("a", "Fast Track 2"), solo("b", "Vigilance")] };
  const cost = (prefs: typeof DEFAULT_PREFS, id: string) => buildEdges(data, [0], null, prefs).find((e) => e.pairId === id)!.cost;
  assert.ok(cost(DEFAULT_PREFS, "a") > cost(DEFAULT_PREFS, "b"));
  assert.equal(cost({ ...DEFAULT_PREFS, avoidDeluxe: false }, "a"), cost(DEFAULT_PREFS, "b"));
});

test("the deluxe list can be switched per skill", async () => {
  const { needsDeluxeCookie, DEFAULT_PREFS } = await import("../../src/lib/gauntlet");
  assert.equal(needsDeluxeCookie({ lucky: "Stoic 2" }, [...DEFAULT_PREFS.deluxeOff, "stoic 2"]), false);
  assert.equal(needsDeluxeCookie({ lucky: "Critical Strike 2" }, []), true);
});
