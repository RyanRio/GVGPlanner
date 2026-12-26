// /api/activity/* — the Discord Activity's backend (docs/DISCORD-ACTIVITY.md).
//   GET  /api/activity/config            -> { clientId }                       (public)
//   POST /api/activity/token  { code }   -> { access_token, expires_in, scope } (OAuth code exchange; secret stays here)
//   GET  /api/activity/session?member=…  -> read_discord_activity_context      (Bearer token + X-Discord-Guild/Channel)
//   POST /api/activity/builds { build }  -> save_discord_member_build          (same)
//   GET  /api/activity/gear              -> { gearSets, teamGear, teams }      (same; table reads after the context check)
//   POST /api/activity/gear { action }   -> the bot's gear functions: save, default, delete, team (same)
// Every authenticated call: the token must belong to this application (GET /oauth2/@me), the guild must be the
// configured gym guild, and the user's roles come from Discord (GET /users/@me/guilds/{guild}/member, scope
// guilds.members.read) — never from the client. The database functions then apply the bot's exact rules.
// No secret, token or Discord id is ever logged or returned in errors.

import { nameWithGuest } from "../shared/guest-tag.mjs";
export interface ActivityEnv {
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_GUILD_ID?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export interface ActivityDeps { fetch: FetchLike; now: () => number }

const DISCORD_API = "https://discord.com/api/v10";
const SNOWFLAKE = /^[0-9]{17,20}$/;
const VERIFY_TTL_MS = 60_000;

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

function required(env: ActivityEnv, ...names: Array<keyof ActivityEnv>): void {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) throw new HttpError(503, `The activity is not configured (missing ${missing.join(", ")}).`);
}

/* ---------------- Discord ---------------- */

/** Exchange an authorize() code for an access token (client secret never leaves the Worker). */
export async function exchangeCode(code: unknown, env: ActivityEnv, deps: ActivityDeps) {
  required(env, "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET");
  if (typeof code !== "string" || !code || code.length > 200) throw new HttpError(400, "Missing authorization code.");
  const response = await deps.fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID!, client_secret: env.DISCORD_CLIENT_SECRET!, grant_type: "authorization_code", code }).toString(),
  });
  if (!response.ok) {
    // Discord's OAuth error code (invalid_client = wrong client id/secret, invalid_grant = code expired/used or no
    // redirect URI in the portal) is safe to show and is what tells the admin which setting to fix.
    const detail = await response.json().catch(() => null) as { error?: unknown } | null;
    const code = typeof detail?.error === "string" && /^[a-z_]{1,40}$/.test(detail.error) ? detail.error : `HTTP ${response.status}`;
    throw new HttpError(response.status === 400 || response.status === 401 ? 401 : 502, `Discord refused the sign-in (${code}); reopen the activity.`);
  }
  const token = await response.json() as { access_token?: string; expires_in?: number; scope?: string };
  if (!token.access_token) throw new HttpError(502, "Discord returned no access token.");
  return { access_token: token.access_token, expires_in: token.expires_in ?? null, scope: token.scope ?? "" };
}

export interface VerifiedActor {
  user: { id: string; username: string; globalName: string | null };
  roleIds: string[];
}

const verified = new Map<string, { at: number; actor: VerifiedActor }>();
/** For tests. */
export function clearVerificationCache() { verified.clear(); }

async function tokenKey(token: string, guildId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${guildId}:${token}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Who the bearer token belongs to, checked against this application and the gym guild (cached 60 s per token). */
export async function verifyActor(authorization: string | null, guildId: string | null, env: ActivityEnv, deps: ActivityDeps): Promise<VerifiedActor> {
  required(env, "DISCORD_CLIENT_ID", "DISCORD_GUILD_ID");
  const token = /^Bearer ([A-Za-z0-9._~+/=-]{10,200})$/.exec(authorization ?? "")?.[1];
  if (!token) throw new HttpError(401, "Sign in through Discord first.");
  if (!guildId || !SNOWFLAKE.test(guildId)) throw new HttpError(400, "Open the activity from the gym's Discord server.");
  if (guildId !== env.DISCORD_GUILD_ID) throw new HttpError(403, "This activity only works in the gym's Discord server.");
  const key = await tokenKey(token, guildId);
  const hit = verified.get(key);
  if (hit && deps.now() - hit.at < VERIFY_TTL_MS) return hit.actor;

  const auth = { authorization: `Bearer ${token}` };
  const me = await deps.fetch(`${DISCORD_API}/oauth2/@me`, { headers: auth });
  if (me.status === 401) throw new HttpError(401, "Your Discord sign-in expired; reopen the activity.");
  if (!me.ok) throw new HttpError(502, "Discord is unavailable; try again.");
  const info = await me.json() as { application?: { id?: string }; scopes?: string[]; user?: { id?: string; username?: string; global_name?: string | null } };
  if (info.application?.id !== env.DISCORD_CLIENT_ID) throw new HttpError(401, "That sign-in is not for this activity.");
  if (!info.user?.id || !SNOWFLAKE.test(info.user.id)) throw new HttpError(401, "Discord did not identify you.");
  if (!info.scopes?.includes("guilds.members.read")) throw new HttpError(401, "Reopen the activity and allow it to read your server roles.");

  const member = await deps.fetch(`${DISCORD_API}/users/@me/guilds/${guildId}/member`, { headers: auth });
  if (member.status === 404 || member.status === 403) throw new HttpError(403, "You are not a member of the gym's Discord server.");
  if (member.status === 401) throw new HttpError(401, "Your Discord sign-in expired; reopen the activity.");
  if (!member.ok) throw new HttpError(502, "Discord is unavailable; try again.");
  const roles = ((await member.json()) as { roles?: unknown }).roles;
  const actor: VerifiedActor = {
    user: { id: info.user.id, username: info.user.username ?? "", globalName: info.user.global_name ?? null },
    roleIds: Array.isArray(roles) ? roles.filter((r): r is string => typeof r === "string" && SNOWFLAKE.test(r)) : [],
  };
  if (verified.size > 500) verified.clear();
  verified.set(key, { at: deps.now(), actor });
  return actor;
}

/* ---------------- Supabase ---------------- */

/**
 * The bot's actor arguments. Permissions are 0: a guild-member lookup with a user token has no computed
 * permissions, so "Manage Server" officers are not recognised here — officers come from the integration's
 * officer user ids / role ids (docs/DISCORD-ACTIVITY.md).
 */
export function actorArgs(actor: VerifiedActor, guildId: string, channelId: string | null) {
  return { p_guild_id: guildId, p_channel_id: channelId ?? "", p_actor_id: actor.user.id, p_role_ids: actor.roleIds, p_permissions: 0 };
}

export async function rpc(name: string, args: Record<string, unknown>, env: ActivityEnv, deps: ActivityDeps): Promise<unknown> {
  required(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  const key = env.SUPABASE_SERVICE_ROLE_KEY!;
  const response = await deps.fetch(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  // Functions returning void answer 204 with no body.
  if (response.ok) return response.status === 204 ? null : response.json();
  let error: { code?: string; message?: string } = {};
  try { error = await response.json() as typeof error; } catch { /* not JSON */ }
  // Exceptions raised by the planner's functions (P0001, PT409) are user-facing; anything else stays generic.
  if (error.code === "PT409") throw new HttpError(409, error.message ?? "Changed elsewhere; reload.");
  if (error.code === "P0001" && error.message) throw new HttpError(400, error.message);
  if (error.code === "22P02" || error.code === "23514" || error.code === "23503") throw new HttpError(400, "The planner rejected that change.");
  throw new HttpError(502, "Planner request failed.");
}

/** Rows of one table (PostgREST), read with the service role after the actor passed the bot's context check. */
async function rows<T>(path: string, env: ActivityEnv, deps: ActivityDeps): Promise<T[]> {
  required(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  const key = env.SUPABASE_SERVICE_ROLE_KEY!;
  const response = await deps.fetch(`${env.SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/${path}`, { headers: { apikey: key, authorization: `Bearer ${key}` } });
  if (!response.ok) throw new HttpError(502, "Planner request failed.");
  return response.json() as Promise<T[]>;
}

type Slug = { gym_roster_members: { member_slug: string } | null };
/** The gym's gear sets, team gear choices and saved teams: everyone in the gym reads them, as on the website and in /gvg gear. */
async function readGear(guildId: string, env: ActivityEnv, deps: ActivityDeps) {
  const [integration] = await rows<{ gym_id: string }>(`gym_discord_integrations?guild_id=eq.${guildId}&enabled=is.true&select=gym_id`, env, deps);
  if (!integration) throw new HttpError(403, "This Discord server is not connected to a gym.");
  const gym = `gym_id=eq.${encodeURIComponent(integration.gym_id)}`;
  const [sets, choices, teams] = await Promise.all([
    rows<Slug & { id: string; name: string; is_default: boolean; slots: unknown; notes: string; updated_at: string }>(
      `gym_member_gear_sets?${gym}&select=id,name,is_default,slots,notes,updated_at,gym_roster_members(member_slug)&order=name`, env, deps),
    rows<Slug & { team_id: string; gear_set_id: string | null }>(`gym_member_team_gear?${gym}&select=team_id,gear_set_id,gym_roster_members(member_slug)`, env, deps),
    rows<{ id: string; name: string; types: string[] | null; default_gear?: string; guest_name?: string | null; slots: Array<{ pairId: string; alternates?: string[] }> | null }>(
      // select=* so this also works on a database without the default_gear column (migration 20261223120000).
      `gym_team_templates?${gym}&select=*&order=name`, env, deps),
  ]);
  return {
    gearSets: sets.filter((s) => s.gym_roster_members).map((s) => ({ id: s.id, memberSlug: s.gym_roster_members!.member_slug, name: s.name, isDefault: s.is_default,
      slots: s.slots, notes: s.notes, updatedAt: s.updated_at })),
    teamGear: choices.filter((c) => c.gym_roster_members).map((c) => ({ memberSlug: c.gym_roster_members!.member_slug, teamId: c.team_id, gearSetId: c.gear_set_id })),
    teams: teams.map((t) => ({ id: t.id, name: nameWithGuest({ name: t.name, guestName: t.guest_name }), types: t.types ?? [], ...(t.default_gear ? { defaultGear: t.default_gear } : {}), slots: (t.slots ?? []).map((s) => ({ pairId: s.pairId, alternates: s.alternates ?? [] })) })),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (value: unknown, what: string): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw new HttpError(400, `Invalid ${what}.`);
  return value;
};
/** A gear change as the bot function that makes it; the database checks whose gear the actor may change. */
function gearCall(body: Record<string, unknown>): { name: string; args: Record<string, unknown> } {
  switch (body.action) {
    case "save":
      if (!body.set || typeof body.set !== "object" || Array.isArray(body.set)) throw new HttpError(400, "Gear set required.");
      return { name: "save_discord_gear_set", args: { p_set: body.set } };
    case "default":
      return { name: "set_default_discord_gear_set", args: { p_set_id: uuid(body.id, "gear set"), p_default: body.isDefault === true } };
    case "delete":
      return { name: "delete_discord_gear_set", args: { p_set_id: uuid(body.id, "gear set") } };
    case "team": {
      if (typeof body.member !== "string" || !MEMBER_SLUG.test(body.member)) throw new HttpError(400, "Invalid roster player.");
      const named = body.choice === "manual" || body.choice === "default";
      return { name: "set_discord_team_gear", args: { p_member_slug: body.member, p_team_id: uuid(body.teamId, "team"),
        p_choice: named ? body.choice : "set", p_gear_set_id: named ? null : uuid(body.choice, "gear set") } };
    }
    default: throw new HttpError(400, "Unknown gear action.");
  }
}

/* ---------------- Router ---------------- */

const MEMBER_SLUG = /^[A-Za-z0-9_.-]{1,80}$/;

export async function handleActivityApi(request: Request, env: ActivityEnv, deps: ActivityDeps): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/activity/, "").replace(/\/+$/, "") || "/";
  try {
    if (route === "/config" && request.method === "GET") {
      required(env, "DISCORD_CLIENT_ID");
      return json({ clientId: env.DISCORD_CLIENT_ID });
    }
    if (route === "/token" && request.method === "POST") {
      const body = await readJson(request);
      return json(await exchangeCode(body.code, env, deps));
    }
    const guildId = request.headers.get("x-discord-guild");
    const channelId = request.headers.get("x-discord-channel");
    if (channelId && !SNOWFLAKE.test(channelId)) throw new HttpError(400, "Invalid channel.");
    if (route === "/session" && request.method === "GET") {
      const actor = await verifyActor(request.headers.get("authorization"), guildId, env, deps);
      const member = url.searchParams.get("member");
      if (member && !MEMBER_SLUG.test(member)) throw new HttpError(400, "Invalid roster player.");
      const context = await rpc("read_discord_activity_context", { ...actorArgs(actor, guildId!, channelId), p_member_slug: member || null }, env, deps);
      return json({ user: actor.user, ...(context as object) });
    }
    if (route === "/builds" && request.method === "POST") {
      const actor = await verifyActor(request.headers.get("authorization"), guildId, env, deps);
      const body = await readJson(request);
      if (!body.build || typeof body.build !== "object" || Array.isArray(body.build)) throw new HttpError(400, "Build required.");
      return json(await rpc("save_discord_member_build", { ...actorArgs(actor, guildId!, channelId), p_build: body.build }, env, deps));
    }
    if (route === "/gear" && request.method === "GET") {
      const actor = await verifyActor(request.headers.get("authorization"), guildId, env, deps);
      // The context read applies the bot's guild and channel rules; the tables below have none of their own.
      await rpc("read_discord_activity_context", { ...actorArgs(actor, guildId!, channelId), p_member_slug: null }, env, deps);
      return json(await readGear(guildId!, env, deps));
    }
    if (route === "/gear" && request.method === "POST") {
      const actor = await verifyActor(request.headers.get("authorization"), guildId, env, deps);
      const call = gearCall(await readJson(request));
      return json({ result: await rpc(call.name, { ...actorArgs(actor, guildId!, channelId), ...call.args }, env, deps) });
    }
    throw new HttpError(404, "Not found.");
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    return json({ error: "Activity request failed." }, 500);
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 64_000) throw new HttpError(413, "Request too large.");
  try {
    const body = await request.json();
    if (!body || typeof body !== "object") throw new Error();
    return body as Record<string, unknown>;
  } catch { throw new HttpError(400, "Expected a JSON body."); }
}
