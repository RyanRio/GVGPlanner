// /gvg plan ping_online: ping each player when their online window starts, not when the plan is posted.
import { memberStatus } from "../../shared/availability.mjs";
import { availabilityOf } from "./availability.mjs";
import { pingMessage } from "./embeds.mjs";

const DAY = 24 * 3600_000;
/** A ping more than this late (the bot was offline) is dropped rather than sent. */
export const PING_GRACE_MS = 3 * 3600_000;

/** End of an event day (the next ticket reset), or null when the plan has no start. */
export function eventDayEnd(workspace, day) {
  const start = Date.parse(workspace?.plan?.start_at ?? "");
  return Number.isFinite(start) && day ? start + day * DAY : null;
}

/**
 * Who to ping now and who later. Players who are on now (or have no schedule or timezone) are
 * pinged now; the rest at their next online window, if it starts before `deadline` (end of the
 * event day, or 24h without one), otherwise now.
 * @returns {{ now: {memberId: string, reason: string}[], later: {memberId: string, at: number, tentative: boolean}[] }}
 */
export function planPings(context, memberIds, { now = Date.now(), deadline = null } = {}) {
  const { profiles, entries } = availabilityOf(context);
  const cap = deadline ?? now + DAY;
  const result = { now: [], later: [] };
  for (const memberId of memberIds) {
    const profile = profiles.find((p) => p.memberId === memberId);
    const s = memberStatus(profile, entries.filter((e) => e.memberId === memberId), now);
    if (s.status === "no-timezone") result.now.push({ memberId, reason: "no timezone" });
    else if (s.status === "free" || s.status === "unknown") result.now.push({ memberId, reason: "on now" });
    else if (s.next && s.next.at < cap && cap > now) result.later.push({ memberId, at: s.next.at, tentative: s.next.status === "tentative" });
    else result.now.push({ memberId, reason: "not on before the day ends" });
  }
  return result;
}

/**
 * Deliver pings that are due. `send(channelId, message)` posts to Discord; `components(channelId)` are buttons to add. Returns what
 * happened.
 */
export async function deliverDuePings(backend, send, now = Date.now(), { components = () => [] } = {}) {
  const due = await backend.duePings(new Date(now).toISOString());
  const done = [];
  // If reports can't be checked, send anyway: an extra ping beats a missing one.
  const reportedOrNull = (ids) =>
    backend.reportedAttempts(ids).catch((err) => {
      console.warn(`Scheduled pings: couldn't check reports, sending anyway. ${err?.message ?? ""}`);
      return null;
    });
  for (const ping of due) {
    if (!(await backend.claimPing(ping.id))) continue;
    let status = "sent";
    let error = null;
    try {
      if (now - Date.parse(ping.due_at) > PING_GRACE_MS) status = "expired";
      else if (ping.attempt_ids?.length && (await reportedOrNull(ping.attempt_ids))?.length >= ping.attempt_ids.length) status = "skipped";
      else {
        const rows = components(ping.channel_id);
        await send(ping.channel_id, { ...pingMessage(ping.content), ...(rows.length ? { components: rows } : {}), allowedMentions: { parse: [], users: [ping.discord_user_id] } });
      }
    } catch (err) {
      status = "failed";
      error = err?.message ?? String(err);
    }
    await backend.finishPing(ping.id, status);
    done.push({ id: ping.id, member: ping.member_slug, status, ...(error ? { error } : {}) });
  }
  return done;
}
