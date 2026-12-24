// Rotations the gym knows by heart, listed in the Rotations tab. The gym's own version replaces one when somebody edits it. Moves are game ids; a pair's sync
// move is "sync", because it can change with the pair's form.
import type { BattleSession, SessionAction } from "@battleplanner/engine";
import { newBuild } from "./battle-builds";
import type { DamageCheckSlot } from "./battle-engine";
import type { EnemySetupState } from "./battle-engine-bridge";
import type { RotationStep } from "./rotation-replay";

type Engine = Pick<typeof import("@battleplanner/engine"), "previewAction" | "defaultSelection" | "commitAction" | "hasMove">;

interface KnownStep {
  pair: string; move: number | "sync"; ally?: string;
  /** The order counts on this use getting its MP back, which is down to chance. */
  refresh?: true;
  /** Played instead when the move has no MP left, because the build can't get it back. */
  otherwise?: KnownStep;
}
interface KnownBuild { luckySkillId: number; /** Left out: the player's own grid. */ gridCellIds?: readonly number[] }
export interface KnownRotation {
  name: string;
  /** Runs played after each other: the first one, then the other again and again. */
  chain: { name: string; run: "first" | "next" };
  /** The leaders it is for, by weakness type; "any" = made for neutral damage, so it is listed under every leader. */
  leaderType: string | "any";
  /** The type most of its damage has: its gear, and whether a leader takes it as supereffective. */
  attackType: string;
  pairIds: readonly string[];
  tickets: 1 | 2 | 3;
  steps: readonly KnownStep[];
  /** Grids and lucky skills the order depends on (sync countdown), by pair. */
  builds: Readonly<Record<string, KnownBuild>>;
  /** What the runs before it leave on the enemies: type rebuff by engine type id. */
  carriedRebuffs?: Readonly<Record<number, number>>;
  /** Worked out by the engine only. */
  untried?: boolean;
  note: string;
}

const RED = "084|0025|2", HILBERT = "067|0642", BLUE = "065|0145", JULIANA = "224|1024", BALL_GUY = "165|0101", KIERAN = "234|1019|2";
const ORIGINAL_THUNDER = 6179, GLORIOUS_THUNDER = 6180;
const ELECTRIC = 4, GRASS = 5;
const HEAD_START_1 = 15010101, ADRENALINE_1 = 15010301;
const cells = (pair: number, ids: number[]) => ids.map((id) => pair * 1000 + id);

// Ryan's grids and lucky skills (2026-12-24). Hilbert's grid wasn't given.
// His "wildbolt" is the regular Wildbolt Storm: Midsummer Wildbolt Storm only works with Hilbert's Sp. Atk raised, and nothing has raised it by then.
const RED_BUILD: KnownBuild = { luckySkillId: HEAD_START_1, gridCellIds: cells(1036500, [84, 85, 18, 38, 40, 45, 46, 48, 50, 52, 53, 55, 61, 66, 69, 70, 77, 78, 80, 81, 82, 83]) };
// Not Ryan's grid: his with "Circle: Team S-Moves ↑ 2" (63, reached over 56) and Sp. Atk +10 (58) instead of Brainpower, Trip Up and Flameproof (61, 55, 52).
// Kieran's sync gets another +20% power (about 4% damage here), and Red keeps the Head Starts the second action needs.
const GRASS_RED_BUILD: KnownBuild = { luckySkillId: HEAD_START_1, gridCellIds: cells(1036500, [84, 85, 18, 38, 40, 45, 46, 48, 50, 53, 56, 58, 63, 66, 69, 70, 77, 78, 80, 81, 82, 83]) };
const BLUE_BUILD: KnownBuild = { luckySkillId: HEAD_START_1, gridCellIds: cells(1002190, [148, 149, 106, 108, 131, 133, 135, 143, 144, 145, 146, 147]) };
const JULIANA_BUILD: KnownBuild = { luckySkillId: ADRENALINE_1, gridCellIds: cells(1028740, [6, 7, 25, 28, 29, 33, 35, 37, 38, 45, 47, 49]) };
const HILBERT_BUILD: KnownBuild = { luckySkillId: HEAD_START_1 };

// Best of the finder's orders for a leader that isn't weak to Grass (13 actions, circuits 4 to 6). Stopping after 10 is the best order for 10 as well.
const GRASS_STEPS: readonly KnownStep[] = [
  { pair: RED, move: ORIGINAL_THUNDER }, { pair: RED, move: "sync" }, { pair: BALL_GUY, move: 6168 }, { pair: KIERAN, move: 13579 }, { pair: BALL_GUY, move: 12821, ally: BALL_GUY },
  { pair: KIERAN, move: "sync" }, { pair: KIERAN, move: 6256 }, { pair: KIERAN, move: 6256 }, { pair: RED, move: GLORIOUS_THUNDER }, { pair: BALL_GUY, move: 6168 },
  { pair: KIERAN, move: 6255 }, { pair: KIERAN, move: 6255 }, { pair: KIERAN, move: "sync" },
];

export const KNOWN_ROTATIONS: readonly KnownRotation[] = [
  {
    name: "Electric conga, opener", chain: { name: "Electric conga", run: "first" }, leaderType: "any", attackType: "Electric", pairIds: [RED, HILBERT, BLUE], tickets: 1, builds: { [RED]: RED_BUILD, [HILBERT]: HILBERT_BUILD, [BLUE]: BLUE_BUILD },
    note: "Ryan's order. Counts on Glory of Leadership! getting its MP back. If it doesn't, go straight to Glorious Thunder.",
    steps: [
      { pair: BLUE, move: 435 }, { pair: RED, move: 13659 }, { pair: BLUE, move: "sync" }, { pair: HILBERT, move: 847 }, { pair: RED, move: ORIGINAL_THUNDER },
      { pair: BLUE, move: 10216, refresh: true }, { pair: RED, move: "sync" }, { pair: HILBERT, move: 10209, ally: RED }, { pair: BLUE, move: 10216 }, { pair: RED, move: GLORIOUS_THUNDER },
    ],
  },
  {
    name: "Electric conga, next runs", chain: { name: "Electric conga", run: "next" }, leaderType: "any", attackType: "Electric", pairIds: [JULIANA, HILBERT, RED], tickets: 1, builds: { [RED]: RED_BUILD, [HILBERT]: HILBERT_BUILD, [JULIANA]: JULIANA_BUILD },
    carriedRebuffs: { [ELECTRIC]: 2 },
    note: "Ryan's order. Starts with the −2 Electric rebuff Blue leaves on the enemies in the opener. Counts on A Path to Victory! getting its MP back when Hilbert's grid can do that. If it doesn't, use Stellar Shine! instead of the second one.",
    steps: [
      { pair: JULIANA, move: "sync" }, { pair: HILBERT, move: 847 }, { pair: RED, move: ORIGINAL_THUNDER }, { pair: RED, move: "sync" },
      { pair: HILBERT, move: 10209, ally: RED, refresh: true }, { pair: JULIANA, move: 4050 },
      { pair: HILBERT, move: 10209, ally: RED, otherwise: { pair: JULIANA, move: 12874 } }, { pair: RED, move: "sync" }, { pair: RED, move: GLORIOUS_THUNDER },
    ],
  },
  {
    name: "Grass conga, first run", chain: { name: "Grass conga", run: "first" }, leaderType: "any", attackType: "Grass", pairIds: [BALL_GUY, KIERAN, RED], tickets: 1, builds: { [RED]: GRASS_RED_BUILD }, steps: GRASS_STEPS,
    untried: true, note: "For neutral damage in circuits 4 to 6. If time runs out, stop after the second Buddy Chloroblast (10 actions).",
  },
  {
    name: "Grass conga, next runs", chain: { name: "Grass conga", run: "next" }, leaderType: "any", attackType: "Grass", pairIds: [BALL_GUY, KIERAN, RED], tickets: 1, builds: { [RED]: GRASS_RED_BUILD }, steps: GRASS_STEPS,
    // One on entry and one with the first sync, every run; the next entry brings it to the limit of 3.
    carriedRebuffs: { [GRASS]: 2 },
    untried: true, note: "The same order. Starts with the −2 Grass rebuff Kieran leaves on the enemies in the first run.",
  },
];

/** One run of a chain by its full name, as the simulator titles it. */
export const knownRunName = ({ chain }: Pick<KnownRotation, "chain">) => `${chain.name}, ${chain.run === "first" ? "first run" : "next runs"}`;

/** The team's slots with the rotation's grids and lucky skills; levels, potential and gear stay the player's. */
export const knownSlots = (rotation: KnownRotation, slots: readonly DamageCheckSlot[]): DamageCheckSlot[] => slots.map((slot) => {
  const known = rotation.builds[slot.pairId];
  if (!known) return slot;
  const own = slot.build ?? newBuild(slot.pairId, null, rotation.name);
  return { ...slot, build: { ...own, luckySkillId: known.luckySkillId, gridCellIds: [...(known.gridCellIds ?? own.gridCellIds)], gridLink: "" } };
});

/** The enemy state after setup, with what the runs before this rotation leave behind. */
export const knownEnemySetup = (rotation: KnownRotation, setup: EnemySetupState): EnemySetupState =>
  rotation.carriedRebuffs ? { ...setup, otherRebuffs: { ...setup.otherRebuffs, ...rotation.carriedRebuffs } } : setup;

/** The rotation as steps for this battle. A step that isn't possible here is still listed, so replaying names it. */
export function knownSteps(engine: Engine, start: BattleSession, rotation: KnownRotation): RotationStep[] {
  const idOf = (pair: string) => start.builds.find((b) => b.pair.trackerPairId === pair)!.pair.id;
  let s: BattleSession = { ...start, battle: { ...start.battle, enforceGauge: false } };
  const play = (step: KnownStep): RotationStep => {
    const mine = s.actions.filter((a) => a.actorPairId === idOf(step.pair) && (step.move === "sync" ? a.kind === "sync" : a.id.split("@")[0] === String(step.move))
      && (!step.ally || a.targetPairId === idOf(step.ally)));
    const action: SessionAction | undefined = mine.find((a) => engine.hasMove(s.battle, a)) ?? mine[0];
    if (!action) throw new Error(`${rotation.name}: a move is missing from the battle data.`);
    let selected: string[] = [];
    try {
      const preview = engine.previewAction(s, action);
      if (step.refresh) selected = preview.outcomes.filter((o) => o.optional && o.id.includes(":mp-refresh:")).map((o) => o.id);
      s = engine.commitAction(s, preview, { selected: [...engine.defaultSelection(preview), ...selected] });
    } catch {
      // Not possible with these builds: the replay says so, unless the order knows another way.
      if (step.otherwise) return play(step.otherwise);
    }
    return { kind: "action", label: action.label, actorId: action.actorPairId, actionId: action.id, targetId: start.target, selected, note: "", durationSeconds: 0, observed: null };
  };
  return rotation.steps.map(play);
}
