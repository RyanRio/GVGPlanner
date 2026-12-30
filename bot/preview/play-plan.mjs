// npm --prefix bot run preview:play -- --through <circuit>
// Reports every planned attack of a rehearsal up to a circuit as its player would with /gvg run: the last attack of a battle clears it, the ones
// before it leave an equal share. Goes on from what is reported already. Local database only (docs/REHEARSAL.md).
import { PLAYERS, slugOf } from "../../scripts/rehearsal/people.mjs";
import { localBot } from "./local-bot.mjs";
import { find } from "./world.mjs";

const through = Number(process.argv[process.argv.indexOf("--through") + 1]);
if (!(through >= 1)) throw new Error("Usage: npm --prefix bot run preview:play -- --through <circuit>");
const { context, handsOf } = await localBot(), { workspace } = await context(), done = new Set(workspace.reports.filter((r) => r.status !== "void").map((r) => r.attempt_id));
const cleared = new Set(workspace.reports.filter((r) => r.cleared && r.status === "completed").map((r) => `${r.leader_slot}:${r.circuit}`));
let made = 0;
for (const cell of workspace.cells.filter((c) => c.circuit <= through && !cleared.has(`${c.leader_slot}:${c.circuit}`)).sort((a, b) => a.circuit - b.circuit || a.leader_slot - b.leader_slot)) {
  for (const [i, attempt] of cell.attempts.entries()) {
    if (done.has(attempt.id)) continue;
    const hands = handsOf(PLAYERS.find((p) => slugOf(p) === attempt.memberId)), left = Math.round((100 * (cell.attempts.length - i - 1)) / cell.attempts.length);
    const { last } = await hands.command("gvg run", { leader: String(cell.leader_slot), circuit: cell.circuit, ...(left ? { hp: `${left}/${left}/${left}` } : { cleared: true }) });
    const saved = await hands.press(find(last, "Confirm").custom_id, "Confirm");
    if (!/Saved/.test(saved.last.content ?? "")) throw new Error(`${attempt.memberId}, slot ${cell.leader_slot} C${cell.circuit}: ${saved.last.content}`);
    made++;
  }
}
console.log(`${made} attacks reported.`);
process.exit();
