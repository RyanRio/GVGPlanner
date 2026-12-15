// Discord Activity Worker (worker/): token exchange, token/guild/role verification, permission pass-through to the
// bot's database functions, and routing. Discord and Supabase are mocked; no network.
//   npm.cmd run test:activity
import assert from "node:assert/strict";
import test from "node:test";
import { clearVerificationCache, handleActivityApi, type ActivityEnv, type FetchLike } from "../../worker/activity-api";
import worker, { isActivityLaunch } from "../../worker/index";

const GUILD = "111111111111111111", CHANNEL = "222222222222222222", USER = "333333333333333333", ROLE = "444444444444444444", APP = "555555555555555555";
const TOKEN = "user-access-token-abc";
const env: ActivityEnv = {
  DISCORD_CLIENT_ID: APP, DISCORD_CLIENT_SECRET: "client-secret-xyz", DISCORD_GUILD_ID: GUILD,
  SUPABASE_URL: "https://example.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "service-key-123",
};

interface Call { url: string; init?: RequestInit }
function mockFetch(overrides: Partial<Record<string, (call: Call) => Response>> = {}) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    for (const [prefix, handler] of Object.entries(overrides)) if (url.startsWith(prefix)) return handler!(call);
    if (url === "https://discord.com/api/v10/oauth2/token") return Response.json({ access_token: TOKEN, expires_in: 604800, scope: "identify guilds.members.read" });
    if (url === "https://discord.com/api/v10/oauth2/@me") {
      const auth = new Headers(init?.headers).get("authorization");
      if (auth !== `Bearer ${TOKEN}`) return new Response("{}", { status: 401 });
      return Response.json({ application: { id: APP }, scopes: ["identify", "guilds.members.read"], user: { id: USER, username: "ryan", global_name: "Ryan" } });
    }
    if (url === `https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`) return Response.json({ roles: [ROLE, "not-a-snowflake"] });
    if (url.startsWith("https://example.supabase.co/rest/v1/rpc/")) return Response.json({ ok: true, rpc: url.split("/").pop(), args: JSON.parse(String(init?.body)) });
    return new Response("unexpected", { status: 599 });
  };
  return { fetch, calls };
}
const deps = (fetch: FetchLike, now = 0) => ({ fetch, now: () => now });
const authed = (path: string, init: RequestInit = {}, headers: Record<string, string> = {}) => new Request(`https://planner.example${path}`, {
  ...init, headers: { authorization: `Bearer ${TOKEN}`, "x-discord-guild": GUILD, "x-discord-channel": CHANNEL, ...headers, ...(init.headers as Record<string, string> ?? {}) },
});

test.beforeEach(() => clearVerificationCache());

test("config exposes only the client id", async () => {
  const res = await handleActivityApi(new Request("https://planner.example/api/activity/config"), env, deps(mockFetch().fetch));
  assert.deepEqual(await res.json(), { clientId: APP });
  const missing = await handleActivityApi(new Request("https://planner.example/api/activity/config"), {}, deps(mockFetch().fetch));
  assert.equal(missing.status, 503);
});

test("token exchange sends the secret to Discord only and returns just the token", async () => {
  const { fetch, calls } = mockFetch();
  const res = await handleActivityApi(new Request("https://planner.example/api/activity/token", { method: "POST", body: JSON.stringify({ code: "abc" }) }), env, deps(fetch));
  assert.equal(res.status, 200);
  const body = await res.json() as Record<string, unknown>;
  assert.equal(body.access_token, TOKEN);
  assert.ok(!JSON.stringify(body).includes("client-secret-xyz"));
  assert.equal(calls.length, 1);
  const form = new URLSearchParams(String(calls[0]!.init?.body));
  assert.equal(form.get("client_secret"), "client-secret-xyz");
  assert.equal(form.get("grant_type"), "authorization_code");
  assert.equal(form.get("code"), "abc");
  const bad = await handleActivityApi(new Request("https://planner.example/api/activity/token", { method: "POST", body: "{}" }), env, deps(fetch));
  assert.equal(bad.status, 400);
  const refused = mockFetch({ "https://discord.com/api/v10/oauth2/token": () => new Response("{}", { status: 400 }) });
  const r = await handleActivityApi(new Request("https://planner.example/api/activity/token", { method: "POST", body: JSON.stringify({ code: "x" }) }), env, deps(refused.fetch));
  assert.equal(r.status, 401);
  assert.match((await r.json() as { error: string }).error, /\(HTTP 400\)/);
  const badClient = mockFetch({ "https://discord.com/api/v10/oauth2/token": () => Response.json({ error: "invalid_client", error_description: "secret details" }, { status: 401 }) });
  const c = await handleActivityApi(new Request("https://planner.example/api/activity/token", { method: "POST", body: JSON.stringify({ code: "x" }) }), env, deps(badClient.fetch));
  const message = (await c.json() as { error: string }).error;
  assert.match(message, /\(invalid_client\)/);
  assert.doesNotMatch(message, /secret details/);
});

test("session: verified user and Discord roles go to the database function, never client claims", async () => {
  const { fetch, calls } = mockFetch();
  const res = await handleActivityApi(authed("/api/activity/session?member=ryan"), env, deps(fetch));
  assert.equal(res.status, 200);
  const body = await res.json() as { user: { id: string }; rpc: string; args: Record<string, unknown> };
  assert.equal(body.user.id, USER);
  assert.equal(body.rpc, "read_discord_activity_context");
  assert.deepEqual(body.args, { p_guild_id: GUILD, p_channel_id: CHANNEL, p_actor_id: USER, p_role_ids: [ROLE], p_permissions: 0, p_member_slug: "ryan" });
  const rpcCall = calls.find((c) => c.url.includes("/rest/v1/rpc/"))!;
  assert.equal(rpcCall.url, "https://example.supabase.co/rest/v1/rpc/read_discord_activity_context");
  const headers = new Headers(rpcCall.init?.headers);
  assert.equal(headers.get("apikey"), "service-key-123");
  // The service key goes to Supabase only.
  for (const c of calls.filter((c) => c.url.startsWith("https://discord.com"))) assert.ok(!JSON.stringify(c.init ?? {}).includes("service-key-123"));
});

test("verification is cached per token for a minute", async () => {
  const { fetch, calls } = mockFetch();
  await handleActivityApi(authed("/api/activity/session"), env, deps(fetch, 0));
  await handleActivityApi(authed("/api/activity/session"), env, deps(fetch, 30_000));
  assert.equal(calls.filter((c) => c.url.endsWith("/oauth2/@me")).length, 1);
  await handleActivityApi(authed("/api/activity/session"), env, deps(fetch, 61_000));
  assert.equal(calls.filter((c) => c.url.endsWith("/oauth2/@me")).length, 2);
});

test("rejects missing/foreign tokens, other guilds, non-members and missing role scope", async () => {
  const { fetch } = mockFetch();
  const noAuth = await handleActivityApi(new Request("https://planner.example/api/activity/session", { headers: { "x-discord-guild": GUILD } }), env, deps(fetch));
  assert.equal(noAuth.status, 401);
  const wrongToken = await handleActivityApi(authed("/api/activity/session", {}, { authorization: "Bearer someone-elses-token" }), env, deps(fetch));
  assert.equal(wrongToken.status, 401);
  const otherGuild = await handleActivityApi(authed("/api/activity/session", {}, { "x-discord-guild": "999999999999999999" }), env, deps(fetch));
  assert.equal(otherGuild.status, 403);
  const otherApp = mockFetch({ "https://discord.com/api/v10/oauth2/@me": () => Response.json({ application: { id: "1" }, scopes: ["identify", "guilds.members.read"], user: { id: USER } }) });
  assert.equal((await handleActivityApi(authed("/api/activity/session"), env, deps(otherApp.fetch))).status, 401);
  const noScope = mockFetch({ "https://discord.com/api/v10/oauth2/@me": () => Response.json({ application: { id: APP }, scopes: ["identify"], user: { id: USER } }) });
  assert.equal((await handleActivityApi(authed("/api/activity/session"), env, deps(noScope.fetch))).status, 401);
  const notMember = mockFetch({ [`https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`]: () => new Response("{}", { status: 404 }) });
  assert.equal((await handleActivityApi(authed("/api/activity/session"), env, deps(notMember.fetch))).status, 403);
  const badMember = await handleActivityApi(authed("/api/activity/session?member=a%20b"), env, deps(fetch));
  assert.equal(badMember.status, 400);
  const badChannel = await handleActivityApi(authed("/api/activity/session", {}, { "x-discord-channel": "general" }), env, deps(fetch));
  assert.equal(badChannel.status, 400);
});

test("saving a build calls the bot's save function; database refusals come back as messages", async () => {
  const { fetch } = mockFetch();
  const build = { id: "b1", memberSlug: "ryan", pairId: "084|0143", gridCellIds: [1, 2] };
  const res = await handleActivityApi(authed("/api/activity/builds", { method: "POST", body: JSON.stringify({ build }) }), env, deps(fetch));
  const body = await res.json() as { rpc: string; args: Record<string, unknown> };
  assert.equal(body.rpc, "save_discord_member_build");
  assert.deepEqual(body.args.p_build, build);
  assert.equal(body.args.p_actor_id, USER);

  const refused = mockFetch({ "https://example.supabase.co/rest/v1/rpc/": () => Response.json({ code: "P0001", message: "You can only change your own builds (officers can change anyone's)" }, { status: 400 }) });
  const r = await handleActivityApi(authed("/api/activity/builds", { method: "POST", body: JSON.stringify({ build }) }), env, deps(refused.fetch));
  assert.equal(r.status, 400);
  assert.match((await r.json() as { error: string }).error, /only change your own/);
  const broken = mockFetch({ "https://example.supabase.co/rest/v1/rpc/": () => Response.json({ code: "42883", message: "function does not exist: secret detail" }, { status: 404 }) });
  const b = await handleActivityApi(authed("/api/activity/builds", { method: "POST", body: JSON.stringify({ build }) }), env, deps(broken.fetch));
  assert.equal(b.status, 502);
  assert.ok(!(await b.text()).includes("secret detail"));
  const noBuild = await handleActivityApi(authed("/api/activity/builds", { method: "POST", body: JSON.stringify({ build: [1] }) }), env, deps(fetch));
  assert.equal(noBuild.status, 400);
});

test("worker entry: assets for the site, the activity page for Discord launches", async () => {
  const seen: string[] = [];
  const workerEnv = { ...env, ASSETS: { fetch: async (r: Request) => { seen.push(new URL(r.url).pathname + new URL(r.url).search); return new Response("asset"); } } };
  await worker.fetch(new Request("https://planner.example/"), workerEnv);
  await worker.fetch(new Request("https://planner.example/?instance_id=i-1&frame_id=f-1&platform=mobile"), workerEnv);
  await worker.fetch(new Request("https://planner.example/teams"), workerEnv);
  assert.deepEqual(seen, ["/", "/activity", "/teams"]);
  assert.equal(isActivityLaunch(new URL("https://x/?instance_id=1")), false);
  const api = await worker.fetch(new Request("https://planner.example/api/activity/nope"), workerEnv);
  assert.equal(api.status, 404);
});
