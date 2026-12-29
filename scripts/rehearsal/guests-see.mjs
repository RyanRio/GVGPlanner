// npm run rehearsal:guests
// Goes through the LOCAL database's web address as somebody who isn't signed in, somebody signed in whom no officer linked, the shared guest login,
// a linked guest and a player. Reads every table and calls every function there is, and lists what of the current Gym Battle's private plan comes back.
// Ends with an error when a guest gets any of it, when an outsider gets anything, or when somebody can change what isn't theirs (docs/ACCESS.md, docs/REHEARSAL.md).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { CHANNEL, emailOf, GUESTS, GUILD, PASSWORD, PLAYERS } from './people.mjs';

const env = Object.fromEntries(['.env.seed.local', '.env.local'].flatMap((f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.match(/^(\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]])));
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(env.SUPABASE_URL ?? '')) throw new Error('This only works on a local database.');
const options = { auth: { persistSession: false, autoRefreshToken: false } }, service = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, options);
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const [battle] = ok(await service.from('gym_challenges').select('id,name,guests_see_plan').eq('is_current', true));
if (!battle) throw new Error('No current Gym Battle.');
const api = await (await fetch(`${env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })).json();
const tables = Object.keys(api.definitions).sort(), keyOf = (t) => Object.entries(api.definitions[t].properties).find(([, p]) => /<pk\/>/.test(p.description ?? ''))?.[0] ?? Object.keys(api.definitions[t].properties)[0];
/** Every function with plausible values: this Gym Battle, somebody on the roster, nothing for the rest. Each is called, so one that lets somebody change something does. */
const functions = Object.entries(api.paths).filter(([path]) => path.startsWith('/rpc/')).map(([path, { post }]) => {
  const { properties = {} } = post.parameters.find((x) => x.in === 'body')?.schema ?? {};
  return [path.slice(5), Object.fromEntries(Object.entries(properties).map(([name, { format, type }]) => [name,
    /challenge/.test(name) && format === 'uuid' ? battle.id : /slug/.test(name) && type === 'string' ? 'teak' : /guild/.test(name) ? GUILD : /channel/.test(name) && type === 'string' ? CHANNEL : /topic/.test(name) ? `gvg:${battle.id}`
      : format === 'uuid' ? randomUUID() : /json/.test(format ?? '') ? {} : type === 'array' ? [] : type === 'integer' || type === 'number' ? 1 : type === 'boolean' ? false : 'x']))];
});
const cells = ok(await service.from('gym_battle_plan_cells').select('attempts,notes').eq('challenge_id', battle.id)), reports = ok(await service.from('gym_battle_reports').select('id,attempt_id,rotation_simulation_id,notes').eq('challenge_id', battle.id));
const lines = new Set(cells.flatMap((c) => c.attempts.map((a) => a.play?.rotation?.replace(/#\d+$/, ''))).filter(Boolean));
const rotations = ok(await service.from('gym_battle_simulations').select('id,line:reference->gvgplanner->>line')).filter((r) => lines.has(r.line) || lines.has(`saved:${r.id}`) || reports.some((x) => x.rotation_simulation_id === r.id));
/** Ids that only somebody who may see the plan should meet, and what they are. */
const secrets = new Map([...cells.flatMap((c) => c.attempts.map((a) => [a.id, 'planned attack'])), ...reports.map((r) => [r.id, 'report']), ...rotations.map((r) => [r.id, 'rotation in use']), ...[...lines].map((l) => [JSON.stringify(l), 'name of a rotation in use']),
  ...[...cells, ...reports, ...ok(await service.from('gym_battle_comments').select('notes:body').eq('challenge_id', battle.id))].filter((x) => x.notes?.length > 5).map((x) => [JSON.stringify(x.notes), 'note'])]);
console.log(`${battle.name}, ${battle.guests_see_plan ? 'shown to guests' : 'private'}: ${secrets.size} things to look for.`);
if (!secrets.size) throw new Error('Nothing is planned or reported in it, so there is nothing to check. Save a plan first.');

// Admins may do everything, so the player is one who isn't.
const admins = new Set(ok(await service.from('profiles').select('id').eq('app_role', 'admin')).map((p) => p.id)), accounts = ok(await service.auth.admin.listUsers({ page: 1, perPage: 1000 })).users;
const player = PLAYERS.find((name) => accounts.some((u) => u.email === emailOf(name) && !admins.has(u.id)));
const stranger = 'stranger@rehearsal.local';
if (!accounts.some((u) => u.email === stranger)) ok(await service.auth.admin.createUser({ email: stranger, password: PASSWORD, email_confirm: true }));
const people = [['somebody not signed in', null], ['somebody signed in whom nobody linked', [stranger, PASSWORD]], ['the shared guest login', ['guest@gvgplanner.local', 'GauntletGuest123!']], [`linked guest ${GUESTS[0]}`, [emailOf(GUESTS[0]), PASSWORD]], [`player ${player}`, [emailOf(player), PASSWORD]]];
let leaks = 0;
/** What an outsider may get: checks of a value they sent, and their own id. */
const HARMLESS = /^(gear_(slots|piece)_valid|valid_catalog_selection|current_profile_id)\(\)$/;
/** Kept by admins and the bot; players and guests only read them, if that. */
const PLAN_TABLES = tables.filter((t) => /^(gym_battle_(plans|plan_cells|reports|report_history|run_evidence|comments)|gym_challenge|gyms$|gym_members$|gym_roster_members|gym_discord|gym_report_reviews|gym_type_pair|member_current|roster_imports|sync_pairs)/.test(t));
const counts = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await service.from(t).select('*', { count: 'exact', head: true })).count])));
for (const [who, login] of people) {
  const client = createClient(env.SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, options), found = new Map(), readable = [];
  if (login) { ok(await client.auth.signInWithPassword({ email: login[0], password: login[1] })); await client.rpc('open_planner_session'); }
  // rotations_hidden_from_me() is what a guest may not see, ids only: row level security asks it.
  const look = (where, { data, error }) => {
    if (error || !data || where === 'rotations_hidden_from_me()' || (Array.isArray(data) && !data.length)) return;
    const text = JSON.stringify(data);
    readable.push(`${where.replace(/^gym_/, '')}${Array.isArray(data) ? ` ${data.length}` : ''}`);
    for (const [id, what] of secrets) if (text.includes(id)) found.set(`${what} in ${where}`, (found.get(`${what} in ${where}`) ?? 0) + 1);
  };
  await Promise.all(tables.map(async (t) => look(t, await client.from(t).select('*').limit(1000))));
  const outsider = who.startsWith('somebody'), before = await counts(), answers = [];
  for (const [name, args] of functions) {
    const { data, error } = await client.rpc(name, args);
    look(`${name}()`, { data, error });
    if (!error) answers.push(name);
  }
  // Tries to change and to delete one row of each table, as somebody else's: nobody but an admin may.
  const changed = [];
  for (const t of PLAN_TABLES) {
    const key = keyOf(t), [row] = ok(await service.from(t).select('*').limit(1));
    if (!row) continue;
    const touched = await client.from(t).update({ [key]: row[key] }).eq(key, row[key]).select(), gone = await client.from(t).delete().eq(key, row[key]).select();
    if (touched.data?.length) changed.push(`change ${t}`);
    if (gone.data?.length) changed.push(`delete ${t}`);
  }
  // The live channel says where members report and what they look at.
  if (login) await client.realtime.setAuth();
  const heard = await new Promise((done) => { const channel = client.channel(`gvg:${battle.id}`, { config: { private: true } }).subscribe((state) => { if (state !== 'CLOSED') done(state === 'SUBSCRIBED'); }); setTimeout(() => done(false), 8000); void channel; });
  await client.realtime.disconnect();
  if (heard && !who.startsWith('player') && (outsider || !battle.guests_see_plan)) { leaks++; console.error(`\n✗ ${who} can listen to the live channel`); }
  // A player may write in the discussion.
  if (who.startsWith('player')) ok(await service.from('gym_battle_comments').delete().match({ challenge_id: battle.id, author_name: 'x', body: 'x' }));
  const after = await counts();
  for (const t of tables) if (after[t] !== before[t]) changed.push(`${t}: ${before[t]} rows, then ${after[t]}`);
  if (outsider) { const got = readable.filter((r) => !HARMLESS.test(r)); if (got.length) { leaks++; console.error(`\n✗ ${who} can read ${got.join(', ')}`); } }
  if (changed.length) { leaks++; console.error(`\n✗ ${who} could change things: ${changed.join(', ')}`); }
  const guest = !who.startsWith('player');
  if (guest && !battle.guests_see_plan) leaks += found.size;
  console.log(`\n${who}\n  reads: ${readable.sort().join(', ') || 'nothing'}\n  answered: ${answers.join(', ') || 'none of the functions'}\n  live channel: ${heard ? 'yes' : 'no'}\n  of the plan: ${[...found].map(([w, n]) => `${n} × ${w}`).join(', ') || 'nothing'}`);
}
if (leaks) { console.error(`\n✗ Somebody gets or changes more than they should.`); process.exitCode = 1; }
