// npm run rehearsal:guests
// Signs in to the LOCAL database as an outsider, the shared guest login, a linked guest and a player, reads everything each of them can, and lists
// what of the current Gym Battle's private plan is in it. Ends with an error when a guest gets any (docs/ACCESS.md, docs/REHEARSAL.md).
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { emailOf, GUESTS, PASSWORD, PLAYERS } from './people.mjs';

const env = Object.fromEntries(['.env.seed.local', '.env.local'].flatMap((f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.match(/^(\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]])));
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(env.SUPABASE_URL ?? '')) throw new Error('This only works on a local database.');
const options = { auth: { persistSession: false, autoRefreshToken: false } }, service = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, options);
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const [battle] = ok(await service.from('gym_challenges').select('id,name,guests_see_plan').eq('is_current', true));
if (!battle) throw new Error('No current Gym Battle.');
const tables = Object.keys((await (await fetch(`${env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } })).json()).definitions).filter((t) => /^(gym|member|profiles|roster|sync)/.test(t));
const cells = ok(await service.from('gym_battle_plan_cells').select('attempts,notes').eq('challenge_id', battle.id)), reports = ok(await service.from('gym_battle_reports').select('id,attempt_id,rotation_simulation_id,notes').eq('challenge_id', battle.id));
const lines = new Set(cells.flatMap((c) => c.attempts.map((a) => a.play?.rotation?.replace(/#\d+$/, ''))).filter(Boolean));
const rotations = ok(await service.from('gym_battle_simulations').select('id,line:reference->gvgplanner->>line')).filter((r) => lines.has(r.line) || lines.has(`saved:${r.id}`) || reports.some((x) => x.rotation_simulation_id === r.id));
/** Ids that only somebody who may see the plan should meet, and what they are. */
const secrets = new Map([...cells.flatMap((c) => c.attempts.map((a) => [a.id, 'planned attack'])), ...reports.map((r) => [r.id, 'report']), ...rotations.map((r) => [r.id, 'rotation in use']), ...[...lines].map((l) => [JSON.stringify(l), 'name of a rotation in use'])]);
console.log(`${battle.name}, ${battle.guests_see_plan ? 'shown to guests' : 'private'}: ${secrets.size} things to look for.`);
if (!secrets.size) throw new Error('Nothing is planned or reported in it, so there is nothing to check. Save a plan first.');

const people = [['somebody not signed in', null], ['the shared guest login', ['guest@gvgplanner.local', 'GauntletGuest123!']], [`linked guest ${GUESTS[0]}`, [emailOf(GUESTS[0]), PASSWORD]], [`player ${PLAYERS[1]}`, [emailOf(PLAYERS[1]), PASSWORD]]];
let leaks = 0;
for (const [who, login] of people) {
  const client = createClient(env.SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, options), found = new Map(), readable = [];
  if (login) { ok(await client.auth.signInWithPassword({ email: login[0], password: login[1] })); await client.rpc('open_planner_session'); }
  const look = (where, { data, error }) => {
    if (error || !data || (Array.isArray(data) && !data.length)) return;
    const text = JSON.stringify(data);
    readable.push(`${where.replace(/^gym_/, '')}${Array.isArray(data) ? ` ${data.length}` : ''}`);
    for (const [id, what] of secrets) if (text.includes(id)) found.set(`${what} in ${where}`, (found.get(`${what} in ${where}`) ?? 0) + 1);
  };
  await Promise.all([...tables.map(async (t) => look(t, await client.from(t).select('*').limit(1000))),
    ...[['read_battle_workspace', { p_challenge_id: battle.id }], ['read_guest_snapshot', {}], ['read_guest_rotations', { p_challenge_id: battle.id }]].map(async ([name, args]) => look(`${name}()`, await client.rpc(name, args)))]);
  const guest = !who.startsWith('player');
  if (guest && !battle.guests_see_plan) leaks += found.size;
  console.log(`\n${who}\n  reads: ${readable.sort().join(', ') || 'nothing'}\n  of the plan: ${[...found].map(([w, n]) => `${n} × ${w}`).join(', ') || 'nothing'}`);
}
if (leaks) { console.error(`\n✗ Guests get something of a private plan.`); process.exitCode = 1; }
