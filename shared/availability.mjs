// Member availability: each player has a timezone (IANA name) and schedule entries.
//
// Entry kinds: free (when they can play), busy (when they can't), tentative (online, but only
// maybe available). Entry shapes:
//   rule:  local start/end time ("HH:MM", end "24:00" = midnight; end <= start wraps past
//          midnight), optional weekdays (0 = Sun … 6 = Sat; null = every day), optional local
//          start/end dates (inclusive; either may be open).
//   exact: startAt/endAt instants (from Discord timestamps).
//
// Resolving a moment: free rules with no dates are the usual windows. Date-bounded free rules and
// exact free entries are a whitelist: on a local day that has any, they replace the usual windows.
// Busy beats tentative beats free. A member without any free entry is "unknown" outside blocks.

export const KINDS = ["free", "busy", "tentative"];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const DEFAULT_BLOCK_MINUTES = 120;

/* ---------- timezones ---------- */

const formatters = new Map();
function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Local calendar date ("YYYY-MM-DD"), minutes after midnight and weekday of an instant. */
export function zonedParts(ms, timeZone) {
  const p = Object.fromEntries(formatter(timeZone).formatToParts(ms).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: hour * 60 + Number(p.minute),
    seconds: Number(p.second),
    weekday: WEEKDAY_SHORT.indexOf(p.weekday),
  };
}

function offsetAt(ms, timeZone) {
  const p = zonedParts(ms, timeZone);
  const [y, m, d] = p.date.split("-").map(Number);
  const asUtc = Date.UTC(y, m - 1, d) + p.minutes * MINUTE + p.seconds * 1000;
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Instant of a local date + minutes after midnight (minutes may pass 1440). */
export function localToUtc(date, minutes, timeZone) {
  const [y, m, d] = date.split("-").map(Number);
  const base = Date.UTC(y, m - 1, d) + minutes * MINUTE;
  const first = offsetAt(base, timeZone);
  let ms = base - first;
  const second = offsetAt(ms, timeZone);
  if (second !== first) ms = base - second;
  return ms;
}

export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

const ALIASES = {
  pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pt: "America/Los_Angeles", pacific: "America/Los_Angeles",
  mst: "America/Denver", mdt: "America/Denver", mountain: "America/Denver",
  cst: "America/Chicago", cdt: "America/Chicago", central: "America/Chicago",
  est: "America/New_York", edt: "America/New_York", et: "America/New_York", eastern: "America/New_York",
  aest: "Australia/Sydney", aedt: "Australia/Sydney", awst: "Australia/Perth", acst: "Australia/Adelaide",
  bst: "Europe/London", uk: "Europe/London", cet: "Europe/Berlin", cest: "Europe/Berlin",
  ist: "Asia/Kolkata", jst: "Asia/Tokyo", kst: "Asia/Seoul", sgt: "Asia/Singapore", hkt: "Asia/Hong_Kong",
  nzst: "Pacific/Auckland", nzdt: "Pacific/Auckland", brt: "America/Sao_Paulo", art: "America/Argentina/Buenos_Aires",
};

/**
 * IANA name for user input: an IANA name (any case), a common abbreviation (EST → America/New_York,
 * so daylight saving follows the place), or a fixed offset (UTC+8 / GMT-3 → Etc/GMT-8 / Etc/GMT+3).
 */
export function normalizeTimeZone(input) {
  const text = String(input ?? "").trim();
  if (!text) return null;
  const alias = ALIASES[text.toLowerCase()];
  if (alias) return alias;
  if (/^(utc|gmt|z)$/i.test(text)) return "UTC";
  const offset = text.match(/^(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);
  if (offset) {
    const hours = Number(offset[2]);
    if (offset[3] && offset[3] !== "00") return null; // Etc/ zones are whole hours; pick a city instead
    if (hours > 14) return null;
    return hours === 0 ? "UTC" : `Etc/GMT${offset[1] === "+" ? "-" : "+"}${hours}`;
  }
  const exact = supportedZones().find((z) => z.toLowerCase() === text.toLowerCase());
  if (exact) return exact;
  return isValidTimeZone(text) ? text : null;
}

let zoneList;
export function supportedZones() {
  zoneList ??= [...(Intl.supportedValuesOf?.("timeZone") ?? []), "UTC"];
  return zoneList;
}

/** Autocomplete suggestions for a timezone query. */
export function timeZoneChoices(query, now = Date.now(), limit = 25) {
  const q = String(query ?? "").trim().toLowerCase();
  const picks = [];
  const add = (zone) => {
    if (zone && !picks.includes(zone)) picks.push(zone);
  };
  add(normalizeTimeZone(q));
  for (const [alias, zone] of Object.entries(ALIASES)) if (q && alias.startsWith(q)) add(zone);
  for (const zone of supportedZones())
    if (!q || zone.toLowerCase().replaceAll("_", " ").includes(q.replaceAll("_", " "))) add(zone);
  return picks.slice(0, limit).map((zone) => ({
    name: `${zone} — ${formatClock(zonedParts(now, zone).minutes)} there now`,
    value: zone,
  }));
}

/* ---------- formatting ---------- */

export function formatClock(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${suffix}`;
}
export const formatUtcClock = (ms) => new Date(ms).toISOString().slice(11, 16);
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / MINUTE));
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d) return `${d}d${h ? ` ${h}h` : ""}`;
  if (h) return `${h}h${m ? ` ${m}m` : ""}`;
  return `${m}m`;
}
export function formatDate(date) {
  const [, m, d] = date.split("-").map(Number);
  return `${WEEKDAY_SHORT[weekdayOf(date)]} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${d}`;
}
const shortDate = (date) => {
  const [, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${d}`;
};
/** "9:12 PM" local, with the date when it isn't the reference day. */
export function formatLocal(ms, timeZone, referenceMs) {
  const p = zonedParts(ms, timeZone);
  const refDate = referenceMs !== undefined ? zonedParts(referenceMs, timeZone).date : null;
  // The midnight that ends the reference day reads as "midnight", not "Thu Dec 3 12 AM".
  if (refDate && p.minutes === 0 && p.date === addDays(refDate, 1)) return "midnight";
  if (refDate === p.date) return formatClock(p.minutes);
  if (refDate && p.date === addDays(refDate, 1)) return `tomorrow ${formatClock(p.minutes)}`;
  return `${formatDate(p.date)} ${formatClock(p.minutes)}`;
}

/* ---------- parsing ---------- */

const toMinutes = (time) => {
  const [h, m] = String(time).split(":").map(Number);
  return h * 60 + m;
};
export const toTimeString = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "7am", "7:30 pm", "13:30", "1330", "noon", "midnight" → { minutes, meridiem } */
function parseClock(text) {
  const t = String(text ?? "").trim().toLowerCase().replace(/\./g, "");
  if (t === "noon") return { minutes: 720, meridiem: "pm" };
  if (t === "midnight") return { minutes: 0, meridiem: "am" };
  const m = t.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const meridiem = m[3] ? (m[3].startsWith("a") ? "am" : "pm") : null;
  if (min > 59) return null;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (meridiem === "pm" ? 12 : 0);
  } else if (h > 24 || (h === 24 && min)) return null;
  return { minutes: h * 60 + min, meridiem, hour12: meridiem ? null : Number(m[1]) };
}

export function parseTime(text) {
  const c = parseClock(text);
  if (!c) throw new Error(`Couldn't read the time "${text}". Try 7am, 7:30 pm or 19:30.`);
  return c.minutes;
}

/** "9-5pm", "9am-5pm", "7am–11pm", "13:00 to 15:30" → [start, end] minutes (end may be ≤ start: wraps). */
export function parseTimeRange(text) {
  const parts = String(text ?? "").split(/\s*(?:-|–|—|\bto\b|\buntil\b|\btill\b)\s*/i).filter(Boolean);
  if (parts.length !== 2) return null;
  const a = parseClock(parts[0]);
  const b = parseClock(parts[1]);
  if (!a || !b) throw new Error(`Couldn't read the time range "${text}". Try 9am-5pm or 21:00-23:30.`);
  let start = a.minutes;
  if (!a.meridiem && b.meridiem && a.hour12 >= 1 && a.hour12 <= 12) {
    // "9-5pm" = 9 AM–5 PM, "7-11pm" = 7 PM–11 PM: same half of the day unless that runs backwards.
    const same = (a.hour12 % 12) + (b.meridiem === "pm" ? 12 : 0);
    const other = (a.hour12 % 12) + (b.meridiem === "pm" ? 0 : 12);
    start = same * 60 + (a.minutes % 60) < b.minutes ? same * 60 + (a.minutes % 60) : other * 60 + (a.minutes % 60);
  }
  return [start, b.minutes];
}

/** "2h", "90m", "1h30m", "+2 hours" → minutes, or null. */
export function parseDuration(text) {
  const t = String(text ?? "").trim().toLowerCase().replace(/^\+/, "");
  const both = t.match(/^(\d+)\s*h(?:rs?|ours?)?\s*(\d+)\s*m(?:ins?|inutes?)?$/);
  if (both) return Number(both[1]) * 60 + Number(both[2]);
  const one = t.match(/^(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)$/);
  if (!one) return null;
  return Math.round(Number(one[1]) * (one[2].startsWith("h") ? 60 : 1));
}

/** Discord timestamp markup <t:1796353200:F> → { ms, timeOnly }. */
export function parseDiscordTimestamp(text) {
  const m = String(text ?? "").trim().match(/^<t:(-?\d{1,13})(?::([tTdDfFR]))?>$/);
  if (!m) return null;
  return { ms: Number(m[1]) * 1000, timeOnly: m[2] === "t" || m[2] === "T" };
}

function nearestYear(month, day, today) {
  const year = Number(today.slice(0, 4));
  const candidates = [year - 1, year, year + 1].map((y) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  const t = Date.parse(`${today}T00:00:00Z`);
  return candidates.sort((a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - t) - Math.abs(Date.parse(`${b}T00:00:00Z`) - t))[0];
}
function validDate(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}
function parseOneDate(text, today, inheritMonth) {
  const t = text.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ").replace(/\s+/g, " ");
  if (t === "today" || t === "tonight") return { date: today };
  if (t === "tomorrow") return { date: addDays(today, 1) };
  let m;
  let out;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) out = { date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, month: Number(m[2]) };
  else if ((m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) {
    const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
    const date = year ? `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : nearestYear(Number(m[1]), Number(m[2]), today);
    out = { date, month: Number(m[1]) };
  } else if ((m = t.match(/^([a-z]{3,9}) (\d{1,2})(?: (\d{4}))?$/)) || (m = t.match(/^(\d{1,2}) ([a-z]{3,9})(?: (\d{4}))?$/))) {
    const [name, day] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const month = MONTHS.indexOf(name.slice(0, 3)) + 1;
    if (!month) return null;
    out = { date: m[3] ? `${m[3]}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}` : nearestYear(month, Number(day), today), month };
  } else if (inheritMonth && (m = t.match(/^(\d{1,2})$/))) {
    out = { date: nearestYear(inheritMonth, Number(m[1]), today), month: inheritMonth };
  } else return null;
  return validDate(out.date) ? out : null;
}

/**
 * "today", "tomorrow", "12/4", "Dec 4", "4 Dec", "2026-12-04"; ranges "12/4-12/6", "Dec 4-6",
 * "Dec 4 to Dec 6"; open-ended "12/7+", "Dec 7 onward". m/d order. → { startDate, endDate|null }
 */
export function parseDateSpec(text, today) {
  let t = String(text ?? "").trim();
  if (!t) return null;
  const fail = () => {
    throw new Error(`Couldn't read the date "${text}". Try today, tomorrow, 12/4, Dec 4, 12/4-12/6 or 12/7+ (onward).`);
  };
  let open = false;
  const onward = t.match(/^(?:from\s+)?(.*?)(?:\s*\+|\s+onwards?|\s+and after)$/i);
  if (onward) {
    t = onward[1];
    open = true;
  }
  const words = /\s*(?:–|—|\bto\b|\bthrough\b|\bthru\b|\buntil\b)\s*/i;
  // ISO dates contain "-", so only words/dashes split them.
  const parts = t.split(/\d{4}-\d/.test(t) ? words : new RegExp(`${words.source}|\\s*-\\s*`, "i")).filter(Boolean);
  if (parts.length === 1) {
    const one = parseOneDate(parts[0], today);
    if (!one) fail();
    return { startDate: one.date, endDate: open ? null : one.date };
  }
  if (open || parts.length !== 2) fail();
  const a = parseOneDate(parts[0], today);
  const b = a && parseOneDate(parts[1], today, a.month);
  if (!a || !b) fail();
  let end = b.date;
  if (end < a.date) end = `${Number(end.slice(0, 4)) + 1}${end.slice(4)}`;
  return { startDate: a.date, endDate: end };
}

export const DAY_CHOICES = [
  { name: "Every day", value: "daily" },
  { name: "Weekdays (Mon–Fri)", value: "weekdays" },
  { name: "Weekends (Sat–Sun)", value: "weekends" },
  ...["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((name, i) => ({
    name: `${name}s`,
    value: String(i),
  })),
];
export function daysFromChoice(choice) {
  if (choice === undefined || choice === null || choice === "") return undefined;
  if (choice === "daily") return null;
  if (choice === "weekdays") return [1, 2, 3, 4, 5];
  if (choice === "weekends") return [0, 6];
  const n = Number(choice);
  if (Number.isInteger(n) && n >= 0 && n <= 6) return [n];
  throw new Error(`Unknown days choice "${choice}".`);
}

/**
 * Build a schedule entry from command options:
 *   { kind, date?, days?, from?, to?, allDay?, note? }  in the member's timezone.
 * from/to: times ("7am", "9-5pm" in from alone), a duration in to ("2h"), or Discord timestamps.
 * A start without an end lasts DEFAULT_BLOCK_MINUTES.
 */
export function buildEntry(options, { timeZone, now = Date.now() }) {
  const kind = options.kind;
  if (!KINDS.includes(kind)) throw new Error(`Unknown kind "${kind}".`);
  if (!timeZone) throw new Error("Set the player's timezone first: /gvg timezone.");
  const note = options.note ? String(options.note).trim().slice(0, 300) || null : null;
  const fromTs = parseDiscordTimestamp(options.from);
  const toTs = parseDiscordTimestamp(options.to);
  const days = daysFromChoice(options.days);

  if (fromTs && !fromTs.timeOnly) {
    if (options.date || days !== undefined) throw new Error("A full Discord timestamp already has a date; leave date and days empty.");
    let end;
    if (toTs) end = toTs.timeOnly ? null : toTs.ms;
    else if (options.to) {
      const minutes = parseDuration(options.to);
      if (minutes === null) throw new Error("With a timestamp start, give the end as a timestamp too, or a duration such as 2h.");
      end = fromTs.ms + minutes * MINUTE;
    } else end = fromTs.ms + DEFAULT_BLOCK_MINUTES * MINUTE;
    if (end === null) throw new Error("Use a full date-and-time timestamp for the end too (the :f or :F style).");
    if (end <= fromTs.ms) throw new Error("The end must be after the start.");
    if (end - fromTs.ms > 14 * DAY) throw new Error("Keep one block to 14 days or less.");
    return { kind, days: null, startDate: null, endDate: null, startTime: null, endTime: null, startAt: new Date(fromTs.ms).toISOString(), endAt: new Date(end).toISOString(), note };
  }

  let start;
  let end;
  const clockOf = (ts) => zonedParts(ts.ms, timeZone).minutes;
  if (options.allDay) {
    if (options.from || options.to) throw new Error("all_day covers the whole day; leave from and to empty.");
    [start, end] = [0, 1440];
  } else {
    if (!options.from) throw new Error("Say when: from (e.g. 7am, 9am-5pm) or all_day.");
    const range = !options.to && !fromTs ? parseTimeRange(options.from) : null;
    if (range) [start, end] = range;
    else {
      start = fromTs ? clockOf(fromTs) : parseTime(options.from);
      if (toTs) {
        if (!toTs.timeOnly) throw new Error("Mix of a time and a full timestamp: use two times, or two full timestamps.");
        end = clockOf(toTs);
      } else if (options.to) {
        const minutes = parseDuration(options.to);
        if (minutes !== null) {
          if (minutes <= 0 || minutes >= 1440) throw new Error("A duration must be under 24h.");
          end = (start + minutes) % 1440;
        } else end = parseTime(options.to);
      } else end = (start + DEFAULT_BLOCK_MINUTES) % 1440;
    }
    if (start === 1440) start = 0;
    if (end === 0) end = 1440;
    if (start === end) throw new Error("The start and end are the same time.");
  }

  const dates = options.date ? parseDateSpec(options.date, zonedParts(now, timeZone).date) : null;
  if (!dates && days === undefined)
    throw new Error("Say which days: date (today, 12/4, 12/4-12/6, 12/7+) and/or days (every day, weekdays, Saturdays…).");
  return {
    kind,
    days: days ?? null,
    startDate: dates?.startDate ?? null,
    endDate: dates?.endDate ?? null,
    startTime: toTimeString(start),
    endTime: toTimeString(end),
    startAt: null,
    endAt: null,
    note,
  };
}

/* ---------- describing entries ---------- */

const isUsual = (e) => !e.startAt && !e.startDate && !e.endDate;
export const isExact = (e) => Boolean(e.startAt);

function describeDays(days) {
  if (!days || days.length === 7) return "every day";
  const key = [...days].sort().join(",");
  if (key === "1,2,3,4,5") return "weekdays";
  if (key === "0,6") return "weekends";
  return [...days].sort().map((d) => `${WEEKDAY_SHORT[d]}s`).join(", ");
}
function describeDates(e) {
  if (e.startDate && e.endDate) return e.startDate === e.endDate ? `on ${formatDate(e.startDate)}` : `${shortDate(e.startDate)}–${shortDate(e.endDate)}`;
  if (e.startDate) return `from ${shortDate(e.startDate)}`;
  if (e.endDate) return `until ${shortDate(e.endDate)}`;
  return "";
}

/** "Busy · weekdays · 9 AM–5 PM (23:00–07:00 UTC) — work" in the member's timezone. Without `utc` the part in brackets is left out. */
export function describeEntry(entry, timeZone, now = Date.now(), { utc: showUtc = true } = {}) {
  const label = { free: "Free", busy: "Busy", tentative: "Tentative" }[entry.kind] ?? entry.kind;
  let when;
  if (isExact(entry)) {
    const s = Date.parse(entry.startAt);
    const e = Date.parse(entry.endAt);
    when = timeZone
      ? `${formatLocal(s, timeZone)} – ${formatLocal(e, timeZone, s)}${showUtc ? ` (${formatUtcClock(s)}–${formatUtcClock(e)} UTC)` : ""}`
      : `${new Date(s).toISOString().slice(0, 16).replace("T", " ")}–${formatUtcClock(e)} UTC`;
  } else {
    const s = toMinutes(entry.startTime);
    const e = toMinutes(entry.endTime);
    const allDay = s === 0 && e === 1440;
    const dates = describeDates(entry);
    const single = entry.startDate && entry.startDate === entry.endDate;
    const parts = [single ? null : describeDays(entry.days), dates].filter(Boolean);
    let utc = "";
    if (showUtc && timeZone && !allDay) {
      const ref = entry.startDate && entry.startDate > zonedParts(now, timeZone).date ? entry.startDate : zonedParts(now, timeZone).date;
      const a = localToUtc(ref, s, timeZone);
      const b = localToUtc(e > s ? ref : addDays(ref, 1), e, timeZone);
      utc = ` (${formatUtcClock(a)}–${formatUtcClock(b)} UTC)`;
    }
    when = `${parts.join(" · ")} · ${allDay ? "all day" : `${formatClock(s)}–${formatClock(e)}`}${utc}`;
  }
  return `${label} · ${when}${entry.note ? ` — ${entry.note}` : ""}`;
}

/** Entries still worth showing: not ended (exact) and not past their last date. */
export function activeEntries(entries, timeZone, now = Date.now()) {
  const today = timeZone ? zonedParts(now, timeZone).date : new Date(now).toISOString().slice(0, 10);
  return entries.filter((e) => (isExact(e) ? Date.parse(e.endAt) > now : !e.endDate || e.endDate >= addDays(today, -1)));
}

/* ---------- resolving ---------- */

/** Intervals of every entry occurrence that touches [from, to). */
export function expandEntries(entries, timeZone, from, to) {
  const out = [];
  const firstDay = addDays(zonedParts(from, timeZone).date, -1);
  const lastDay = zonedParts(to, timeZone).date;
  for (const e of entries) {
    if (isExact(e)) {
      const start = Date.parse(e.startAt);
      const end = Date.parse(e.endAt);
      if (end > from && start < to) out.push({ start, end, kind: e.kind, anchor: zonedParts(start, timeZone).date, usual: false, entry: e });
      continue;
    }
    const s = toMinutes(e.startTime);
    const en = toMinutes(e.endTime);
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      if (e.startDate && day < e.startDate) continue;
      if (e.endDate && day > e.endDate) continue;
      if (e.days && !e.days.includes(weekdayOf(day))) continue;
      const start = localToUtc(day, s, timeZone);
      const end = en > s ? localToUtc(day, en, timeZone) : localToUtc(addDays(day, 1), en, timeZone);
      if (end > from && start < to) out.push({ start, end, kind: e.kind, anchor: day, usual: isUsual(e), entry: e });
    }
  }
  return out;
}

/**
 * Default night in every member's own timezone, below anything they recorded: their free windows
 * (and busy/tentative blocks) win over it.
 */
export const DEFAULT_NIGHT = [
  { kind: "tentative", startTime: "22:00", endTime: "24:00" },
  { kind: "busy", startTime: "00:00", endTime: "06:00" },
  { kind: "tentative", startTime: "06:00", endTime: "08:00" },
];
const nightEntries = DEFAULT_NIGHT.map((n) => ({ ...n, days: null, startDate: null, endDate: null, startAt: null, endAt: null }));

/**
 * Status segments over [from, to): [{ start, end, status, night }] with status free | tentative |
 * busy | off (outside their windows) | unknown (nothing recorded). night: the status comes from
 * DEFAULT_NIGHT. Precedence: busy > tentative > free > default night > off/unknown.
 */
export function timeline(entries, timeZone, from, to) {
  const intervals = expandEntries(entries, timeZone, from - DAY, to + DAY);
  const night = expandEntries(nightEntries, timeZone, from - DAY, to + DAY);
  const specificDays = new Set(intervals.filter((i) => i.kind === "free" && !i.usual).map((i) => i.anchor));
  const free = intervals.filter((i) => i.kind === "free" && (i.usual ? !specificDays.has(i.anchor) : true));
  const busy = intervals.filter((i) => i.kind === "busy");
  const tentative = intervals.filter((i) => i.kind === "tentative");
  const hasWindows = entries.some((e) => e.kind === "free");
  const covers = (list, t) => list.some((i) => i.start <= t && t < i.end);
  const at = (t) => {
    if (covers(busy, t)) return ["busy", false];
    if (covers(tentative, t)) return ["tentative", false];
    if (covers(free, t)) return ["free", false];
    const n = night.find((i) => i.start <= t && t < i.end);
    if (n) return [n.kind, true];
    return [hasWindows ? "off" : "unknown", false];
  };
  const cuts = [...new Set([from, to, ...[...intervals, ...night].flatMap((i) => [i.start, i.end]).filter((t) => t > from && t < to)])].sort((a, b) => a - b);
  const segments = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [status, isNight] = at(cuts[i]);
    const last = segments.at(-1);
    if (last && last.status === status && last.night === isNight) last.end = cuts[i + 1];
    else segments.push({ start: cuts[i], end: cuts[i + 1], status, night: isNight });
  }
  return segments;
}

/**
 * One member right now: { status, until, next: { status, at } | null, localNow, timeZone }.
 * until/next are within horizonHours (default 7 days); null means "beyond that".
 */
export function memberStatus(profile, entries, now = Date.now(), horizonHours = 24 * 7) {
  const timeZone = profile?.timezone ?? null;
  if (!timeZone) return { status: "no-timezone", until: null, next: null, timeZone: null, localNow: null };
  const segments = timeline(activeEntries(entries, timeZone, now), timeZone, now, now + horizonHours * 3600_000);
  const current = segments[0] ?? { status: "unknown", end: now, night: false };
  const horizon = now + horizonHours * 3600_000;
  const until = current.end < horizon ? current.end : null;
  // Next time they're likely on: free (or no schedule, outside the night), else a tentative stretch.
  const later = segments.slice(1);
  const nextFree = later.find((s) => s.status === "free" || s.status === "unknown") ?? later.find((s) => s.status === "tentative");
  return {
    status: current.status,
    night: current.night,
    until,
    next: nextFree ? { status: nextFree.status, at: nextFree.start, until: nextFree.end < horizon ? nextFree.end : null } : null,
    timeZone,
    localNow: zonedParts(now, timeZone),
  };
}

/** Everyone: [{ memberId, name, ...memberStatus }] for members of the roster. */
export function gymAvailability({ members, profiles, entries }, now = Date.now(), horizonHours) {
  const byMember = new Map();
  for (const e of entries ?? []) byMember.set(e.memberId, [...(byMember.get(e.memberId) ?? []), e]);
  const profileOf = new Map((profiles ?? []).map((p) => [p.memberId, p]));
  return members.map((m) => ({
    memberId: m.id,
    name: m.name,
    note: profileOf.get(m.id)?.note ?? null,
    hasEntries: (byMember.get(m.id) ?? []).length > 0,
    ...memberStatus(profileOf.get(m.id), byMember.get(m.id) ?? [], now, horizonHours),
  }));
}

/**
 * Event days (24h from the event start) each member can play: Map memberId → day numbers. A day
 * counts if any part of it is free, tentative or without a schedule; the default night on its own
 * doesn't count. Members without a timezone or live entries are left out: nothing is known about
 * them. Empty without an event start.
 */
export function eventAvailability({ profiles, entries }, startAt, now = Date.now(), dayCount = 7) {
  const out = new Map();
  const start = Date.parse(startAt ?? "");
  if (!Number.isFinite(start)) return out;
  for (const { memberId, timezone } of profiles ?? []) {
    if (!timezone) continue;
    const own = activeEntries((entries ?? []).filter((e) => e.memberId === memberId), timezone, now);
    if (!own.length) continue;
    const days = [];
    for (let day = 1; day <= dayCount; day++) {
      const from = start + (day - 1) * DAY;
      if (timeline(own, timezone, from, from + DAY).some((s) => !s.night && s.status !== "busy" && s.status !== "off")) days.push(day);
    }
    out.set(memberId, days);
  }
  return out;
}

/** Normalize rows from the database/context (times "HH:MM[:SS]", days as numbers). */
export function normalizeEntry(row) {
  const time = (t) => (t ? String(t).slice(0, 5) : null);
  return {
    id: row.id ?? null,
    memberId: row.memberId ?? row.member_slug,
    kind: row.kind,
    days: row.days ? row.days.map(Number) : null,
    startDate: row.startDate ?? row.start_date ?? null,
    endDate: row.endDate ?? row.end_date ?? null,
    startTime: time(row.startTime ?? row.start_time),
    endTime: time(row.endTime ?? row.end_time),
    startAt: row.startAt ?? row.start_at ?? null,
    endAt: row.endAt ?? row.end_at ?? null,
    note: row.note ?? null,
    source: row.source ?? null,
  };
}
