// Discord views of member availability (logic in shared/availability.mjs).
import {
  activeEntries,
  describeEntry,
  formatClock,
  formatDuration,
  formatLocal,
  gymAvailability,
  memberStatus,
  normalizeEntry,
  zonedParts,
} from "../../shared/availability.mjs";
import { dayFor, ticketBudget } from "./domain.mjs";

const DAY = 24 * 3600_000;

export function availabilityOf(context) {
  return {
    profiles: context.availability ?? [],
    entries: (context.scheduleEntries ?? []).map(normalizeEntry),
  };
}
export const timeZoneOf = (context, memberId) =>
  (context.availability ?? []).find((p) => p.memberId === memberId)?.timezone ?? null;
export const entriesOf = (context, memberId) => availabilityOf(context).entries.filter((e) => e.memberId === memberId);

/** Next event-day boundary (the daily reset), when the plan has a start. */
export function nextReset(workspace, now = Date.now()) {
  const start = Date.parse(workspace?.plan?.start_at ?? "");
  if (!Number.isFinite(start)) return null;
  return now < start ? start : start + Math.ceil((now - start + 1) / DAY) * DAY;
}

function ticketsLeft(workspace, memberId, now) {
  if (!workspace?.plan?.start_at || Date.parse(workspace.plan.start_at) > now) return null;
  try {
    const day = dayFor(workspace, undefined, now);
    return ticketBudget(workspace, memberId, day).available;
  } catch {
    return null;
  }
}

/** Discord shows these in the reader's own time: `t` is the time, `R` "in 3 hours". */
const stamp = (ms, style = "t") => `<t:${Math.floor(ms / 1000)}:${style}>`;
const clock = (ms, now) => (ms - now < 20 * 3600_000 ? stamp(ms) : stamp(ms, "R"));
const localClock = (s) => `${formatClock(s.localNow.minutes)} there`;
const until = (s, now) => (s.until ? `until ${clock(s.until, now)}` : "all week");

/** /gvg online: who's on now, who's maybe on, who's away, and who's coming on soon. */
export function formatOnline(context, workspace, { now = Date.now(), hours = 6 } = {}) {
  const { profiles, entries } = availabilityOf(context);
  const members = context.members.filter((m) => m.active !== false);
  const everyone = gymAvailability({ members, profiles, entries }, now);
  const tickets = (id) => {
    const t = ticketsLeft(workspace, id, now);
    return t === null ? "" : ` · ${t} ticket${t === 1 ? "" : "s"} left`;
  };
  const byName = (a, b) => a.name.localeCompare(b.name);
  const line = (s, text) => `- **${s.name}** (${localClock(s)}) ${text}${tickets(s.memberId)}`;
  const groups = [];
  const free = everyone.filter((s) => s.status === "free").sort(byName);
  const unknown = everyone.filter((s) => s.status === "unknown").sort(byName);
  const maybe = everyone.filter((s) => s.status === "tentative").sort(byName);
  const away = everyone.filter((s) => s.status === "busy" || s.status === "off").sort(byName);
  const noZone = everyone.filter((s) => s.status === "no-timezone").sort(byName);

  const reset = nextReset(workspace, now);
  groups.push(
    `**Who's on now**${reset ? `\nThe day resets ${stamp(reset, "R")}.` : ""}`,
  );
  groups.push(
    `🟢 **Available (${free.length + unknown.length})**\n` +
      ([...free.map((s) => line(s, until(s, now))), ...unknown.map((s) => line(s, "no times set, probably around"))].join("\n") || "Nobody right now."),
  );
  if (maybe.length)
    groups.push(`🟡 **Maybe (${maybe.length})**\n` + maybe.map((s) => line(s, `${s.night ? "late/early hours" : "tentative"} ${until(s, now)}`)).join("\n"));
  const soonLimit = now + hours * 3600_000;
  const soon = away.filter((s) => s.next && s.next.at <= soonLimit).sort((a, b) => a.next.at - b.next.at);
  if (soon.length)
    groups.push(
      `🕒 **Coming on within ${hours}h**\n` +
        soon
          .map((s) => `- **${s.name}** ${s.next.status === "tentative" ? "maybe " : ""}from ${clock(s.next.at, now)} (${stamp(s.next.at, "R")})${tickets(s.memberId)}`)
          .join("\n"),
    );
  const later = away.filter((s) => !soon.includes(s));
  if (later.length)
    groups.push(
      `🔴 **Away (${later.length})**: ` +
        later.map((s) => `${s.name}${s.night && s.status === "busy" ? " 💤" : ""}${s.next ? ` (back ${stamp(s.next.at, "R")})` : ""}`).join(", "),
    );
  if (noZone.length) groups.push(`❔ **No timezone yet**: ${noZone.map((s) => s.name).join(", ")}: they can set it with \`/gvg schedule\`.`);
  return groups.join("\n\n");
}

const STATUS_TEXT = {
  free: "🟢 available",
  tentative: "🟡 maybe available",
  busy: "🔴 busy",
  off: "🔴 outside their usual hours",
  unknown: "⚪ no schedule set",
};

/** /gvg schedule: timezone, note, status now and every live entry. */
export function formatSchedule(context, memberId, name, now = Date.now()) {
  const timeZone = timeZoneOf(context, memberId);
  const profile = (context.availability ?? []).find((p) => p.memberId === memberId);
  const entries = entriesOf(context, memberId);
  const lines = [`**${name}'s availability**`];
  if (!timeZone) lines.push("Timezone: not set yet. Set it first, so everyone sees your times in theirs.");
  else {
    const s = memberStatus({ timezone: timeZone }, entries, now);
    const statusText = s.night && s.status === "busy" ? "💤 night (default)" : s.night ? "🟡 late/early hours (default)" : STATUS_TEXT[s.status];
    lines.push(`Timezone: **${timeZone}** · ${formatClock(zonedParts(now, timeZone).minutes)} there now`);
    lines.push(`Now: ${statusText}${s.until ? ` until ${formatLocal(s.until, timeZone, now)}` : ""}`);
  }
  if (profile?.note) lines.push(`Note: ${profile.note}`);
  const live = activeEntries(entries, timeZone, now);
  lines.push(
    live.length
      ? "**Times**\n" + live.map((e, i) => `${i + 1}. ${describeEntry(e, timeZone, now, { utc: false })}`).join("\n")
      : "No times yet. Add them with the buttons, or with `/gvg free`, `/gvg busy` and `/gvg tentative`.",
  );
  lines.push("-# Nights count as away (midnight to 6 AM) or maybe (10 PM to midnight, 6 to 8 AM), unless you add times you can play then.");
  return lines.join("\n");
}

/** Autocomplete for /gvg schedule remove: the member's live entries. */
export function entryChoices(context, memberId, query = "", now = Date.now()) {
  const timeZone = timeZoneOf(context, memberId);
  const q = String(query).toLowerCase();
  return activeEntries(entriesOf(context, memberId), timeZone, now)
    .filter((e) => e.id)
    .map((e) => ({ name: describeEntry(e, timeZone, now, { utc: false }).slice(0, 100), value: e.id }))
    .filter((c) => c.name.toLowerCase().includes(q));
}
