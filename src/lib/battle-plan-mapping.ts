import { emptyBattlePlan } from "./battle-plan";
import type {
  BattlePlan,
  BattleReport,
  BattleAttempt,
  RotationPreset,
} from "./battle-plan";
export function mapBattleWorkspace(data: RawBattleWorkspace, datamineStart: string | null): {
  plan: BattlePlan;
  reports: BattleReport[];
} {
  return {
    plan: data.plan
      ? {
          version: data.plan.version,
          startAt: data.plan.start_at,
          datamineStart,
          circuitCount: data.plan.circuit_count,
          presets: data.plan.presets,
          strategy: data.plan.strategy,
          cells: data.cells.map((c) => ({
            leaderSlot: c.leader_slot,
            circuit: c.circuit,
            overridden: c.overridden,
            notes: c.notes,
            attempts: c.attempts,
          })),
        }
      : { ...emptyBattlePlan(), datamineStart },
    reports: data.reports.map((r) => ({
      id: r.id,
      revision: r.revision,
      attemptId: r.attempt_id,
      leaderSlot: r.leader_slot,
      circuit: r.circuit,
      memberId: r.member_slug,
      purpose: r.purpose,
      tickets: r.tickets,
      day: r.event_day,
      team: r.team,
      status: r.status,
      cleared: r.cleared,
      hp: r.hp,
      notes: r.notes,
      updatedAt: r.updated_at,
      // Guests' snapshot leaves the run context out; keep the keys absent then.
      ...("setup_before" in r
        ? {
            setupBefore: r.setup_before ?? null,
            cheerMemberId: r.cheer_member_slug ?? null,
            cheerPairId: r.cheer_pair_id ?? null,
            rotationSimulationId: r.rotation_simulation_id ?? null,
            rotationText: r.rotation_text ?? null,
            uncertain: r.uncertain ?? false,
          }
        : {}),
    })),
  };
}

export interface RawBattleWorkspace {
  plan: {
    version: number;
    start_at: string | null;
    circuit_count: number;
    presets: RotationPreset[];
    strategy?: import("./battle-plan").ChallengeStrategy;
  } | null;
  cells: {
    leader_slot: number;
    circuit: number;
    overridden: boolean;
    notes: string;
    attempts: BattleAttempt[];
  }[];
  reports: {
    id: string;
    revision: number;
    attempt_id: string;
    leader_slot: number;
    circuit: number;
    member_slug: string;
    purpose: BattleReport["purpose"];
    tickets: number;
    event_day: number;
    team: string[];
    status: BattleReport["status"];
    cleared: boolean;
    hp: BattleReport["hp"];
    notes: string;
    updated_at: string;
    setup_before?: boolean | null;
    cheer_member_slug?: string | null;
    cheer_pair_id?: string | null;
    rotation_simulation_id?: string | null;
    rotation_text?: string | null;
    uncertain?: boolean;
  }[];
}

/** Whether a reload brought nothing new. */
export const sameWorkspace = (a: { plan: BattlePlan; reports: BattleReport[] }, b: { plan: BattlePlan; reports: BattleReport[] }) => JSON.stringify([a.plan, a.reports]) === JSON.stringify([b.plan, b.reports]);
