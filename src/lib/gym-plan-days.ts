// What the days of the event leave the planner (gym-plan.ts): everyone's days, their daily limit and when the next circuit opens. It asks
// the same schedule as the rest of the site (shared/attempt-schedule.mjs), so what is planned here gets a day there too. Pure.
import { scheduleAttempts } from "../../shared/attempt-schedule.mjs";
import { attackLimit, EVENT_DAYS, EVENT_TICKETS, ticketsReleased } from "../../shared/ticket-rules.mjs";
import { goalCircuit, planTicketRules, type BattlePlan, type BattleReport } from "./battle-plan";
import type { Left, PlanBattle, PlanDays, PlannedBattle } from "./gym-plan";

export function planDays({ plan, reports, availableDays, fromDay, slots, filling, tickets, players }: {
  plan: BattlePlan; reports: BattleReport[]; availableDays?: ReadonlyMap<string, number[]>; fromDay: number;
  slots: readonly number[]; /** Battles that are planned anew. */ filling: readonly PlanBattle[]; /** Of a leader's attack. */ tickets: (slot: number, attack: number) => number; players: readonly string[];
}): PlanDays {
  const rules = planTicketRules(plan), active = reports.filter((r) => r.status !== "void"), attacked = new Set(active.map((r) => r.attemptId)), anew = new Set(filling.map((b) => `${b.slot}:${b.circuit}`));
  const cleared = new Set(active.filter((r) => r.cleared && r.status === "completed").map((r) => `${r.leaderSlot}:${r.circuit}`));
  const kept = plan.cells.map((c) => ({ leaderSlot: c.leaderSlot, circuit: c.circuit, attempts: c.attempts.filter((a) => attacked.has(a.id) || !anew.has(`${c.leaderSlot}:${c.circuit}`)).map(({ id, memberId, tickets, day }) => ({ id, memberId, tickets, day })) }));
  const schedule = (planned: readonly PlannedBattle[], circuit: number) => {
    const cells = new Map(kept.map((c) => [`${c.leaderSlot}:${c.circuit}`, c]));
    for (const b of planned) {
      const key = `${b.slot}:${b.circuit}`;
      cells.set(key, { leaderSlot: b.slot, circuit: b.circuit, attempts: [...(cells.get(key)?.attempts ?? []), ...b.picks.map((p, i) => ({ id: `${key}:${i}`, memberId: p.player, tickets: tickets(b.slot, p.attack), day: null }))] });
    }
    // A battle that nothing clears so far: somebody will, or the event would end there for everyone.
    for (const slot of slots) for (let c = 1; c < circuit; c++) {
      const key = `${slot}:${c}`;
      if (!cleared.has(key) && !cells.get(key)?.attempts.length) cells.set(key, { leaderSlot: slot, circuit: c, attempts: [{ id: `${key}:?`, memberId: "", tickets: 1, day: null }] });
    }
    const list = [...cells.values()];
    return { list, days: scheduleAttempts({ cells: list, reports, rules, circuitCount: plan.circuitCount, goalCircuit: goalCircuit(plan), leaderSlots: [...slots], fromDay, availableDays: availableDays && new Map(availableDays) }).days };
  };
  const playable = (id: string) => (availableDays?.get(id) ?? Array.from({ length: EVENT_DAYS }, (_, i) => i + 1)).filter((d) => d >= fromDay);

  return {
    first: fromDay, last: EVENT_DAYS,
    left(planned, { circuit }, through): Left {
      const { list, days } = schedule(planned, circuit), on = new Map<string, number>(), spent = new Map<string, number>(), later = new Map<string, number>();
      let opens = fromDay;
      const add = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n);
      for (const r of active) if (r.status === "completed" || r.status === "in_progress") { add(on, `${r.memberId}:${r.day}`, 1); add(spent, r.memberId, r.tickets); }
      for (const c of list) for (const a of c.attempts) {
        if (attacked.has(a.id)) continue;
        const day = days.get(a.id)?.day;
        add(spent, a.memberId, a.tickets);
        if (c.circuit > circuit) { add(later, a.memberId, 1); continue; }
        if (!day) continue;
        add(on, `${a.memberId}:${day}`, 1);
        if (c.circuit < circuit) opens = Math.max(opens, day);
      }
      return new Map(players.map((id) => {
        const limit = attackLimit(rules, id), free = (from: number, to: number) => playable(id).filter((d) => d >= from && d <= to).reduce((s, d) => s + (limit === null ? EVENT_TICKETS : Math.max(0, limit - (on.get(`${id}:${d}`) ?? 0))), 0);
        // What is planned by hand for later circuits keeps its place, after this if there is room.
        const attacks = free(opens, through) - Math.max(0, (later.get(id) ?? 0) - free(through + 1, EVENT_DAYS));
        return [id, { attacks: Math.max(0, attacks), tickets: Math.max(0, ticketsReleased(through, rules.release) - (spent.get(id) ?? 0)) }];
      }));
    },
    done(planned, circuit) {
      const { days } = schedule(planned, circuit);
      let last = fromDay;
      for (const b of planned) if (b.circuit <= circuit) for (const i of b.picks.keys()) { const day = days.get(`${b.slot}:${b.circuit}:${i}`)?.day; if (!day) return null; last = Math.max(last, day); }
      return last;
    },
  };
}
