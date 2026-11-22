import { isDeepStrictEqual } from "node:util";
// User-provided No. 5 allocation outline. Preview first; no invented battles/stats/attempts.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import type {
  ChallengeStrategy,
  PlayerAllocation,
} from "../src/lib/battle-plan";

const root = fileURLToPath(new URL("../", import.meta.url));
const types = [
  "Fighting",
  "Electric",
  "Ground",
  "Fire",
  "Psychic",
  "Ghost",
  "Rock",
  "Bug",
];
const allocations: PlayerAllocation[] = [];
function add(
  type: string,
  memberId: string,
  role: PlayerAllocation["role"],
  ticketBudget: number | null,
  notes = "",
  conditional = false,
) {
  allocations.push({
    id: crypto.randomUUID(),
    leaderSlot: types.indexOf(type) + 1,
    memberId,
    role,
    ticketBudget,
    conditional,
    pairIds: [],
    notes,
  });
}
add("Fighting", "mekanixx", "attack", 30);
add("Fighting", "pab", "finisher", null, "Dendra: finish the middle opponent.");
add("Electric", "samuelhm", "attack", 30, "Hau; all tickets.");
add("Electric", "pinappio", "attack", 30, "Red + Hilbert; all tickets.");
add(
  "Ground",
  "sunyshore",
  "attack",
  null,
  "10/5 Sabi. Ticket target not specified.",
);
add("Ground", "melissa", "setup", null);
add("Ground", "michael", "helper", null, "Can help with Brendan / N.", true);
add("Fire", "javoxxib", "attack", 30);
add("Fire", "chereyumi", "setup", null);
add("Fire", "anthamin", "finisher", null, "Leon damage-over-time finisher.");
add("Psychic", "vortex", "attack", 30);
add(
  "Psychic",
  "penguin",
  "setup",
  null,
  "Shauntal / Sabrina setup; can also help attack.",
);
add(
  "Psychic",
  "justwally",
  "helper",
  null,
  "If available in later days.",
  true,
);
add("Ghost", "lambda", "attack", 30, "Volo / Selene.");
add("Ghost", "sid", "attack", 15, "Volo physical.");
add(
  "Ghost",
  "michael",
  "attack",
  15,
  "Volo physical. Source spells Michael as Micheal here; matched the existing Michael roster.",
);
add("Rock", "neodoombot", "attack", 30);
add(
  "Rock",
  "ryan",
  "helper",
  null,
  "Ryan OR Rudy helping; shared availability with Bug. Confirm before scheduling.",
  true,
);
add(
  "Rock",
  "rudy",
  "helper",
  null,
  "Ryan OR Rudy helping; shared availability with Bug. Confirm before scheduling.",
  true,
);
add("Rock", "melissa", "finisher", null, "Gordie damage-over-time finish.");
add(
  "Bug",
  "angelnickl",
  "attack",
  30,
  "Alder / Leaf available as possible single-target finishers.",
);
add(
  "Bug",
  "ryan",
  "helper",
  null,
  "Ryan OR Rudy helping; shared availability with Rock. Confirm before scheduling.",
  true,
);
add(
  "Bug",
  "rudy",
  "helper",
  null,
  "Ryan OR Rudy helping; shared availability with Rock. Confirm before scheduling.",
  true,
);
const strategy: ChallengeStrategy = {
  allocations,
  dayOneMemberIds: [
    "melissa",
    "justwally",
    "penguin",
    "sid",
    "chereyumi",
    "anthamin",
  ],
  notes:
    "Main circuits allocation outline supplied by the gym. Ticket targets are event-wide budgets, not tickets per attempt. Day-one names are an early-circuit pool, not six invented attacks. Key-pair variants remain in instructions until the intended canonical pairs are selected. Ryan/Rudy and Wally availability is conditional.",
};
const notes =
  "[Preparation draft] Pasio Gym Battle No. 5. Weaknesses and player allocations supplied by the gym. Leader identities, battle rules, HP, scores and exact rotations await No. 5 datamine; no No. 4 metadata copied.\n\n" +
  strategy.notes;
const preview = { name: "Pasio Gym Battle No. 5", types, notes, strategy };
await mkdir(path.join(root, "exports"), { recursive: true });
await writeFile(
  path.join(root, "exports", "no5-allocation-preview.json"),
  JSON.stringify(preview, null, 2) + "\n",
);
console.log(
  `No. 5 preparation: ${types.length} type-labelled battles, ${allocations.length} player allocations, ${strategy.dayOneMemberIds.length} day-one members; no scheduled attempts.`,
);
if (process.argv.includes("--apply")) {
  const env: Record<string, string> = {};
  for (const line of (
    await readFile(path.join(root, ".env.local"), "utf8")
  ).split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim().replace(/^"(.*)"$/, "$1");
  }
  const client = createClient(
    env.VITE_SUPABASE_URL,
    env.VITE_SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  try {
    const login = await client.auth.signInWithPassword({
      email: env.LOCAL_ADMIN_EMAIL ?? "admin@gvgplanner.local",
      password: env.LOCAL_ADMIN_PASSWORD ?? "GauntletAdmin123!",
    });
    if (login.error) throw login.error;
    const players = await client
      .from("gym_roster_members")
      .select("member_slug");
    if (players.error) throw players.error;
    const ids = new Set(players.data.map((m) => m.member_slug));
    for (const id of new Set([
      ...allocations.map((a) => a.memberId),
      ...strategy.dayOneMemberIds,
    ]))
      if (!ids.has(id)) throw new Error(`Roster member missing: ${id}`);
    const existing = await client
      .from("gym_challenges")
      .select("id,notes,gym_challenge_leaders(slot_number,weakness_type)")
      .eq("name", preview.name)
      .limit(2);
    if (existing.error) throw existing.error;
    if (existing.data.length > 1)
      throw new Error(
        "Multiple No. 5 challenges; select one explicitly before importing.",
      );
    let id = existing.data[0]?.id;
    if (!id) {
      const save = await client.rpc("save_gym_challenge", {
        p_challenge_id: null,
        p_name: preview.name,
        p_notes: notes,
        p_leaders: types.map((type, index) => ({
          slot_number: index + 1,
          leader_name: `${type} battle (details pending)`,
          boss_type: "",
          weakness_type: type,
          battle_1_effect: "",
          battle_2_effect: "",
          battle_3_effect: "",
          important_pair_ids: [],
          important_pairs: [],
          rebuff_pair_ids: [],
          catalog_selection: null,
        })),
        p_modifier_1: "Rules pending No. 5 datamine",
        p_modifier_2: "Rules pending No. 5 datamine",
        p_modifier_3: "Rules pending No. 5 datamine",
        p_setup_pairs: {},
        p_round_stats: null,
      });
      if (save.error) throw save.error;
      id = save.data;
    }
    const workspace = await client.rpc("read_battle_workspace", {
      p_challenge_id: id,
    });
    if (workspace.error) throw workspace.error;
    const leaders =
      existing.data[0]?.gym_challenge_leaders ??
      types.map((type, index) => ({
        slot_number: index + 1,
        weakness_type: type,
      }));
    const targetByType = new Map(
      leaders.map((l) => [l.weakness_type, l.slot_number]),
    );
    if (types.some((type) => !targetByType.has(type)))
      throw new Error(
        "Existing No. 5 weakness types do not match the outline.",
      );
    const old = workspace.data.plan;
    const existingStrategy = old?.strategy ?? {
      allocations: [],
      dayOneMemberIds: [],
      notes: "",
    };
    const merged = [...existingStrategy.allocations];
    for (const row of allocations) {
      const target = {
        ...row,
        leaderSlot: targetByType.get(types[row.leaderSlot - 1])!,
      };
      if (
        !merged.some(
          (a: PlayerAllocation) =>
            a.leaderSlot === target.leaderSlot &&
            a.memberId === target.memberId &&
            a.role === target.role,
        )
      )
        merged.push(target);
    }
    const plan = {
      version: old?.version ?? 0,
      startAt: old?.start_at ?? null,
      circuitCount: old?.circuit_count ?? 15,
      presets: old?.presets ?? [],
      cells: workspace.data.cells.map((c: any) => ({
        leaderSlot: c.leader_slot,
        circuit: c.circuit,
        overridden: c.overridden,
        notes: c.notes,
        attempts: c.attempts,
      })),
      strategy: {
        allocations: merged,
        dayOneMemberIds: [
          ...new Set([
            ...existingStrategy.dayOneMemberIds,
            ...strategy.dayOneMemberIds,
          ]),
        ],
        notes: existingStrategy.notes || strategy.notes,
      },
    };
    if (old && isDeepStrictEqual(old.strategy, plan.strategy))
      console.log(
        `No. 5 draft ${id} already contains this outline; no changes made.`,
      );
    else {
      const saved = await client.rpc("save_battle_plan", {
        p_challenge_id: id,
        p_expected_version: plan.version,
        p_plan: plan,
      });
      if (saved.error) throw saved.error;
      console.log(
        `Saved No. 5 draft ${id}, plan version ${saved.data}. Current challenge preserved.`,
      );
    }
  } finally {
    await client.auth.signOut();
  }
} else
  console.log(
    "Preview only. Use --apply to save the preparation draft and allocation outline.",
  );
