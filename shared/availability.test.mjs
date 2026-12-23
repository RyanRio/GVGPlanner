import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEntry,
  describeEntry,
  eventAvailability,
  gymAvailability,
  localToUtc,
  memberStatus,
  normalizeTimeZone,
  parseDateSpec,
  parseDiscordTimestamp,
  parseDuration,
  parseTimeRange,
  timeline,
  timeZoneChoices,
  zonedParts,
} from "./availability.mjs";

const at = (iso) => Date.parse(iso);
const rule = (kind, startTime, endTime, extra = {}) => ({
  kind, startTime, endTime, days: null, startDate: null, endDate: null, startAt: null, endAt: null, note: null, ...extra,
});
const statusAt = (entries, tz, iso) => memberStatus({ timezone: tz }, entries, at(iso)).status;

test("local times convert across daylight saving and half-hour offsets", () => {
  assert.equal(new Date(localToUtc("2026-07-01", 18 * 60, "America/Los_Angeles")).toISOString(), "2026-07-02T01:00:00.000Z");
  assert.equal(new Date(localToUtc("2026-12-01", 18 * 60, "America/Los_Angeles")).toISOString(), "2026-12-02T02:00:00.000Z");
  assert.equal(new Date(localToUtc("2026-12-01", 15 * 60, "Asia/Kolkata")).toISOString(), "2026-12-01T09:30:00.000Z");
  // Sydney observes daylight saving in December (UTC+11); Brisbane doesn't.
  assert.equal(new Date(localToUtc("2026-12-01", 9 * 60, "Australia/Sydney")).toISOString(), "2026-11-30T22:00:00.000Z");
  assert.equal(new Date(localToUtc("2026-12-01", 9 * 60, "Australia/Brisbane")).toISOString(), "2026-11-30T23:00:00.000Z");
  // US spring-forward day: 18:00 is already PDT.
  assert.equal(new Date(localToUtc("2026-03-08", 18 * 60, "America/Los_Angeles")).toISOString(), "2026-03-09T01:00:00.000Z");
  assert.deepEqual(zonedParts(at("2026-12-02T05:00:00Z"), "America/New_York"), { date: "2026-12-02", minutes: 0, seconds: 0, weekday: 3 });
});

test("timezone input: abbreviations follow the place, offsets become Etc zones", () => {
  assert.equal(normalizeTimeZone("EST"), "America/New_York");
  assert.equal(normalizeTimeZone("aedt"), "Australia/Sydney");
  assert.equal(normalizeTimeZone("UTC+8"), "Etc/GMT-8");
  assert.equal(normalizeTimeZone("gmt-3"), "Etc/GMT+3");
  assert.equal(normalizeTimeZone("america/chicago"), "America/Chicago");
  assert.equal(normalizeTimeZone("Not/AZone"), null);
  assert.equal(timeZoneChoices("perth", at("2026-12-02T00:00:00Z"))[0].value, "Australia/Perth");
});

test("parsers handle the phrasings players use", () => {
  assert.deepEqual(parseTimeRange("9-5pm"), [9 * 60, 17 * 60]);
  assert.deepEqual(parseTimeRange("7-11pm"), [19 * 60, 23 * 60]);
  assert.deepEqual(parseTimeRange("7am–11pm"), [7 * 60, 23 * 60]);
  assert.deepEqual(parseTimeRange("21:00 to 22:30"), [21 * 60, 22 * 60 + 30]);
  assert.deepEqual(parseTimeRange("11pm-8am"), [23 * 60, 8 * 60]);
  assert.equal(parseTimeRange("7am"), null);
  assert.equal(parseDuration("2h"), 120);
  assert.equal(parseDuration("1h30m"), 90);
  assert.equal(parseDuration("+90 min"), 90);
  assert.deepEqual(parseDiscordTimestamp("<t:1796353200:F>"), { ms: 1796353200000, timeOnly: false });
  assert.deepEqual(parseDiscordTimestamp("<t:1796184000:T>"), { ms: 1796184000000, timeOnly: true });
  const today = "2026-12-02";
  assert.deepEqual(parseDateSpec("12/4-12/6", today), { startDate: "2026-12-04", endDate: "2026-12-06" });
  assert.deepEqual(parseDateSpec("Dec 4-6", today), { startDate: "2026-12-04", endDate: "2026-12-06" });
  assert.deepEqual(parseDateSpec("December 3", today), { startDate: "2026-12-03", endDate: "2026-12-03" });
  assert.deepEqual(parseDateSpec("4th Dec", today), { startDate: "2026-12-04", endDate: "2026-12-04" });
  assert.deepEqual(parseDateSpec("12/7+", today), { startDate: "2026-12-07", endDate: null });
  assert.deepEqual(parseDateSpec("Dec 7 onward", today), { startDate: "2026-12-07", endDate: null });
  assert.deepEqual(parseDateSpec("tomorrow", today), { startDate: "2026-12-03", endDate: "2026-12-03" });
  assert.deepEqual(parseDateSpec("2026-12-04", today), { startDate: "2026-12-04", endDate: "2026-12-04" });
  assert.deepEqual(parseDateSpec("12/30-1/2", today), { startDate: "2026-12-30", endDate: "2027-01-02" });
  // Early January: "12/30" means the December just past.
  assert.deepEqual(parseDateSpec("12/30", "2027-01-02"), { startDate: "2026-12-30", endDate: "2026-12-30" });
  assert.throws(() => parseDateSpec("someday", today), /Couldn't read the date/);
});

test("buildEntry: convention days, weekly blocks, appointments and timestamps", () => {
  const now = at("2026-12-02T12:00:00Z");
  const ny = { timeZone: "America/New_York", now };
  // Rudy: 12/4–12/6, about 7am–11pm.
  assert.deepEqual(buildEntry({ kind: "busy", date: "12/4-12/6", from: "7am-11pm" }, ny), {
    kind: "busy", days: null, startDate: "2026-12-04", endDate: "2026-12-06", startTime: "07:00", endTime: "23:00", startAt: null, endAt: null, note: null,
  });
  // sunyshore: Saturdays 9–5.
  const sat = buildEntry({ kind: "busy", days: "6", from: "9-5pm" }, { timeZone: "Australia/Sydney", now });
  assert.deepEqual([sat.days, sat.startTime, sat.endTime], [[6], "09:00", "17:00"]);
  // melissa: an exam at 1 PM, default two hours.
  const exam = buildEntry({ kind: "busy", date: "December 3", from: "1:00 pm", note: "exam" }, ny);
  assert.deepEqual([exam.startDate, exam.startTime, exam.endTime, exam.note], ["2026-12-03", "13:00", "15:00", "exam"]);
  // Wally: full Discord timestamps become exact instants.
  const wally = buildEntry({ kind: "free", from: "<t:1796353200:F>", to: "<t:1796396400:F>" }, { timeZone: "Australia/Perth", now });
  assert.deepEqual([wally.startAt, wally.endAt], ["2026-12-04T03:00:00.000Z", "2026-12-04T15:00:00.000Z"]);
  // PSI_Lamb: time-only timestamps are times of day (the end's own date is earlier — ignored).
  const sleep = buildEntry({ kind: "busy", days: "daily", from: "<t:1796184000:T>", to: "<t:1796130000:T>" }, ny);
  assert.deepEqual([sleep.days, sleep.startTime, sleep.endTime], [null, "23:00", "08:00"]);
  // Durations, midnight end, all day.
  assert.equal(buildEntry({ kind: "busy", date: "today", from: "10pm", to: "3h" }, ny).endTime, "01:00");
  assert.equal(buildEntry({ kind: "free", days: "daily", from: "6pm", to: "12am" }, ny).endTime, "24:00");
  assert.deepEqual(Object.values(buildEntry({ kind: "free", date: "12/5", allDay: true }, ny)).slice(3, 6), ["2026-12-05", "00:00", "24:00"]);
  assert.throws(() => buildEntry({ kind: "busy", from: "1pm" }, ny), /Say which days/);
  assert.throws(() => buildEntry({ kind: "busy", date: "today", from: "1pm" }, { now }), /timezone first/);
});

test("default night: midnight–6 busy, 10 PM–midnight and 6–8 tentative, below recorded windows", () => {
  const tz = "America/New_York"; // UTC-5 in December
  assert.equal(statusAt([], tz, "2026-12-02T08:00:00Z"), "busy"); // 3 AM
  assert.equal(statusAt([], tz, "2026-12-02T04:00:00Z"), "tentative"); // 11 PM
  assert.equal(statusAt([], tz, "2026-12-02T12:00:00Z"), "tentative"); // 7 AM
  assert.equal(statusAt([], tz, "2026-12-02T15:00:00Z"), "unknown"); // 10 AM, nothing recorded
  const night = memberStatus({ timezone: tz }, [], at("2026-12-02T08:00:00Z"));
  assert.equal(night.night, true);
  assert.equal(new Date(night.until).toISOString(), "2026-12-02T11:00:00.000Z"); // 6 AM
  // Rudy's 9 PM–11 AM window beats the default night.
  const rudy = [rule("free", "21:00", "11:00")];
  assert.equal(statusAt(rudy, tz, "2026-12-02T08:00:00Z"), "free");
  assert.equal(statusAt(rudy, tz, "2026-12-02T18:00:00Z"), "off"); // 1 PM
});

test("usual windows, busy blocks and tentative blocks", () => {
  const tz = "America/Los_Angeles";
  const ryan = [rule("free", "18:00", "24:00")];
  assert.equal(statusAt(ryan, tz, "2026-12-03T03:00:00Z"), "free"); // 7 PM
  assert.equal(statusAt(ryan, tz, "2026-12-02T20:00:00Z"), "off"); // noon
  const withExam = [...ryan, rule("busy", "18:00", "20:00", { startDate: "2026-12-02", endDate: "2026-12-02" })];
  assert.equal(statusAt(withExam, tz, "2026-12-03T03:00:00Z"), "busy");
  assert.equal(statusAt(withExam, tz, "2026-12-04T03:00:00Z"), "free"); // next day unaffected
  const mekanixx = [rule("free", "05:00", "23:00"), rule("tentative", "09:00", "17:00", { days: [1, 2, 3, 4, 5] })];
  assert.equal(statusAt(mekanixx, "Australia/Sydney", "2026-12-02T00:00:00Z"), "tentative"); // Wed 11 AM
  assert.equal(statusAt(mekanixx, "Australia/Sydney", "2026-12-05T00:00:00Z"), "free"); // Sat 11 AM
});

test("date-specific free windows whitelist their day (Wally)", () => {
  const tz = "Australia/Perth"; // UTC+8
  const wally = [
    rule("free", "08:00", "23:00"),
    { ...rule("free", null, null), startAt: "2026-12-04T03:00:00Z", endAt: "2026-12-04T15:00:00Z" },
    rule("free", "00:00", "24:00", { startDate: "2026-12-05", endDate: "2026-12-05" }),
    rule("free", "04:00", "05:30", { startDate: "2026-12-07" }),
    rule("free", "21:00", "22:30", { startDate: "2026-12-07" }),
  ];
  assert.equal(statusAt(wally, tz, "2026-12-03T02:00:00Z"), "free"); // Dec 3 10 AM: usual window
  assert.equal(statusAt(wally, tz, "2026-12-04T01:00:00Z"), "off"); // Dec 4 9 AM: before his whitelist
  assert.equal(statusAt(wally, tz, "2026-12-04T05:00:00Z"), "free"); // Dec 4 1 PM
  assert.equal(statusAt(wally, tz, "2026-12-04T19:00:00Z"), "free"); // Dec 5 3 AM: whole day
  assert.equal(statusAt(wally, tz, "2026-12-08T02:00:00Z"), "off"); // Dec 8 10 AM: only 90-minute windows
  assert.equal(statusAt(wally, tz, "2026-12-08T13:30:00Z"), "free"); // Dec 8 9:30 PM
  assert.equal(statusAt(wally, tz, "2026-12-07T21:00:00Z"), "free"); // Dec 8 5 AM
});

test("memberStatus reports until/next, and gymAvailability covers the roster", () => {
  const now = at("2026-12-02T20:00:00Z"); // noon in LA
  const s = memberStatus({ timezone: "America/Los_Angeles" }, [rule("free", "18:00", "24:00")], now);
  assert.equal(s.status, "off");
  assert.equal(new Date(s.next.at).toISOString(), "2026-12-03T02:00:00.000Z");
  assert.equal(new Date(s.next.until).toISOString(), "2026-12-03T08:00:00.000Z"); // free until midnight LA (the tentative night edge is below the window)
  const all = gymAvailability(
    {
      members: [{ id: "ryan", name: "Ryan" }, { id: "vortex", name: "Vortex" }],
      profiles: [{ memberId: "ryan", timezone: "America/Los_Angeles" }],
      entries: [{ ...rule("free", "18:00", "24:00"), memberId: "ryan" }, { ...rule("free", "05:00", "22:00"), memberId: "vortex" }],
    },
    now,
  );
  assert.deepEqual(all.map((m) => [m.memberId, m.status, m.hasEntries]), [["ryan", "off", true], ["vortex", "no-timezone", true]]);
});

test("describeEntry shows local and UTC", () => {
  const now = at("2026-12-02T12:00:00Z");
  assert.equal(
    describeEntry(rule("busy", "09:00", "17:00", { days: [1, 2, 3, 4, 5], note: "work" }), "Australia/Sydney", now),
    "Busy · weekdays · 9 AM–5 PM (22:00–06:00 UTC) — work",
  );
  assert.equal(
    describeEntry(rule("busy", "07:00", "23:00", { startDate: "2026-12-04", endDate: "2026-12-06" }), "America/New_York", now),
    "Busy · every day · Dec 4–Dec 6 · 7 AM–11 PM (12:00–04:00 UTC)",
  );
  assert.equal(
    describeEntry({ ...rule("free", null, null), startAt: "2026-12-04T03:00:00Z", endAt: "2026-12-04T15:00:00Z" }, "Australia/Perth", now),
    "Free · Fri Dec 4 11 AM – 11 PM (03:00–15:00 UTC)",
  );
  assert.equal(describeEntry(rule("free", "00:00", "24:00", { startDate: "2026-12-05", endDate: "2026-12-05" }), "Australia/Perth", now), "Free · on Sat Dec 5 · all day");
});

test("timeline merges equal neighbours", () => {
  const tz = "UTC";
  const segs = timeline([rule("free", "08:00", "22:00")], tz, at("2026-12-02T00:00:00Z"), at("2026-12-03T00:00:00Z"));
  assert.deepEqual(segs.map((s) => [new Date(s.start).toISOString().slice(11, 16), s.status, s.night]), [
    ["00:00", "busy", true],
    ["06:00", "tentative", true],
    ["08:00", "free", false],
    ["22:00", "tentative", true],
  ]);
});

test("eventAvailability: event days a member can play, in their timezone", () => {
  // Event days run 06:00–06:00 UTC: 1 AM–1 AM in New York, 5 PM–5 PM in Sydney. Day 1 = Thu Dec 3.
  const start = "2026-12-03T06:00:00Z";
  const now = at("2026-12-02T00:00:00Z");
  const days = (timezone, ...entries) =>
    eventAvailability({ profiles: [{ memberId: "m", timezone }], entries: entries.map((e) => ({ ...e, memberId: "m" })) }, start, now).get("m");
  const allDay = (date) => rule("busy", "00:00", "24:00", { startDate: date, endDate: date });
  assert.deepEqual(days("America/New_York", allDay("2026-12-04")), [1, 3, 4, 5, 6, 7]);
  // The evening before (after the reset) still belongs to event day 2 there.
  assert.deepEqual(days("Australia/Sydney", allDay("2026-12-05")), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(days("America/New_York", rule("free", "18:00", "22:00", { days: [0, 6] })), [3, 4]);
  assert.deepEqual(days("America/New_York", rule("free", "18:00", "22:00", { days: [6] }), rule("tentative", "12:00", "13:00", { days: [1] })), [3, 5]);
  // A busy block over a free window leaves nothing that day.
  assert.deepEqual(days("America/New_York", rule("free", "18:00", "22:00", { days: [0, 6] }), allDay("2026-12-05")), [4]);
  // Nothing known: no entries, only expired ones, or no timezone.
  assert.equal(days("America/New_York"), undefined);
  assert.equal(days("America/New_York", allDay("2026-11-01")), undefined);
  assert.equal(days(null, allDay("2026-12-04")), undefined);
  assert.equal(eventAvailability({ profiles: [], entries: [] }, null).size, 0);
});
