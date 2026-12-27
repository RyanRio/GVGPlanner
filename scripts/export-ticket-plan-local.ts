import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import XLSX from "xlsx-js-style";
import { datamineBattleStart } from "../src/lib/battle-plan";
import { mapBattleWorkspace } from "../src/lib/battle-plan-mapping";
import { buildBattlePlanWorkbook } from "../src/lib/battle-plan-workbook";
import type { CatalogPair, GymChallenge } from "../src/types";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env: Record<string, string> = {};
for (const line of (
  await readFile(path.join(root, ".env.local"), "utf8")
).split(/\r?\n/)) {
  const match = line.match(/^([^#=]+)=(.*)$/);
  if (match) env[match[1].trim()] = match[2].trim().replace(/^"(.*)"$/, "$1");
}
const client = createClient(
  env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321",
  env.VITE_SUPABASE_ANON_KEY ?? "",
);
try {
  const login = await client.auth.signInWithPassword({
    email: env.LOCAL_MEMBER_EMAIL ?? "member@gvgplanner.local",
    password: env.LOCAL_MEMBER_PASSWORD ?? "GauntletMember123!",
  });
  if (login.error) throw login.error;
  const result = await client
    .from("gym_challenges")
    .select(
      "id,name,datamine,gym_challenge_modifiers(modifier_1,modifier_2,modifier_3),gym_challenge_leaders(slot_number,leader_name,weakness_type)",
    )
    .eq("is_current", true)
    .limit(1)
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("No current challenge.");
  const c = result.data;
  const [workspace, players, pairs] = await Promise.all([
    client.rpc("read_battle_workspace", { p_challenge_id: c.id }),
    client
      .from("gym_roster_members")
      .select("member_slug,display_name")
      .order("display_name"),
    client.from("sync_pairs").select("id,display_label").order("id"),
  ]);
  for (const response of [workspace, players, pairs])
    if (response.error) throw response.error;
  const modifier = Array.isArray(c.gym_challenge_modifiers)
    ? c.gym_challenge_modifiers[0]
    : c.gym_challenge_modifiers;
  const challenge: GymChallenge = {
    id: c.id,
    name: c.name,
    datamine: c.datamine,
    notes: "",
    isCurrent: true,
    guestsSeePlan: false,
    createdAt: "",
    updatedAt: "",
    leaders: c.gym_challenge_leaders.map((l) => ({
      slotNumber: l.slot_number,
      leaderName: l.leader_name,
      weaknessType: l.weakness_type,
      bossType: "",
      battle1Effect: "",
      battle2Effect: "",
      battle3Effect: "",
      importantPairs: [],
      rebuffPairs: [],
    })),
    modifiers: {
      modifier1: modifier?.modifier_1 ?? "",
      modifier2: modifier?.modifier_2 ?? "",
      modifier3: modifier?.modifier_3 ?? "",
    },
    roundStats: [],
    setupPairs: {
      physicalBreakPairs: [],
      specialBreakPairs: [],
      debuffChipPairs: [],
      offTypePairs: [],
    },
    setupDutyMemberIds: [],
    manualAssignments: {},
  };
  const { plan, reports } = mapBattleWorkspace(workspace.data, datamineBattleStart(challenge));
  const catalog = {
    byId: new Map(
      (pairs.data ?? []).map((p) => [
        p.id,
        { pairId: p.id, label: p.display_label } as CatalogPair,
      ]),
    ),
    totalPairs: pairs.data?.length ?? 0,
  };
  const book = buildBattlePlanWorkbook(
    challenge,
    plan,
    reports,
    (players.data ?? []).map((m) => ({
      id: m.member_slug,
      displayName: m.display_name,
    })),
    catalog,
  );
  const outputIndex = process.argv.indexOf("--out");
  const output =
    outputIndex >= 0
      ? path.resolve(root, process.argv[outputIndex + 1])
      : path.join(
          root,
          "exports",
          `${c.name.replace(/[^a-z0-9_-]+/gi, "_")}_ticket_plan.xlsx`,
        );
  await mkdir(path.dirname(output), { recursive: true });
  XLSX.writeFile(book, output);
  console.log(
    `Exported saved battle plan version ${plan.version} to ${output}`,
  );
} finally {
  await client.auth.signOut();
}
