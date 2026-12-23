import XLSX from "xlsx-js-style";
import { describeRelease, EVENT_TICKETS } from "../../shared/ticket-rules.mjs";
import type { GymChallenge, ImportedMember, PairCatalog } from "../types";
import {
  activeReport,
  battleRule,
  planTicketRules,
  playerBudget,
  cellReports,
} from "./battle-plan";
import type { BattlePlan, BattleReport } from "./battle-plan";

export function buildBattlePlanWorkbook(
  challenge: GymChallenge,
  plan: BattlePlan,
  reports: BattleReport[],
  members: Pick<ImportedMember, "id" | "displayName">[],
  catalog: PairCatalog,
) {
  const book = XLSX.utils.book_new();
  const name = (id: string) =>
    members.find((m) => m.id === id)?.displayName ?? (id || "Unassigned");
  const pairNames = (team: string[]) =>
    team.map((id) => catalog.byId.get(id)?.label ?? id).join(" / ");
  const leaderName = (slot: number) =>
    challenge.leaders.find((l) => l.slotNumber === slot)?.leaderName ??
    `Leader ${slot}`;
  const rows: (string | number)[][] = [
    [
      "Leader",
      "Circuit",
      "Rule",
      "Order",
      "Player",
      "Purpose",
      "Planned tickets",
      "Planned day",
      "Team",
      "Instructions",
      "Status",
      "Actual tickets",
      "Actual day",
      "Cleared",
      "Center HP",
      "Left HP",
      "Right HP",
      "Result notes",
    ],
  ];
  const plannedIds = new Set<string>();
  for (const cell of [...plan.cells].sort(
    (a, b) => a.leaderSlot - b.leaderSlot || a.circuit - b.circuit,
  ))
    for (const [index, attempt] of cell.attempts.entries()) {
      plannedIds.add(attempt.id);
      const report = activeReport(reports, attempt.id);
      rows.push([
        leaderName(cell.leaderSlot),
        cell.circuit,
        battleRule(challenge, cell.circuit, cell.leaderSlot),
        index + 1,
        name(attempt.memberId),
        attempt.purpose,
        attempt.tickets,
        attempt.day ?? "Unscheduled",
        pairNames(attempt.team),
        attempt.notes,
        report?.status ??
          (cellReports(reports, cell.leaderSlot, cell.circuit).some(
            (r) => r.status === "completed" && r.cleared,
          )
            ? "not_needed_after_clear"
            : "planned"),
        report?.tickets ?? "",
        report?.day ?? "",
        report?.cleared ? "Yes" : "",
        report?.hp.center ?? "",
        report?.hp.left ?? "",
        report?.hp.right ?? "",
        report?.notes ?? "",
      ]);
    }
  for (const report of reports.filter(
    (r) => !plannedIds.has(r.attemptId) && r.status !== "void",
  ))
    rows.push([
      leaderName(report.leaderSlot),
      report.circuit,
      battleRule(challenge, report.circuit, report.leaderSlot),
      "Unplanned",
      name(report.memberId),
      report.purpose,
      "",
      "",
      pairNames(report.team),
      "",
      report.status,
      report.tickets,
      report.day,
      report.cleared ? "Yes" : "",
      report.hp.center ?? "",
      report.hp.left ?? "",
      report.hp.right ?? "",
      report.notes,
    ]);
  const budgets: (string | number)[][] = [
    [
      "Player",
      "Day",
      "Received",
      "Actual spent through day",
      "Available",
      "Pending scheduled through day",
      "After scheduled",
      "Unscheduled pending",
      "Event committed",
      "Event remaining",
      "Over-budget days",
    ],
  ];
  const budgetMembers = [...members];
  for (const id of new Set([
    ...plan.cells.flatMap((cell) => cell.attempts.map((a) => a.memberId)),
    ...reports.map((r) => r.memberId),
  ]))
    if (id && !budgetMembers.some((m) => m.id === id))
      budgetMembers.push({ id, displayName: `${id} (inactive roster)` });
  for (const member of budgetMembers)
    for (let day = 1; day <= 7; day++) {
      const b = playerBudget(plan, reports, member.id, day);
      budgets.push([
        member.displayName,
        day,
        b.released,
        b.spent,
        b.available,
        b.scheduled,
        b.afterScheduled,
        b.unscheduled,
        b.totalCommitted,
        b.eventRemaining,
        b.breaches.join(", "),
      ]);
    }
  const history: (string | number)[][] = [
    [
      "Report ID",
      "Revision",
      "Leader",
      "Circuit",
      "Attempt ID",
      "Player",
      "Purpose",
      "Tickets",
      "Day",
      "Status",
      "Team",
      "Cleared",
      "Center HP",
      "Left HP",
      "Right HP",
      "Notes",
      "Updated at",
    ],
    ...reports.map((r) => [
      r.id,
      r.revision,
      leaderName(r.leaderSlot),
      r.circuit,
      r.attemptId,
      name(r.memberId),
      r.purpose,
      r.tickets,
      r.day,
      r.status,
      pairNames(r.team),
      r.cleared ? "Yes" : "",
      r.hp.center ?? "",
      r.hp.left ?? "",
      r.hp.right ?? "",
      r.notes,
      r.updatedAt ?? "",
    ]),
  ];
  const rules = planTicketRules(plan);
  const settings = [
    ["Challenge", challenge.name],
    ["Plan version", plan.version],
    ["Day 1 reset (UTC)", plan.startAt ?? plan.datamineStart ?? "Not configured"],
    ["Circuits", plan.circuitCount],
    ["Tickets received", describeRelease(rules.release)],
    ["Attacks per player per day", rules.attacksPerDay ?? "No limit"],
    ["Players with their own daily limit", Object.entries(rules.playerAttacksPerDay).map(([id, n]) => `${name(id)}: ${n}`).join(", ")],
    ["Total tickets per player", EVENT_TICKETS],
    [
      "Accounting",
      "Actual in-progress/completed usage replaces planned commitments; skipped/void usage is zero.",
    ],
  ];
  const allocationRows: (string | number)[][] = [
    [
      "Leader",
      "Player",
      "Role",
      "Event ticket target",
      "Conditional",
      "Key pairs",
      "Instructions",
    ],
    ...(plan.strategy?.allocations ?? []).map((a) => [
      leaderName(a.leaderSlot),
      name(a.memberId),
      a.role,
      a.ticketBudget ?? "Unspecified",
      a.conditional ? "Yes" : "No",
      pairNames(a.pairIds),
      a.notes,
    ]),
  ];
  settings.push(
    [
      "Day-one pool",
      (plan.strategy?.dayOneMemberIds ?? []).map(name).join(", "),
    ],
    ["Strategy notes", plan.strategy?.notes ?? ""],
  );
  for (const [title, data] of [
    ["Battle Plan", rows],
    ["Player Budgets", budgets],
    ["Reports", history],
    ["Settings", settings],
    ["Allocations", allocationRows],
  ] as const) {
    const sheet = XLSX.utils.aoa_to_sheet(data as (string | number)[][]);
    sheet["!cols"] = data[0].map((_, i) => ({ wch: i === 0 ? 24 : 22 }));
    sheet["!autofilter"] = { ref: sheet["!ref"]! };
    for (let row = 0; row < data.length; row++)
      for (let col = 0; col < data[row].length; col++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
        if (cell)
          cell.s = {
            font: {
              bold: row === 0,
              color: { rgb: row === 0 ? "FFFFFF" : "1F2937" },
            },
            fill: {
              fgColor: {
                rgb: row === 0 ? "334155" : row % 2 ? "F1F5F9" : "FFFFFF",
              },
            },
            alignment: { vertical: "top", wrapText: true },
          };
      }
    XLSX.utils.book_append_sheet(book, sheet, title);
  }
  return book;
}
export function exportBattlePlan(
  challenge: GymChallenge,
  plan: BattlePlan,
  reports: BattleReport[],
  members: ImportedMember[],
  catalog: PairCatalog,
) {
  XLSX.writeFile(
    buildBattlePlanWorkbook(challenge, plan, reports, members, catalog),
    `${challenge.name.replace(/[^a-z0-9_-]+/gi, "_")}_battle_plan.xlsx`,
  );
}
