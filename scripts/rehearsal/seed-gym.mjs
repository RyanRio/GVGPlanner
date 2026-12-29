// npm run rehearsal:gym [-- --rotations rows.json]
// Fills a LOCAL database with an invented gym of 20 players, two guests and their Discord links, to try a Gym Battle from start to finish
// (docs/REHEARSAL.md). Refuses anything but localhost. Run `npm run seed:auth-local` first. Running it again resets the rosters.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { parseRoster, catalogFromRows, sqlLiteral } from '../lib/roster-import.mjs';
import { CHANNEL, discordId, emailOf, GUESTS, GUILD, OFFICER, PASSWORD, PLAYERS, slugOf } from './people.mjs';

const env = {};
for (const file of ['.env.seed.local', '.env.local']) try {
  for (const line of readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').split(/\r?\n/)) { const m = line.match(/^(\w+)=(.*)$/); if (m) env[m[1]] ??= m[2]; }
} catch { /* reported below */ }
const url = env.SUPABASE_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(url ?? '')) throw new Error('This only fills a local database: SUPABASE_URL in .env.seed.local has to be localhost.');
const db = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const sql = (text) => execFileSync('docker', ['exec', '-i', 'supabase_db_gvgplanner', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: text, encoding: 'utf8', maxBuffer: 1 << 26 }).trim();

const at = process.argv.indexOf('--rotations'), rotations = at < 0 ? [] : JSON.parse(readFileSync(process.argv[at + 1], 'utf8'));
const catalog = catalogFromRows(ok(await db.from('sync_pairs').select('id,display_label,premium_category,image_paths').order('id')));
const wanted = new Set(rotations.flatMap((r) => r.p));
let state = 7;
const random = () => (state = (state * 16807) % 2147483647) / 2147483647;

/** A tracker export: the first players have nearly everything at high levels, the last ones little. */
function roster(rank) {
  const strength = 1 - rank / PLAYERS.length, out = {};
  for (const [id, { imagePaths }] of catalog) {
    if (random() > (wanted.has(id) ? 0.95 - 0.6 * (1 - strength) : 0.25 + 0.5 * strength)) continue;
    const level = Math.min(4, Math.floor(random() * 3) + Math.round(3 * strength)), ex = Math.max(0, imagePaths.findIndex((p) => p.includes('_EX')));
    out[id] = `${level}|${ex}|0|000|${ex && random() < 0.8 ? 1 : 0}|${Math.min(5, level + 1)}`;
  }
  return out;
}

const users = ok(await db.auth.admin.listUsers({ page: 1, perPage: 1000 })).users;
for (const name of [...PLAYERS.slice(0, 3), ...GUESTS]) {
  let user = users.find((u) => u.email === emailOf(name));
  user ??= ok(await db.auth.admin.createUser({ email: emailOf(name), password: PASSWORD, email_confirm: true })).user;
  const id = discordId(name);
  sql(`insert into auth.identities (provider, provider_id, user_id, identity_data, last_sign_in_at, created_at, updated_at) values ('discord', '${id}', '${user.id}', '{"sub":"${id}"}', now(), now(), now()) on conflict do nothing`);
}
const admin = sql(`select p.id from public.profiles p join public.gym_members m on m.profile_id = p.id where p.app_role = 'admin' limit 1`);
if (!admin) throw new Error('No local admin yet: npm run seed:auth-local');
const asAdmin = `select set_config('request.jwt.claim.sub', '${admin}', false);`;
const json = (value) => `${sqlLiteral(JSON.stringify(value))}::jsonb`;
sql([asAdmin, ...PLAYERS.map((name, i) => {
  const payload = roster(i), r = parseRoster(name, payload, catalog);
  return `select public.import_member_roster(${sqlLiteral(r.memberSlug)}, ${sqlLiteral(name)}, ${json(payload)}, ${json(r.importedPairs)}, '[]');`;
}), `insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
  values ('${GUILD}', public.current_gym_id(), '${admin}', array['${CHANNEL}'], array['${OFFICER}'], true) on conflict do nothing;`,
...PLAYERS.map((name) => `select public.link_discord_battle_member('${GUILD}', '${CHANNEL}', '${OFFICER}', '{}', 0, '${discordId(name)}', '${slugOf(name)}');`),
...GUESTS.map((name) => `select public.link_discord_battle_guest('${GUILD}', '${CHANNEL}', '${OFFICER}', '{}', 0, '${discordId(name)}', '${name}');`)].join('\n'));

// The site and the command line tool need a current Gym Battle.
const [battle] = ok(await db.from('gym_challenges').select('id,name').not('datamine', 'is', null).order('created_at', { ascending: false }).limit(1));
if (battle && !ok(await db.from('gym_challenges').select('id').eq('is_current', true)).length) {
  sql(`${asAdmin} select public.set_current_gym_challenge('${battle.id}');`);
  console.log(`${battle.name} is the current Gym Battle now.`);
}

// Rotations for every Gym Battle, as they were read from a database: { line, name, t: tickets, p: pairs, lt: weakness type, steps, b: builds, es: enemy setup }.
const seen = new Set(), rows = rotations.filter((r) => !seen.has(r.line) && seen.add(r.line)).map((r) => ({ circuit: 1, pair_ids: r.p, tickets: r.t, name: r.name, data_version: 'steps-only', reference: { schemaVersion: 2, gvgplanner: {
  enemySetup: r.es ?? {}, steps: r.steps, builds: r.b, tickets: r.t, teamId: null, line: r.line,
  shared: { chain: r.name || r.line.replace(/^shared:/, ''), run: Object.keys(r.es ?? {}).length ? 'next' : 'only', leaderType: r.lt, attackType: r.lt === 'any' ? 'Electric' : r.lt, note: '' } } } }));
if (rows.length) sql(`${asAdmin}
  delete from public.gym_battle_simulations where challenge_id is null and data_version = 'steps-only';
  insert into public.gym_battle_simulations (gym_id, created_by, circuit, pair_ids, tickets, name, data_version, reference)
    select public.current_gym_id(), '${admin}', r.circuit, r.pair_ids, r.tickets, r.name, r.data_version, r.reference
    from jsonb_to_recordset(${json(rows)}) as r(circuit integer, pair_ids text[], tickets integer, name text, data_version text, reference jsonb);
  update public.gym_battle_simulations set created_at = now() - interval '10 days' where challenge_id is null and data_version = 'steps-only';`);
console.log(`${PLAYERS.length} players, ${GUESTS.length} guests, ${rows.length} rotations. Sign in as ${emailOf(PLAYERS[0])} or ${emailOf(GUESTS[0])} with ${PASSWORD}; the admin is in scripts/seed-local-auth.mjs.`);
