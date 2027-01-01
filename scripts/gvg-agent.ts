// Agent/admin CLI for the current challenge's Battle Plan and team library (local Supabase).
// Reads are free; every write previews a diff and only saves with --apply.
// Usage: npm.cmd run agent -- <command> [options]    (npm.cmd run agent -- help)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeRelease, EVENT_TICKETS, MAX_ATTACKS_PER_DAY } from "../shared/ticket-rules.mjs";
import { COMMANDS, HELP, helpFor, similarCommands } from "./lib/agent-help";
import type { PlanOp } from "./lib/agent-ops";
type BattleReportHp = { center: number | null; left: number | null; right: number | null };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// What was typed or is missing needs its message only; anything else keeps its trace.
process.on("uncaughtException", (e) => { console.error(e?.constructor === Error ? e.message : e); process.exit(1); });

/* ---------- args ---------- */
const argv = process.argv.slice(2);
const command = argv[0] ?? "help";
const BOOLEAN_FLAGS = new Set(["remote", "apply", "json", "forward", "overwrite", "this-challenge", "help", "clear", "clears", "grid"]);
const positional: string[] = [];
const flags = new Map<string, string[]>();
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const key = a.slice(2);
    const val = !BOOLEAN_FLAGS.has(key) && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    flags.set(key, [...(flags.get(key) ?? []), val]);
  } else positional.push(a);
}
const flag = (k: string) => flags.get(k)?.at(-1);
const has = (k: string) => flags.has(k);
const need = (k: string) => {
  const v = flag(k);
  if (v === undefined || v === "true") throw new Error(`--${k} is required. See: help`);
  return v;
};
const num = (k: string) => {
  const v = Number(need(k));
  if (!Number.isFinite(v)) throw new Error(`--${k} must be a number`);
  return v;
};

const about = has("help") && command !== "help" ? command : command === "help" ? positional[0] : command;
if (about && about !== "help" && !COMMANDS.includes(about)) {
  const near = similarCommands(about);
  console.error(`Unknown command "${about}".${near.length ? ` Did you mean ${near.join(" or ")}?` : ""} See: help`);
  process.exit(1);
}
if (command === "help" || has("help")) {
  console.log((about && helpFor(about)) || HELP);
  process.exit(0);
}
if (command === "kit") {
  const { kitText, pairFromBattleData } = await import("./lib/pair-kit");
  const { pair, texts } = await pairFromBattleData(positional.join(" "), path.join(root, "public", "battle-data"));
  console.log(has("json") ? JSON.stringify(pair, null, 2) : kitText(pair, texts, { grid: has("grid") }));
  process.exit(0);
}

/* ---------- rotations ---------- */
/** Reads and plays the file, and prints how it goes. Throws when it can't be saved. */
async function checkedRotation(sourcesOf: (kit: import("../src/lib/battle-engine").BattleKit) => Promise<import("./lib/rotation-save").SaveSources>) {
  const file = positional[0];
  if (!file) throw new Error("Usage: rotation-save <file.json> [--apply]. See docs/SAVE-ROTATIONS.md.");
  const lib = await import("./lib/rotation-save");
  const rotation = lib.parseRotationFile(JSON.parse(await readFile(path.resolve(file), "utf8")));
  const { skip, testKit } = await import("./lib/engine-test-kit");
  if (skip) throw new Error(`Playing a rotation ${skip}.`);
  const kit = await testKit();
  const sources = await sourcesOf(kit);
  const checked = await lib.checkRotation(kit, rotation, sources);
  const { dcType } = await import("../src/lib/damage-challenge");
  const where = rotation.dc ? `Damage Challenge · ${dcType(checked.slot)}` : `${sources.exported.challenge.name} · ${sources.exported.leaders.find((l) => l.slot === checked.slot)!.name} C${rotation.circuit}`;
  console.log(`${rotation.name}\n${where}${rotation.tried ? "" : " · marked as calculated"}${rotation.folder ? ` · folder ${rotation.folder}` : ""}\n\n${checked.lines.join("\n")}`);
  for (const w of checked.warnings) console.log(`! ${w}`);
  if (checked.problems.length) throw new Error(`Not saved:\n${checked.problems.map((p) => `  ${p}`).join("\n")}`);
  return { lib, rotation, checked, exported: sources.exported };
}

if (command === "rotation-save" && has("battles")) {
  if (has("apply") || has("remote")) throw new Error("--battles works without a sign-in, so it can't save. Leave it out to save with --apply, or use --sql.");
  const by = has("sql") ? need("by") : "", out = has("sql") ? need("sql") : "";
  const exported = JSON.parse(await readFile(path.resolve(need("battles")), "utf8")) as import("../shared/challenge-export.mjs").ChallengeExport;
  if (exported.schema !== "gvgplanner.challenge.v1") throw new Error("--battles needs a file written by challenge-export.");
  const { lib, rotation, checked } = await checkedRotation(async (kit) => (await import("./lib/rotation-save")).plainSources(kit, exported));
  if (out) {
    const { randomUUID } = await import("node:crypto");
    const { writeFile } = await import("node:fs/promises");
    const ids = rotation.attacks.map(() => randomUUID()), chainId = randomUUID();
    await writeFile(path.resolve(out), lib.insertSql(rotation, checked, { challengeId: exported.challenge.id, by, ids, chainId }), "utf8");
    console.log(`\nNOTHING SAVED YET. Wrote ${out}: run it once, after an OK to save. Its answer has to say "saved".`);
  } else console.log("\nCHECK ONLY. Nothing was saved.");
  process.exit(0);
}

/** Reads and plays the clears of the file, and prints how each goes. Throws when one can't be saved. */
async function checkedClears(sourcesOf: (kit: import("../src/lib/battle-engine").BattleKit) => Promise<import("./lib/clear-save").ClearSources>) {
  const file = positional[0];
  if (!file) throw new Error("Usage: clear-save <file.json> [--apply]. See docs/SAVE-ROTATIONS.md.");
  const lib = await import("./lib/clear-save");
  const clears = lib.parseClears(JSON.parse(await readFile(path.resolve(file), "utf8")));
  const { skip, testKit } = await import("./lib/engine-test-kit");
  if (skip) throw new Error(`Playing a clear ${skip}.`);
  const kit = await testKit(), sources = await sourcesOf(kit), checked: import("./lib/clear-save").CheckedClear[] = [];
  for (const clear of clears) {
    const c = await lib.checkClear(kit, clear, sources);
    if (checked.some((o) => o.name === c.name)) c.problems.push("Another clear of this file has the same name.");
    checked.push(c);
    console.log(`${c.name}\n   ${c.line}${[...c.warnings, ...c.problems].map((n) => `\n   ! ${n}`).join("")}`);
  }
  const bad = checked.filter((c) => c.problems.length);
  if (bad.length) throw new Error(`\nNot saved: ${bad.length} of ${checked.length} can't be saved like this.`);
  return { lib, checked };
}

if (command === "clear-save" && has("battles")) {
  if (has("apply") || has("remote")) throw new Error("--battles works without a sign-in, so it can't save. Leave it out to save with --apply, or use --sql.");
  const by = has("sql") ? need("by") : "", out = has("sql") ? need("sql") : "", read = async (key: string) => JSON.parse(await readFile(path.resolve(need(key)), "utf8"));
  const exported = (await read("battles")) as import("../shared/challenge-export.mjs").ChallengeExport, rows = await read("saved");
  const { lib, checked } = await checkedClears(async (kit) => ({ ...(await import("./lib/rotation-save")).plainSources(kit, exported), ...(await import("./lib/clear-save")).readRows(rows) }));
  if (out) {
    await (await import("node:fs/promises")).writeFile(path.resolve(out), lib.clearSql(checked, { challengeId: exported.challenge.id, by }), "utf8");
    console.log(`\nNOTHING SAVED YET. Wrote ${out}: run it once, after an OK to save. Its answer has to say "saved".`);
  } else console.log("\nCHECK ONLY. Nothing was saved.");
  process.exit(0);
}

/* ---------- env + client (values are never printed) ---------- */
// Local (default): .env.local + the seeded local admin.
// --remote: the hosted project the Rampardos bot uses. Reads bot/.env (never printed) and signs in
// as RAMPARDOS_REPORTING_PROFILE_ID via a one-time token minted with the service-role key; that key
// is used for nothing else, so plan reads/writes go through the normal admin RPCs and checks.
// Optional .env.remote.local overrides: REMOTE_SUPABASE_URL, REMOTE_SUPABASE_ANON_KEY,
// REMOTE_AGENT_EMAIL + REMOTE_AGENT_PASSWORD (sign in as a different, password-based admin).
async function readEnv(file: string, optional = false) {
  const out: Record<string, string> = {};
  let text: string;
  try {
    text = await readFile(path.join(root, file), "utf8");
  } catch {
    if (optional) return out;
    throw new Error(`Missing ${file}.`);
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) out[m[1].trim()] = m[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}
const remote = has("remote");
type SignIn = (client: NonNullable<typeof import("../src/lib/supabase").supabase>) => Promise<void>;
let signIn: SignIn;
if (remote) {
  const [bot, over] = await Promise.all([readEnv("bot/.env", true), readEnv(".env.remote.local", true)]);
  const url = over.REMOTE_SUPABASE_URL || bot.RAMPARDOS_SUPABASE_URL;
  if (!url) throw new Error("No hosted URL: set RAMPARDOS_SUPABASE_URL in bot/.env or REMOTE_SUPABASE_URL in .env.remote.local.");
  if (/127\.0\.0\.1|localhost/.test(url)) throw new Error("--remote resolved to a local URL; check bot/.env.");
  let anon = over.REMOTE_SUPABASE_ANON_KEY || process.env.REMOTE_SUPABASE_ANON_KEY;
  if (!anon) {
    // Publishable key is public; fetch it with the Management API token if one is set.
    const ref = new URL(url).host.split(".")[0];
    const token = process.env.SUPABASE_ACCESS_TOKEN;
    if (!token) throw new Error("Set REMOTE_SUPABASE_ANON_KEY (the hosted publishable/anon key) in .env.remote.local, or SUPABASE_ACCESS_TOKEN.");
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Couldn't fetch the hosted publishable key (Management API ${res.status}). Set REMOTE_SUPABASE_ANON_KEY instead.`);
    const keys = (await res.json()) as { api_key?: string; name?: string; type?: string }[];
    anon = keys.find((k) => k.type === "publishable")?.api_key ?? keys.find((k) => k.name === "anon")?.api_key;
    if (!anon) throw new Error("No publishable/anon key found for the hosted project. Set REMOTE_SUPABASE_ANON_KEY.");
  }
  process.env.VITE_SUPABASE_URL = url;
  process.env.VITE_SUPABASE_ANON_KEY = anon;
  if (over.REMOTE_AGENT_EMAIL && over.REMOTE_AGENT_PASSWORD) {
    signIn = async (client) => {
      const r = await client.auth.signInWithPassword({ email: over.REMOTE_AGENT_EMAIL, password: over.REMOTE_AGENT_PASSWORD });
      if (r.error) throw new Error(`Hosted sign-in failed (${r.error.message}).`);
    };
  } else {
    const serviceKey = bot.RAMPARDOS_SUPABASE_SERVICE_ROLE_KEY;
    const profileId = bot.RAMPARDOS_REPORTING_PROFILE_ID;
    if (!serviceKey || !profileId) throw new Error("bot/.env needs RAMPARDOS_SUPABASE_SERVICE_ROLE_KEY and RAMPARDOS_REPORTING_PROFILE_ID (or set REMOTE_AGENT_EMAIL/PASSWORD).");
    signIn = async (client) => {
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const user = await admin.auth.admin.getUserById(profileId);
      const email = user.data.user?.email;
      if (user.error || !email) throw new Error(`Reporting profile ${profileId} has no email login (${user.error?.message ?? "no email"}).`);
      const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
      if (link.error) throw new Error(`Couldn't create a sign-in token (${link.error.message}).`);
      const r = await client.auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: "magiclink" });
      if (r.error) throw new Error(`Hosted sign-in failed (${r.error.message}).`);
    };
  }
} else {
  const env = await readEnv(".env.local");
  for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.VITE_SUPABASE_URL ?? ""))
    throw new Error("VITE_SUPABASE_URL in .env.local is not local. Use --remote for the hosted project.");
  signIn = async (client) => {
    const r = await client.auth
      .signInWithPassword({ email: process.env.LOCAL_ADMIN_EMAIL ?? "admin@gvgplanner.local", password: process.env.LOCAL_ADMIN_PASSWORD ?? "GauntletAdmin123!" })
      .catch((e: Error) => {
        throw new Error(`Can't reach local Supabase (${e.message}). Start it (npx supabase start) and run this on the same machine.`);
      });
    if (r.error) throw new Error(`Local admin sign-in failed (${r.error.message}). Is Supabase running? npx supabase status`);
  };
}
const target = remote ? `HOSTED ${new URL(process.env.VITE_SUPABASE_URL!).host}` : "local";

const { supabase } = await import("../src/lib/supabase");
const data = await import("../src/lib/gvg-data");
const planData = await import("../src/lib/battle-plan-data");
const teamData = await import("../src/lib/team-templates-data");
const ops = await import("./lib/agent-ops");
const bp = await import("../src/lib/battle-plan");
const outlookLib = await import("../src/lib/outlook");
const tp = await import("../src/lib/team-planning");
const av = await import("../shared/availability.mjs");
const availabilityData = await import("../src/lib/availability-data");
if (!supabase) throw new Error("Supabase is not configured.");

await signIn(supabase);
if (!json()) console.error(`[target: ${target}]`);
function json() {
  return has("json");
}

try {
  if (has("challenge") && !["rotation-save", "clear-save", "rotations", "rotation-show", "challenge-export"].includes(command)) throw new Error("--challenge only works with challenge-export and the rotation commands.");
  const current = has("challenge") ? ops.pickChallenge(await data.fetchChallengeList(), need("challenge")) : await data.fetchCurrentChallenge();
  if (!current) throw new Error("No current challenge.");
  const challenge = current;
  const catalogRequest = data.fetchCatalog();
  const [everyone, catalogFull, templates, workspace] = await Promise.all([
    data.fetchImportedMembers(catalogRequest),
    catalogRequest,
    teamData.fetchTeamTemplates(),
    planData.fetchBattleWorkspace(challenge),
  ]);
  // Linked guests have a roster too, but no part in the plan.
  const catalog = catalogFull.byId, members = everyone.filter((m) => !m.guestName);
  const ctx = { challenge, members, templates, catalog };
  const { plan, reports } = workspace;
  const json = has("json");
  const out = (value: unknown, text: () => string) => console.log(json ? JSON.stringify(value, null, 2) : text());
  /** The newest first, like those of a Gym Battle. */
  const dcRotations = async () => {
    const [{ fetchAllSimulations }, { byMode }] = await Promise.all([import("../src/lib/simulations-data"), import("../src/lib/damage-challenge")]);
    return byMode(await fetchAllSimulations(challenge.id)).dc;
  };
  const leaderArg = () => ops.resolveLeader(challenge, need("leader"));
  const leaderName = (slot: number) => challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ?? `Leader ${slot}`;
  const pairLabel = (id: string) => catalog.get(id)?.label ?? id;
  const today = bp.eventDay(plan.startAt);
  const gymAvailability = await availabilityData.fetchGymAvailability().catch((e: Error) => {
    console.error(`[availability not loaded (${e.message}); days ignore it]`);
    return null;
  });
  const availableDays = gymAvailability ? av.eventAvailability(gymAvailability, plan.startAt ?? bp.datamineBattleStart(challenge)) : undefined;
  const schedule = bp.planSchedule(plan, reports, { availableDays, leaderSlots: challenge.leaders.map((l) => l.slotNumber), fromDay: has("from-day") ? num("from-day") : Math.max(1, today ?? 1) });
  const memberName = (id: string) => everyone.find((m) => m.id === id)?.displayName ?? id;

  async function commitPlan(next: BattlePlan, notes: string[]) {
    for (const n of notes) console.log(n);
    const diff = ops.diffPlans(ctx, plan, next, reports);
    if (!diff.length) return console.log("No changes.");
    console.log(diff.join("\n\n"));
    if (!has("apply")) return console.log(`\nPREVIEW ONLY (${target}, plan v${plan.version}). Re-run with --apply to save.`);
    await planData.saveBattlePlan(challenge.id, next);
    console.log(`\nSaved to ${target}. Plan was v${plan.version}. Admins with the Battle Plan open should reload before editing.`);
  }
  type BattlePlan = typeof plan;
  /** Saves plan settings that live outside the cells, showing them before and after. */
  async function saveSettings(next: BattlePlan, describe: (p: BattlePlan) => string) {
    console.log(`BEFORE ${describe(plan)}\nAFTER  ${describe(next)}`);
    if (describe(plan) === describe(next)) return console.log("No changes.");
    if (!has("apply")) return console.log(`\nPREVIEW ONLY (${target}, plan v${plan.version}). Re-run with --apply to save.`);
    await planData.saveBattlePlan(challenge.id, next);
    console.log(`\nSaved to ${target}. Plan was v${plan.version}. Admins with the Battle Plan open should reload before editing.`);
  }

  async function readAvailability(): Promise<import("./lib/agent-ops").CurrentAvailability> {
    try {
      return (await availabilityData.fetchGymAvailability()) as import("./lib/agent-ops").CurrentAvailability;
    } catch (e) {
      throw new Error(`Availability tables unavailable (${(e as Error).message}). Apply migration 20261203020000_member_availability.sql first.`);
    }
  }

  switch (command) {
    case "status": {
      const rows = challenge.leaders.map((l) => {
        const next = bp.nextCircuit(plan, reports, l.slotNumber);
        const planned = plan.cells.filter((c) => c.leaderSlot === l.slotNumber && c.attempts.length).map((c) => c.circuit).sort((a, b) => a - b);
        return { slot: l.slotNumber, leader: l.leaderName, weakness: l.weaknessType, nextCircuit: next, plannedCircuits: planned };
      });
      const tickets = members.map((m) => {
        const spent = reports.filter((r) => r.memberId === m.id && (r.status === "completed" || r.status === "in_progress")).reduce((s, r) => s + r.tickets, 0);
        // Unreported attempts on cleared battles won't be played, so they don't count (same rule as the UI).
        const sum = (scope: "goal" | "tentative") => bp.pendingBattleAttempts(plan, reports, scope).filter(({ attempt: a }) => a.memberId === m.id).reduce((s, { attempt: a }) => s + a.tickets, 0);
        const planned = sum("goal");
        const tentative = sum("tentative");
        return { member: m.displayName, id: m.id, spent, planned, left: EVENT_TICKETS - spent - planned, tentative, leftAfterTentative: EVENT_TICKETS - spent - planned - tentative };
      });
      const goal = bp.goalCircuit(plan);
      const hasTentative = goal < plan.circuitCount;
      out({ challenge: challenge.name, planVersion: plan.version, circuitCount: plan.circuitCount, goalCircuit: goal, leaders: rows, tickets }, () =>
        [
          `${challenge.name} · plan v${plan.version} · ${plan.circuitCount} circuits${hasTentative ? ` · goal C${goal} (C${goal + 1}–C${plan.circuitCount} tentative)` : ""}`,
          ...rows.map((r) => `  ${r.slot}. ${r.leader} (${r.weakness}) · next C${r.nextCircuit ?? "done"} · planned ${r.plannedCircuits.length ? `C${r.plannedCircuits.join(",")}` : "none"}`),
          "",
          hasTentative ? `Tickets (of 30): spent + planned to C${goal} → left  |  + tentative → left after` : "Tickets (of 30): spent + planned → left",
          ...tickets.filter((t) => t.spent || t.planned || t.tentative).map((t) => `  ${t.member}: ${t.spent} + ${t.planned} → ${t.left}${t.left < 0 ? "  ⚠ OVER" : ""}${hasTentative ? `  |  + ${t.tentative} → ${t.leftAfterTentative}${t.leftAfterTentative < 0 ? " ⚠" : ""}` : ""}`),
          `  (${tickets.filter((t) => !t.spent && !t.planned && !t.tentative).length} members with nothing planned)`,
        ].join("\n"),
      );
      break;
    }
    case "show": {
      const slot = leaderArg();
      const from = has("circuit") ? num("circuit") : has("from") ? num("from") : 1;
      const to = has("circuit") ? num("circuit") : has("to") ? num("to") : plan.circuitCount;
      const cells = Array.from({ length: to - from + 1 }, (_, i) => bp.getCell(plan, slot, from + i));
      out(cells, () => [`${leaderName(slot)} (slot ${slot})`, ...cells.map((c) => ops.describeCell(ctx, c, reports, schedule))].join("\n"));
      break;
    }
    case "outlook": {
      const o = outlookLib.buildOutlook(challenge, plan, reports, members.map((m) => m.id), (c, s) => bp.battleRuleKey(challenge, c, s));
      const M = (v: number | null) => (v === null ? "?" : `${(v / 1e6).toFixed(1)}M`);
      const run = (r: import("../src/lib/outlook").OutlookRun) => `${memberName(r.memberId)} ${r.purpose === "setup" ? "setup " : ""}${r.tickets}t${r.reported ? (r.inProgress ? " (live)" : " (done)") : ""}`;
      out(o, () => o.gate === null ? "Every planned circuit is cleared." : [
        `${challenge.name} · plan v${plan.version} · gate C${o.gate}${o.next ? ` → C${o.next}` : ""} · ${o.ticketsLeft} tickets left · ${o.toCloseGate} to close C${o.gate}${o.next ? ` · ${o.onNext} on C${o.next}` : ""}`,
        `C${o.gate}:`,
        ...o.open.map((b) => `  ${leaderName(b.leaderSlot)}: ${b.cleared ? "cleared" : `left C ${b.stale.center ? "≤" : ""}${M(b.remaining.center)} L ${b.stale.left ? "≤" : ""}${M(b.remaining.left)} R ${b.stale.right ? "≤" : ""}${M(b.remaining.right)} · to do: ${b.pending.map(run).join(", ") || "nothing planned"}`}`),
        ...(o.next ? [`C${o.next}:`, ...o.lanes.map((l) => `  ${leaderName(l.leaderSlot)} (${l.planned}t${l.pace ? `, ~${Math.round(l.pace.expected)}t at C${l.pace.circuit} pace` : ""}): ${l.runs.map(run).join(", ") || "nothing planned"}`)] : []),
        "Tickets: left = C" + o.gate + (o.next ? ` + C${o.next}` : "") + " + later + unplanned",
        ...o.members.filter((m) => m.left > 0 || m.current + m.next + m.later > 0).map((m) => `  ${memberName(m.memberId)}: ${m.left} = ${m.current} + ${m.next} + ${m.later} + ${m.rest}${m.rest < 0 ? " ⚠" : ""}`),
      ].join("\n"));
      break;
    }
    case "schedule": {
      const rules = bp.planTicketRules(plan);
      const rows = schedule.timeline.map((d) => ({
        day: d.day,
        leaders: d.leaders.map((l) => ({ leader: leaderName(l.slot), through: l.through, gate: l.gate, why: bp.describeGate(l.gate, memberName) })),
      }));
      const unfitOf = (tentative: boolean) => plan.cells.flatMap((c) => c.attempts.filter((a) => schedule.days.get(a.id)?.day === null && Boolean(schedule.days.get(a.id)?.tentative) === tentative).map((a) => `${leaderName(c.leaderSlot)} C${c.circuit} ${memberName(a.memberId)} ${a.tickets}t`));
      const unfit = unfitOf(false);
      const tentativeUnfit = unfitOf(true);
      const tentativeRows = (schedule.tentativeTimeline ?? []).map((d) => ({
        day: d.day,
        leaders: d.leaders.map((l) => ({ leader: leaderName(l.slot), through: l.through, gate: l.gate, why: bp.describeGate(l.gate, memberName) })),
      }));
      const conflicts = bp.scheduleProblems(plan, schedule).map(({ cell, attempt: a, day, cause, byHand }) => ({ cause, byHand, leader: leaderName(cell.leaderSlot), circuit: cell.circuit, member: memberName(a.memberId), tickets: a.tickets, day }));
      out({ rules, conflicts, fromDay: schedule.timeline[0]?.day, goalCircuit: schedule.goalCircuit, days: rows, unfit, tentativeDays: tentativeRows, tentativeUnfit }, () =>
        [
          `Days from tickets (${describeRelease(rules.release)}), availability and ${rules.attacksPerDay === null ? "no daily attack limit" : `at most ${rules.attacksPerDay} attacks per player per day`}${Object.keys(rules.playerAttacksPerDay).length ? " (some players have their own)" : ""}${today ? ` (event day ${today})` : ""}: "through" = last circuit whose planned attempts are done by the end of the day.`,
          ...rows.map((d) => [
            `Day ${d.day}`,
            ...d.leaders.map((l) => `  ${l.leader.padEnd(10)} through ${l.through ? `C${l.through}` : "—"}${l.gate ? ` · next ${l.why}` : " · plan done"}`),
          ].join("\n")),
          unfit.length ? `\nDon't fit in the event: ${unfit.join("; ")}` : "",
          conflicts.length ? `\nScheduling conflicts:\n${conflicts.map((c) => `  ${c.leader} C${c.circuit} ${c.member} ${c.tickets}t: ${c.byHand ? "set for" : "fits on no earlier day than"} day ${c.day}, ${c.cause === "limit" ? "over the daily limit" : "not available then"}`).join("\n")}` : "",
          ...(tentativeRows.length
            ? [
                `\nTentative circuits (after C${schedule.goalCircuit}), on the tickets left after the goal:`,
                ...tentativeRows.map((d) => [
                  `Day ${d.day}`,
                  ...d.leaders.map((l) => `  ${l.leader.padEnd(10)} through ${l.through ? `C${l.through}` : "—"}${l.gate ? ` · next ${l.why}` : l.through ? " · plan done" : " · nothing tentative planned"}`),
                ].join("\n")),
                tentativeUnfit.length ? `\nTentative attempts that don't fit: ${tentativeUnfit.join("; ")}` : "",
              ]
            : []),
        ].join("\n"),
      );
      break;
    }
    case "tickets": {
      const release = flag("release");
      if (release !== undefined && !["all", "daily", "auto"].includes(release)) throw new Error("--release must be all, daily or auto.");
      const member = has("member") ? ops.resolveMember(ctx, need("member")).id : null;
      if (member && !has("per-day") && !has("no-per-day")) throw new Error("--member needs --per-day N or --no-per-day.");
      const gymPerDay = plan.strategy?.attacksPerDay ?? null;
      const perDay = has("no-per-day") ? null : has("per-day") ? num("per-day") : gymPerDay;
      const own = { ...plan.strategy?.playerAttacksPerDay };
      if (perDay !== null && (!Number.isInteger(perDay) || perDay < 1 || perDay > MAX_ATTACKS_PER_DAY)) throw new Error(`--per-day must be 1–${MAX_ATTACKS_PER_DAY}.`);
      if (member && perDay === null) delete own[member];
      else if (member && perDay !== null) own[member] = perDay;
      const next: BattlePlan = { ...plan, strategy: {
        ...(plan.strategy ?? bp.emptyStrategy()), attacksPerDay: member ? gymPerDay : perDay, playerAttacksPerDay: own,
        ...(release === undefined ? {} : { ticketRelease: release === "auto" ? null : (release as "all" | "daily") }),
      } };
      const describe = (p: BattlePlan) => {
        const r = bp.planTicketRules(p);
        return `${describeRelease(r.release)}${p.strategy?.ticketRelease ? "" : " (by event date)"} · ${r.attacksPerDay === null ? "no daily attack limit" : `at most ${r.attacksPerDay} attacks per player per day${p.strategy?.attacksPerDay ? "" : " (default)"}`}${Object.entries(r.playerAttacksPerDay).map(([id, n]) => ` · ${memberName(id)} ${n}`).join("")}`;
      };
      await saveSettings(next, describe);
      break;
    }
    case "goal": {
      // Goal circuit and circuits shown live outside the cells, so this writes without a cell diff.
      const circuits = has("circuits") ? num("circuits") : plan.circuitCount;
      if (!Number.isInteger(circuits) || circuits < 1 || circuits > 60) throw new Error("--circuits must be 1–60.");
      if (circuits < plan.circuitCount && (plan.cells.some((c) => c.circuit > circuits && c.attempts.length) || reports.some((r) => r.circuit > circuits && r.status !== "void")))
        throw new Error(`Circuits after C${circuits} have attempts or reports; clear them first.`);
      const goalValue = has("clear") ? null : has("circuit") ? num("circuit") : (plan.strategy?.goalCircuit ?? null);
      if (goalValue !== null && (!Number.isInteger(goalValue) || goalValue < 1 || goalValue > circuits)) throw new Error(`--circuit must be 1–${circuits}.`);
      const next = { ...plan, circuitCount: circuits, cells: plan.cells.filter((c) => c.circuit <= circuits), strategy: { ...(plan.strategy ?? { allocations: [], dayOneMemberIds: [], notes: "" }), goalCircuit: goalValue } };
      const describe = (p: typeof plan) => `${p.circuitCount} circuits shown · goal ${p.strategy?.goalCircuit ? `C${Math.min(p.strategy.goalCircuit, p.circuitCount)}` : "all"}`;
      await saveSettings(next, describe);
      break;
    }
    case "notes-replace": {
      const find = need("find");
      const replacement = flag("replace") === "true" ? "" : flag("replace") ?? "";
      const slot = has("leader") ? leaderArg() : null;
      const reported = new Set(reports.filter((r) => r.status !== "void").map((r) => r.attemptId));
      let count = 0;
      const next = {
        ...plan,
        cells: plan.cells.map((cell) => (slot !== null && cell.leaderSlot !== slot ? cell : {
          ...cell,
          attempts: cell.attempts.map((a) => {
            if (reported.has(a.id) || !a.notes.includes(find)) return a;
            count += 1;
            return { ...a, notes: a.notes.split(find).join(replacement).replace(/\s{2,}/g, " ").trim() };
          }),
        })),
      };
      await commitPlan(next, [`${count} attempt note${count === 1 ? "" : "s"} contain "${find}"${reported.size ? " (reported attempts are left alone)" : ""}.`]);
      break;
    }
    case "rules": {
      const slot = leaderArg();
      const rows = Array.from({ length: plan.circuitCount }, (_, i) => ({ circuit: i + 1, key: bp.battleRuleKey(challenge, i + 1, slot), label: bp.battleRule(challenge, i + 1, slot) }));
      out(rows, () => rows.map((r) => `C${r.circuit}: ${r.label}${r.key ? `   [key: ${r.key}]` : ""}`).join("\n"));
      break;
    }
    case "rotation-save": {
      const [{ buildChallengeExport }, sims, chains, folders, { fetchBuildAccess }] = await Promise.all([import("../shared/challenge-export.mjs"), import("../src/lib/simulations-data"),
        import("../src/lib/attack-chains-data"), import("../src/lib/rotation-folders-data"), import("../src/lib/member-builds-data")]);
      const { lib, rotation, checked, exported } = await checkedRotation(async () => {
        const doc = buildChallengeExport({ challenge, circuitCount: Math.max(plan.circuitCount, 30), exportedAt: new Date().toISOString(), source: remote ? "hosted" : "local" });
        return { exported: doc, access: await fetchBuildAccess(), catalog: catalogFull, templates };
      });
      const [saved, savedChains, ownFolders] = await Promise.all([sims.fetchSimulations(challenge.id), chains.fetchAttackChains(challenge.id), folders.fetchRotationFolders()]);
      const several = rotation.attacks.length > 1, wanted = [rotation.name, ...rotation.attacks.map((a) => a.name)];
      const taken = (rotation.dc ? await dcRotations() : [...saved.filter((s) => s.challengeId === challenge.id), ...(savedChains ?? [])]).find((s) => wanted.includes(s.name));
      if (taken) throw new Error(`"${taken.name}" is already saved. Choose another name; this never changes a saved rotation.`);
      if (several && !savedChains) throw new Error("This database can't keep rotations with several attacks yet. Apply its migrations first.");
      const folder = rotation.folder ? ownFolders?.find((f) => f.name.toLowerCase() === rotation.folder!.toLowerCase()) : null;
      if (rotation.folder && !folder) throw new Error(`No folder "${rotation.folder}". Folders: ${ownFolders?.map((f) => f.name).join(", ") || "none"}`);
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      const ids: string[] = [];
      let chainId: string | null = null;
      try {
        for (const [i, a] of rotation.attacks.entries()) ids.push(await sims.saveSimulation({ challengeId: rotation.dc ? null : challenge.id, leaderSlot: rotation.dc ? null : checked.slot, circuit: rotation.circuit, teamId: null, memberId: null, pairIds: a.team.map((b) => b.pairId),
          tickets: a.tickets, name: a.name, perEnemy: [], totalMax: 0, battlePlannerCommit: null, dataVersion: lib.STEPS_ONLY, reference: lib.referenceOf(checked.recipes[i]!) }));
        if (several) chainId = (await chains.saveAttackChain(challenge.id, { name: rotation.name, slot: checked.slot, circuit: rotation.circuit, attempts: lib.attemptsFor(rotation, ids) }, null)).id;
      } catch (e) {
        // Only what was saved just now: half a rotation is of no use.
        for (const id of ids) await sims.deleteSimulation(id);
        throw e;
      }
      console.log(`\nSaved to ${target}: ${chainId ?? ids[0]}${several ? ` (attacks ${ids.join(", ")})` : ""}, ${rotation.dc ? "for the Damage Challenge" : `under ${leaderName(checked.slot)} in ${exported.challenge.name}`}.`);
      if (folder) await folders.fileRotation(folder.id, lib.folderKey(ids, chainId), true);
      break;
    }
    case "rotations": {
      const { levelOf, rotationGroups, savedRotations } = await import("./lib/saved-rotations");
      const [sims, chains] = await Promise.all([import("../src/lib/simulations-data"), import("../src/lib/attack-chains-data")]);
      const slot = has("leader") ? leaderArg() : null, q = flag("search")?.toLowerCase(), circuit = has("circuit") ? num("circuit") : null;
      const rows = (has("dc") ? savedRotations(await dcRotations(), []) : savedRotations(await sims.fetchSimulations(challenge.id), (await chains.fetchAttackChains(challenge.id)) ?? []))
        .filter((r) => (slot === null || r.slot === slot || r.slot === null) && (circuit === null || r.circuit === circuit) && (!has("clears") || r.clear) && (!q || [r.name, ...r.attacks.flatMap((a) => a.pairIds.map(pairLabel))].some((s) => s.toLowerCase().includes(q))));
      out(rows.map(({ attacks, ...r }) => ({ ...r, level: levelOf({ attacks }), attacks: attacks.map(({ name, tickets, pairIds }) => ({ name, tickets, pairIds })) })), () => rotationGroups(rows).map(({ slot: at, team, rotations }) => {
        const where = has("dc") ? `Damage Challenge, ${rotations[0]!.dc}` : at === null ? "Any leader" : leaderName(at);
        return `${where} · ${team ? team.map(pairLabel).join(", ") : "full clears"}\n${rotations.map((r) => `  ${r.id}  ${r.dc ? "" : `C${r.circuit} · `}${levelOf(r)}/5 · ${r.attacks.map((a) => a.tickets).join("-")} · ${r.name}${r.guestName ? ` · Guest ${r.guestName}` : ""}${team ? "" : r.attacks.map((a) => `\n      ${a.tickets}: ${a.name}`).join("")}`).join("\n")}`;
      }).join("\n\n") || "None.");
      break;
    }
    case "clear-save": {
      const [{ buildChallengeExport }, sims, chains, { fetchBuildAccess }] = await Promise.all([import("../shared/challenge-export.mjs"), import("../src/lib/simulations-data"), import("../src/lib/attack-chains-data"), import("../src/lib/member-builds-data")]);
      const { checked } = await checkedClears(async () => {
        const saved = await chains.fetchAttackChains(challenge.id);
        if (!saved) throw new Error("This database can't keep full clears yet. Apply its migrations first.");
        return { exported: buildChallengeExport({ challenge, circuitCount: Math.max(plan.circuitCount, 30), exportedAt: new Date().toISOString(), source: remote ? "hosted" : "local" }), access: await fetchBuildAccess(), catalog: catalogFull, templates, saved: await sims.fetchSimulations(challenge.id), chains: saved };
      });
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      const ids: string[] = [];
      try {
        for (const { name, slot, circuit, attempts } of checked) ids.push((await chains.saveAttackChain(challenge.id, { name, slot, circuit, attempts }, null)).id);
      } catch (e) {
        for (const id of ids) await chains.deleteAttackChain(id);
        throw e;
      }
      console.log(`\nSaved ${ids.length} to ${target}, in ${challenge.name}:\n${checked.map((c, i) => `  ${ids[i]}  ${c.name}`).join("\n")}`);
      break;
    }
    case "rotation-show": {
      const ref = positional.join(" ");
      if (!ref) throw new Error("Usage: rotation-show <id | name>");
      const [{ findRotation, rotationFile, savedRotations }, { buildChallengeExport }, sims, chains, { fetchBuildAccess }, lib] = await Promise.all([import("./lib/saved-rotations"), import("../shared/challenge-export.mjs"),
        import("../src/lib/simulations-data"), import("../src/lib/attack-chains-data"), import("../src/lib/member-builds-data"), import("./lib/rotation-save")]);
      const found = findRotation(has("dc") ? savedRotations(await dcRotations(), []) : savedRotations(await sims.fetchSimulations(challenge.id), (await chains.fetchAttackChains(challenge.id)) ?? []), ref);
      const { file, left } = rotationFile(found, found.slot ?? (has("leader") ? leaderArg() : challenge.leaders[0]!.slotNumber));
      if (has("file")) {
        const { writeFile } = await import("node:fs/promises");
        await writeFile(path.resolve(need("file")), `${JSON.stringify(file, null, 2)}\n`, "utf8");
        console.error(`Wrote ${need("file")}. Give it another name before saving it.`);
      }
      for (const l of left) console.error(`! ${l}`);
      if (json) { console.log(JSON.stringify(file, null, 2)); break; }
      const { skip, testKit } = await import("./lib/engine-test-kit");
      if (skip) throw new Error(`Playing a rotation ${skip}.`);
      const exported = buildChallengeExport({ challenge, circuitCount: Math.max(plan.circuitCount, 30), exportedAt: new Date().toISOString(), source: remote ? "hosted" : "local" });
      const checked = await lib.checkRotation(await testKit(), lib.parseRotationFile(file), { exported, access: await fetchBuildAccess(), catalog: catalogFull, templates });
      console.log([`${found.name} · ${found.dc ? `Damage Challenge, ${found.dc}` : `${leaderName(checked.slot)} C${found.circuit}`} · ${found.id}`, "", ...checked.lines, ...[...checked.warnings, ...checked.problems].map((w) => `! ${w}`)].join("\n"));
      break;
    }
    case "challenge-export": {
      // Raw setup rows keep every category (including cheer), which the mapped challenge drops.
      const setup = await supabase!
        .from("gym_challenge_setup_pairs")
        .select("setup_category, sync_pairs(id, display_label)")
        .eq("challenge_id", challenge.id);
      if (setup.error) throw new Error(`Setup pairs unavailable (${setup.error.message}).`);
      type SetupRow = { setup_category: string; sync_pairs: { id: string; display_label: string } | { id: string; display_label: string }[] | null };
      const setupPairs = ((setup.data ?? []) as SetupRow[]).flatMap((r) => {
        const p = Array.isArray(r.sync_pairs) ? r.sync_pairs[0] : r.sync_pairs;
        return p ? [{ pairId: p.id, label: p.display_label, category: r.setup_category }] : [];
      });
      const { buildChallengeExport } = await import("../shared/challenge-export.mjs");
      const doc = buildChallengeExport({ challenge, circuitCount: plan.circuitCount, setupPairs, exportedAt: new Date().toISOString(), source: remote ? "hosted" : "local" });
      if (json) {
        console.log(JSON.stringify(doc, null, 2));
        break;
      }
      const { mkdir, writeFile } = await import("node:fs/promises");
      const file = path.resolve(root, flag("out") ?? "exports/gvg-challenge.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
      console.log(`Wrote ${file}: ${doc.challenge.name} · ${doc.leaders.length} leaders · ${doc.battles.length} battles · ${doc.setupPairs.length} setup pairs.`);
      break;
    }
    case "reports": {
      const memberQ = flag("member")?.toLowerCase();
      const slot = flag("leader") ? leaderArg() : null;
      const circuitQ = has("circuit") ? num("circuit") : null;
      const dl = await import("../src/lib/damage-log");
      const planned = new Map(plan.cells.flatMap((c) => c.attempts.map((a) => [a.id, a] as const)));
      const rows = dl.summarizeChallenge(challenge, plan, reports)
        .flatMap((c) => c.entries)
        .filter(({ report: r }) => (!memberQ || r.memberId.toLowerCase().includes(memberQ) || memberName(r.memberId).toLowerCase().includes(memberQ)) && (slot === null || r.leaderSlot === slot) && (circuitQ === null || r.circuit === circuitQ))
        .sort((a, b) => a.report.day - b.report.day || a.report.circuit - b.report.circuit || a.report.leaderSlot - b.report.leaderSlot)
        .map(({ report: r, total, complete, perTicket, hpAfter }) => {
          const plannedTickets = planned.get(r.attemptId)?.tickets ?? null;
          return { id: r.id, day: r.day, leader: leaderName(r.leaderSlot), circuit: r.circuit, member: memberName(r.memberId), purpose: r.purpose, status: r.status, cleared: r.cleared,
            tickets: r.tickets, plannedTickets, damage: complete ? total : null, perTicket, hpAfter, team: r.team.map(pairLabel), notes: r.notes };
        });
      out(rows, () => rows.map((r) => `day ${r.day} · ${r.leader} C${r.circuit} · ${r.member} · ${r.purpose} ${r.tickets}t${r.plannedTickets !== null && r.plannedTickets !== r.tickets ? ` (planned ${r.plannedTickets}t)` : r.plannedTickets === null ? " (unplanned)" : ""} · ${r.status}${r.cleared ? " · CLEARED" : ""}
   damage ${dl.formatDamage(r.damage)}${r.perTicket ? ` (${dl.formatDamage(r.perTicket)}/t)` : ""} · left C ${dl.formatDamage(r.hpAfter.center)} L ${dl.formatDamage(r.hpAfter.left)} R ${dl.formatDamage(r.hpAfter.right)}
   ${r.team.join(" / ") || "no team"}${r.notes ? ` · "${r.notes}"` : ""}`).join("\n") || "No reports match.");
      break;
    }
    case "members": {
      const q = flag("search")?.toLowerCase();
      const rows = members.filter((m) => !q || m.displayName.toLowerCase().includes(q) || m.id.includes(q)).map((m) => ({ id: m.id, name: m.displayName, pairs: m.pairs.length }));
      out(rows, () => rows.map((r) => `${r.id}  ${r.name}  (${r.pairs} pairs)`).join("\n"));
      break;
    }
    case "pairs": {
      const q = positional.join(" ").toLowerCase();
      if (!q) throw new Error("pairs <search>");
      const rows = [...catalog.values()]
        .filter((p) => [p.label, p.trainerName, p.pokemonName, p.type, p.roleLabel, p.exRoleLabel].some((s) => s?.toLowerCase().includes(q)))
        .slice(0, 40)
        .map((p) => ({ id: p.pairId, label: p.label, type: p.type, role: p.roleLabel, ex: p.exRoleLabel, owners: members.filter((m) => m.pairs.some((x) => x.pairId === p.pairId)).length }));
      out(rows, () => rows.map((r) => `${r.id}  ${r.label} · ${r.type} · ${r.role}${r.ex ? ` / EX ${r.ex}` : ""} · ${r.owners} owners`).join("\n") || "No match.");
      break;
    }
    case "owners": {
      const ids = ops.checkPairs(ctx, positional.join(",").split(",").map((s) => s.trim()).filter(Boolean));
      const per = ids.map((id) => ({ id, label: pairLabel(id), owners: members.filter((m) => m.pairs.some((p) => p.pairId === id)).map((m) => {
        const p = m.pairs.find((x) => x.pairId === id)!;
        return `${m.displayName} ${tp.buildLabel(p)}`;
      }) }));
      const all = members.filter((m) => ids.every((id) => m.pairs.some((p) => p.pairId === id))).map((m) => m.displayName);
      out({ pairs: per, ownAll: all }, () => [...per.map((p) => `${p.label} (${p.id}): ${p.owners.join(", ") || "nobody"}`), `Own all: ${all.join(", ") || "nobody"}`].join("\n"));
      break;
    }
    case "teams": {
      const list = has("leader") ? tp.teamsForLeader(templates, challenge, leaderArg()) : templates;
      const type = flag("type");
      const purpose = flag("purpose")?.toLowerCase();
      const member = has("member") ? ops.resolveMember(ctx, need("member")) : null;
      const rows = list
        .filter((t) => !type || tp.coversType(t, type))
        .filter((t) => !purpose || t.purpose === purpose)
        .filter((t) => !member || tp.fieldTeam(t, member).status === "full")
        .map((t) => ({
        id: t.id, name: t.name, types: tp.typesLabel(t), purpose: t.purpose, leaderSlot: t.leaderSlot, thisChallengeOnly: Boolean(t.challengeId),
        pairs: t.slots.map((s) => `${pairLabel(s.pairId)}${s.alternates.length ? ` (alt: ${s.alternates.map(pairLabel).join(", ")})` : ""}`),
        estimates: t.estimates, ...ops.fielders(t, members),
      }));
      out(rows, () =>
        rows.map((r) => [
          `${r.name} · ${r.types} · ${r.purpose}${r.leaderSlot ? ` · ${leaderName(r.leaderSlot)} only` : ""}  [${r.id}]`,
          `   ${r.pairs.join(" / ")}`,
          `   est: ${Object.entries(r.estimates).map(([k, v]) => `${k}t ${(v!.center / 1e6).toFixed(1)}M/${(v!.side / 1e6).toFixed(1)}M`).join(", ") || "none"}`,
          `   fielded by (${r.full.length}): ${r.full.join(", ") || "nobody"}${r.partial.length ? ` · one short: ${r.partial.join(", ")}` : ""}`,
        ].join("\n")).join("\n") || "No teams.",
      );
      break;
    }
    case "coverage": {
      const slot = leaderArg();
      const from = has("from") ? num("from") : 1;
      const { fetchTypePairCatalog } = await import("../src/lib/type-pair-data");
      const typeCatalog = await fetchTypePairCatalog();
      const weakness = challenge.leaders.find((l) => l.slotNumber === slot)!.weaknessType;
      const byRule = new Map<string, number[]>();
      for (let c = from; c <= plan.circuitCount; c++) {
        const k = bp.battleRuleKey(challenge, c, slot);
        byRule.set(k, [...(byRule.get(k) ?? []), c]);
      }
      const attackTeams = tp.teamsForLeader(templates, challenge, slot).filter((t) => t.purpose === "attack");
      const rows = [...byRule.entries()].map(([rule, circuits]) => {
        const fitting = attackTeams
          .filter((t) => tp.teamFitsBattle(t, tp.damageProfile(t, typeCatalog, catalog), rule, weakness))
          .map((t) => ({ name: t.name, estimate: Object.keys(t.estimates).length > 0, fielders: ops.fielders(t, members).full }));
        return { rule: bp.battleRule(challenge, circuits[0], slot), circuits, teams: fitting, gap: !fitting.some((t) => t.fielders.length) };
      });
      const support = tp.teamsForLeader(templates, challenge, slot).filter((t) => t.purpose !== "attack")
        .map((t) => ({ name: t.name, purpose: t.purpose, types: tp.typesLabel(t), fielders: ops.fielders(t, members).full }));
      out({ rules: rows, support }, () =>
        [`${leaderName(slot)} (${weakness}) — attack teams per battle rule`, ...rows.map((r) => [
          `C${r.circuits.join(",")}: ${r.rule}${r.gap ? "   ⚠ NO FIELDED TEAM" : ""}`,
          ...(r.teams.length ? r.teams.map((t) => `   ${t.name}${t.estimate ? "" : " (no estimate)"}: ${t.fielders.join(", ") || "nobody can field"}`) : ["   (no team in the library fits)"]),
        ].join("\n")),
        `Setup/cheer teams${support.length ? "" : ": none for this leader"}`,
        ...support.map((t) => `   ${t.name} (${t.purpose}, ${t.types}): ${t.fielders.join(", ") || "nobody can field"}`)].join("\n"),
      );
      break;
    }
    case "set":
    case "add":
    case "remove":
    case "clear":
    case "protect":
    case "unprotect":
    case "notes":
    case "fill": {
      const base = { leader: need("leader"), circuit: num("circuit") };
      const rulesFlag = flag("rules");
      const op: PlanOp =
        command === "set" ? { op: "set", ...base, attempts: flags.get("attempt") ?? [], notes: flag("notes") }
        : command === "add" ? { op: "add", ...base, attempt: need("attempt"), position: has("position") ? num("position") : undefined, forward: has("forward") }
        : command === "remove" ? { op: "remove", ...base, position: num("position") }
        : command === "clear" ? { op: "clear", ...base }
        : command === "notes" ? { op: "notes", ...base, notes: need("text") }
        : command === "fill" ? { op: "fill", ...base, through: has("through") ? num("through") : undefined, overwrite: has("overwrite"),
            rules: !rulesFlag || rulesFlag === "same" ? "same" : rulesFlag === "all" ? "all" : rulesFlag.split(";").map((s) => s.trim()) }
        : { op: "protect", ...base, value: command === "protect" };
      if (op.op === "set" && !op.attempts.length) throw new Error("set needs at least one --attempt (use clear to empty a battle).");
      const r = ops.applyOp(ctx, plan, reports, op);
      await commitPlan(r.plan, r.notes);
      break;
    }
    case "report-dump": {
      // Raw reports grouped by battle (play order), with the battle's starting HP: the input for report-patch.
      const dl = await import("../src/lib/damage-log");
      const cells = dl.summarizeChallenge(challenge, plan, reports).map((c) => ({
        leaderSlot: c.leaderSlot, leader: leaderName(c.leaderSlot), circuit: c.circuit, startHp: c.startHp, cleared: c.cleared, remaining: c.remaining,
        reports: c.entries.map((e) => ({ ...e.report, member: memberName(e.report.memberId), teamLabels: e.report.team.map(pairLabel), damage: e.complete ? e.total : null })),
      }));
      const voided = reports.filter((r) => r.status === "void").length;
      const used = [...new Set(reports.flatMap((r) => r.team))];
      const pairs = Object.fromEntries(used.map((id) => { const p = catalog.get(id); return [id, p ? { label: p.label, trainer: p.trainerName, pokemon: p.pokemonName, type: p.type, imagePaths: p.imagePaths ?? [] } : null]; }));
      const memberNames = Object.fromEntries(members.map((m) => [m.id, m.displayName]));
      console.log(JSON.stringify({ challenge: challenge.name, voidedReports: voided, memberNames, pairs, cells }, null, 2));
      break;
    }
    case "report-patch": {
      // File: [{ "id": reportId, ...fields to change } | { "new": true, leaderSlot, circuit, memberId, purpose, tickets, day, team, hp, cleared, status?, notes? }]
      const file = positional[0];
      if (!file) throw new Error("report-patch <patch.json>");
      const raw = JSON.parse(await readFile(path.resolve(process.cwd(), file), "utf8")) as Record<string, unknown>[];
      if (!Array.isArray(raw)) throw new Error("Patch file must be a JSON array.");
      // Several entries for one report merge into one write (each write bumps its revision).
      const list: Record<string, unknown>[] = [];
      const seen = new Map<string, Record<string, unknown>>();
      for (const p of raw) {
        if (p.new || !seen.has(String(p.id))) { const copy = { ...p }; list.push(copy); if (!p.new) seen.set(String(p.id), copy); }
        else Object.assign(seen.get(String(p.id))!, p);
      }
      const byId = new Map(reports.map((r) => [r.id, r]));
      const editable = ["memberId", "purpose", "tickets", "day", "team", "status", "cleared", "hp", "notes"] as const;
      const show = (r: Partial<import("../src/lib/battle-plan").BattleReport>) =>
        `${memberName(r.memberId ?? "")} ${r.purpose} ${r.tickets}t d${r.day} ${r.status}${r.cleared ? " CLEARED" : ""} hp C ${r.hp?.center ?? "?"} L ${r.hp?.left ?? "?"} R ${r.hp?.right ?? "?"} · ${(r.team ?? []).map(pairLabel).join(" / ") || "no team"}${r.notes ? ` · "${r.notes}"` : ""}`;
      const writes: import("../src/lib/battle-plan").BattleReport[] = [];
      for (const [i, p] of list.entries()) {
        let next: import("../src/lib/battle-plan").BattleReport;
        if (p.new) {
          const slot = Number(p.leaderSlot), circuit = Number(p.circuit);
          next = { id: crypto.randomUUID(), revision: 0, attemptId: crypto.randomUUID(), leaderSlot: slot, circuit, memberId: String(p.memberId), purpose: (p.purpose as "attack" | "setup") ?? "attack",
            tickets: Number(p.tickets), day: Number(p.day), team: (p.team as string[]) ?? [], status: (p.status as "completed") ?? "completed", cleared: Boolean(p.cleared),
            hp: (p.hp as BattleReportHp) ?? { center: null, left: null, right: null }, notes: String(p.notes ?? "") };
          console.log(`#${i + 1} NEW  ${leaderName(slot)} C${circuit}\n   AFTER  ${show(next)}`);
        } else {
          const cur = byId.get(String(p.id));
          if (!cur) throw new Error(`#${i + 1}: no report ${p.id}`);
          next = { ...cur, team: [...cur.team], hp: { ...cur.hp } };
          for (const k of editable) if (k in p) (next as unknown as Record<string, unknown>)[k] = p[k];
          if (next.cleared) next.hp = { center: 0, left: 0, right: 0 };
          const same = (x: import("../src/lib/battle-plan").BattleReport) =>
            JSON.stringify(editable.map((k) => (k === "hp" ? [x.hp.center, x.hp.left, x.hp.right] : x[k])));
          if (!p.touch && same(next) === same(cur)) continue; // touch: re-save unchanged (moves an unplanned run later in play order)
          console.log(`#${i + 1} ${leaderName(cur.leaderSlot)} C${cur.circuit}\n   BEFORE ${show(cur)}\n   AFTER  ${show(next)}`);
        }
        for (const id of next.team) if (!catalog.has(id)) throw new Error(`#${i + 1}: unknown pair ${id}`);
        if (!members.some((m) => m.id === next.memberId)) throw new Error(`#${i + 1}: unknown member ${next.memberId}`);
        writes.push(next);
      }
      if (!writes.length) { console.log("No changes."); break; }
      if (!has("apply")) { console.log(`\n${writes.length} report write(s). PREVIEW ONLY (${target}). Re-run with --apply to save.`); break; }
      for (const r of writes) await planData.recordBattleReport(challenge.id, r);
      console.log(`\nSaved ${writes.length} report(s) to ${target}. Reload the Battle Plan / Damage Log.`);
      break;
    }
    case "batch": {
      const file = positional[0];
      if (!file) throw new Error("batch <ops.json>");
      const list = JSON.parse(await readFile(path.resolve(process.cwd(), file), "utf8")) as PlanOp[];
      if (!Array.isArray(list)) throw new Error("Batch file must be a JSON array of ops.");
      let next = plan;
      const notes: string[] = [];
      list.forEach((op, i) => {
        try {
          const r = ops.applyOp(ctx, next, reports, op);
          next = r.plan;
          notes.push(...r.notes);
        } catch (e) {
          throw new Error(`op #${i + 1} (${op.op}): ${(e as Error).message}`);
        }
      });
      await commitPlan(next, notes);
      break;
    }
    case "team-save": {
      const alternates: Record<number, string[]> = {};
      for (const a of flags.get("alt") ?? []) {
        const m = a.match(/^([123])=(.+)$/);
        if (!m) throw new Error(`--alt must look like 2=id,id (got "${a}")`);
        alternates[Number(m[1])] = m[2].split(",").map((s) => s.trim());
      }
      const team = ops.buildTeam(ctx, {
        id: flag("id"), name: need("name"), type: flag("type"),
        pairs: need("pairs").split(",").map((s) => s.trim()).filter(Boolean), alternates,
        purpose: flag("purpose") as "attack" | "setup" | "cheer" | undefined,
        leaderSlot: has("leader") ? leaderArg() : null, thisChallenge: has("this-challenge"),
        estimates: flags.get("est"), notes: flag("notes"),
      });
      const existing = templates.find((t) => t.id === team.id);
      const f = ops.fielders(team, members);
      console.log(`${existing ? "UPDATE" : "NEW"} team "${team.name}" · ${tp.typesLabel(team)} · ${team.purpose}${team.leaderSlot ? ` · ${leaderName(team.leaderSlot)} only` : team.challengeId ? " · this challenge" : ""}`);
      console.log(`   ${team.slots.map((s) => `${pairLabel(s.pairId)}${s.alternates.length ? ` (alt: ${s.alternates.map(pairLabel).join(", ")})` : ""}`).join(" / ")}`);
      console.log(`   est: ${Object.entries(team.estimates).map(([k, v]) => `${k}t ${(v!.center / 1e6).toFixed(1)}M/${(v!.side / 1e6).toFixed(1)}M`).join(", ") || "none"}`);
      console.log(`   fielded by (${f.full.length}): ${f.full.join(", ") || "nobody"}${f.partial.length ? ` · one short: ${f.partial.join(", ")}` : ""}`);
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      await teamData.saveTeamTemplate(team);
      console.log(`\nSaved team ${team.id} to ${target}.`);
      break;
    }
    case "estimates-clear": {
      const tickets = has("tickets") ? need("tickets").split(",").map((s) => Number(s.trim())) : undefined;
      const teams = need("team").split(",").map((s) => s.trim()).filter(Boolean).map((ref) => ops.resolveTeam(ctx, ref));
      const changed = teams.map((t) => ops.clearEstimates(t, tickets)).filter((t, i) => JSON.stringify(t.estimates) !== JSON.stringify(teams[i]!.estimates));
      const est = (t: { estimates: typeof teams[number]["estimates"] }) => Object.entries(t.estimates).map(([k, v]) => `${k}t ${(v!.center / 1e6).toFixed(1)}M/${(v!.side / 1e6).toFixed(1)}M`).join(", ") || "none";
      for (const t of changed) console.log(`UPDATE team "${t.name}" (${t.id})\n   est: ${est(teams.find((o) => o.id === t.id)!)}  →  ${est(t)}`);
      if (!changed.length) { console.log("Nothing to clear."); break; }
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      for (const t of changed) await teamData.saveTeamTemplate(t);
      console.log(`\nCleared estimates on ${changed.length} team(s) in ${target}.`);
      break;
    }
    case "availability": {
      const current = await readAvailability();
      const now = Date.now();
      const only = has("member") ? ops.resolveMember(ctx, need("member")).id : null;
      const rows = av.gymAvailability({ members: members.map((m) => ({ id: m.id, name: m.displayName })), profiles: current.profiles, entries: current.entries }, now);
      out(rows.filter((r) => !only || r.memberId === only), () =>
        rows
          .filter((r) => !only || r.memberId === only)
          .map((r) => {
            const mine = av.activeEntries(current.entries.filter((e) => e.memberId === r.memberId), r.timeZone, now);
            const head = `${r.name} (${r.memberId}) · ${r.timeZone ?? "no timezone"}${r.localNow ? ` · ${av.formatClock(r.localNow.minutes)} there` : ""} · ${r.status}${r.night ? " (default night)" : ""}${r.until ? ` until ${av.formatLocal(r.until, r.timeZone!, now)}` : ""}`;
            return [head, ...(r.note ? [`  note: ${r.note}`] : []), ...mine.map((e) => `  ${e.source === "import" ? "·" : "*"} ${av.describeEntry(e, r.timeZone, now)}`)].join("\n");
          })
          .join("\n") + "\n\n(· imported, * added in Discord)",
      );
      break;
    }
    case "availability-import": {
      const file = positional[0];
      if (!file) throw new Error("Usage: availability-import <file.json> [--apply]");
      const parsed = JSON.parse(await readFile(path.resolve(file), "utf8"));
      const current = await readAvailability();
      const result = ops.planAvailabilityImport(ctx, parsed, current, (e, tz) => av.describeEntry(e, tz), av.isValidTimeZone);
      for (const p of result.problems) console.log(`! ${p}`);
      if (!result.lines.length) {
        console.log("No changes.");
        break;
      }
      console.log(result.lines.join("\n"));
      console.log(`\n${result.profiles.length} profile(s), -${result.removeIds.length} / +${result.inserts.length} entries.`);
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      const gym = await supabase.rpc("current_gym_id");
      if (gym.error || !gym.data) throw new Error(`Couldn't resolve the gym (${gym.error?.message ?? "none"}).`);
      if (result.profiles.length) {
        const r = await supabase.from("gym_member_availability").upsert(
          result.profiles.map((p) => ({ gym_id: gym.data, ...p, updated_by: "agent-import", updated_at: new Date().toISOString() })),
        );
        if (r.error) throw new Error(`Saving timezones failed: ${r.error.message}`);
      }
      if (result.removeIds.length) {
        const r = await supabase.from("gym_member_schedule_entries").delete().in("id", result.removeIds);
        if (r.error) throw new Error(`Removing old imported entries failed: ${r.error.message}`);
      }
      if (result.inserts.length) {
        const r = await supabase.from("gym_member_schedule_entries").insert(
          result.inserts.map(({ member_slug, entry: e }) => ({
            gym_id: gym.data, member_slug, kind: e.kind, days: e.days, start_date: e.startDate, end_date: e.endDate,
            start_time: e.startTime, end_time: e.endTime, start_at: e.startAt, end_at: e.endAt, note: e.note,
            source: "import", created_by: "agent-import",
          })),
        );
        if (r.error) throw new Error(`Saving entries failed (re-run to retry; it is idempotent): ${r.error.message}`);
      }
      console.log(`\nSaved to ${target}.`);
      break;
    }
    case "records-import": {
      const file = positional[0];
      if (!file) throw new Error("Usage: records-import <file.json> [--apply]");
      const lib = await import("../src/lib/clear-records");
      const store = await import("../src/lib/clear-records-data");
      const [challenges, saved] = await Promise.all([data.fetchChallengeList(), store.fetchClearRecords()]);
      if (!saved) throw new Error("No records table in this database. Apply migration 20261225045448_gym_clear_records.sql first.");
      const { records, problems } = lib.parseRecordFile(JSON.parse(await readFile(path.resolve(file), "utf8")), challenges, (id) => catalog.has(id));
      const existing = new Map(saved.map((r) => [lib.recordKey(r), r]));
      const content = (r: import("../src/lib/clear-records").RecordInput) => JSON.stringify([r.cleared, r.gear.move, r.gear.sync, r.gear.seen, r.video, r.note,
        r.runs.map((x) => [x.tickets, x.purpose, x.team, x.damage && [x.damage.center, x.damage.left, x.damage.right], x.score, x.rotation, x.note])]);
      const changed = records.filter((r) => { const old = existing.get(lib.recordKey(r)); return !old || content(old) !== content(r); });
      for (const p of problems) console.log(`! ${p}`);
      for (const r of changed) {
        const c = challenges.find((x) => x.id === r.challengeId)!;
        console.log(`${existing.has(lib.recordKey(r)) ? "UPDATE" : "NEW"} ${c.name} · ${c.leaders.find((l) => l.slotNumber === r.leaderSlot)?.leaderName} C${r.circuit} · ${r.gym} · ${r.cleared ? "cleared" : r.cleared === null ? "partly seen" : "not cleared"}, ${lib.recordTickets(r) ?? "?"} tickets · ${lib.gearText(r.gear)}`);
        for (const x of r.runs) console.log(`   ${x.tickets ?? "?"}t ${x.purpose}: ${x.team.map(pairLabel).join(" / ") || "team unknown"}`);
      }
      console.log(`\n${changed.length} to save, ${records.length - changed.length} unchanged, ${problems.length} left out.`);
      if (!changed.length) break;
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      await store.importClearRecords(changed);
      console.log(`\nSaved to ${target}.`);
      break;
    }
    case "challenge-draft": {
      const file = positional[0];
      if (!file) throw new Error("Usage: challenge-draft <file.json> [--apply]");
      const { parseChallengeDraft, draftSaveArgs, draftPlan } = await import("./lib/challenge-draft");
      const draft = parseChallengeDraft(JSON.parse(await readFile(path.resolve(file), "utf8")));
      const { execFileSync } = await import("node:child_process");
      const { parseGvgDatamine } = await import("./lib/gvg-datamine.mjs");
      const text = execFileSync("git", ["-C", path.join(root, "vendor/pokemas-datamine"), "show", `HEAD:${draft.statsFrom}`], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
      const { rounds } = parseGvgDatamine(text, { path: draft.statsFrom });
      const existing = await supabase.from("gym_challenges").select("id").eq("name", draft.name);
      if (existing.error) throw existing.error;
      if (existing.data.length) throw new Error(`${draft.name} already exists in ${target}; edit it in the app instead.`);
      console.log(`${draft.name}: starts ${draft.startAt}\n${draft.weaknessTypes.map((t, i) => `  ${i + 1}. ${t}-Weak`).join("\n")}\n${draft.notes.map((n) => `  - ${n}`).join("\n")}\nAssumed center/side HP from ${draft.statsFrom}: ${[1, 7, 15].map((c) => `C${c} ${rounds[c - 1].middle_hp}/${rounds[c - 1].side_hp}`).join(", ")}\nSupereffective only from circuit ${draft.superEffectiveFrom}${draft.superEffectiveBonusFrom ? `; +50% supereffective power from circuit ${draft.superEffectiveBonusFrom}` : ""}`);
      if (!has("apply")) {
        console.log(`\nPREVIEW ONLY (${target}). Re-run with --apply to save.`);
        break;
      }
      const saved = await supabase.rpc("save_gym_challenge", draftSaveArgs(draft, rounds));
      if (saved.error) throw new Error(saved.error.message);
      const fresh = await planData.fetchBattleWorkspace({ id: saved.data, datamine: null });
      await planData.saveBattlePlan(saved.data, draftPlan(fresh.plan, draft));
      console.log(`\nSaved to ${target} (${saved.data}). The current challenge is unchanged; pick this one in the app when ready.`);
      break;
    }
    default:
      throw new Error(`Unknown command "${command}". See: help`);
  }
} finally {
  await supabase.auth.signOut();
}
