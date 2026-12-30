import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { PRACTICE_PATH, practiceDatamine } from './rehearsal/practice-datamine.mjs';
import { alignLeadersToSlots, latestGymBattlePath, parseGvgDatamine } from './lib/gvg-datamine.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  // Default: the newest Gym Battle file in the pinned datamine commit.
  source: { type: 'string' },
  into: { type: 'string' },
  apply: { type: 'boolean', default: false },
  'gym-id': { type: 'string' },
  output: { type: 'string' },
  // A made-up file for the announced Gym Battle, for a rehearsal on a local database (docs/REHEARSAL.md).
  practice: { type: 'boolean', default: false }
} });
const repo = path.join(root, 'vendor/pokemas-datamine');
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }).trimEnd();
const commit = git('rev-parse', 'HEAD');
const files = git('-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', commit).split('\n');
const real = values.source ?? (values.practice ? files.find((f) => f.endsWith('Pasio Gym Battle No. 5 (Details).txt')) : latestGymBattlePath(files));
if (!real) throw new Error('The practice file is made from No. 5, which this datamine commit does not have.');
const source = values.practice ? PRACTICE_PATH : real;
console.log(`Source: ${source}`);
// Read the pinned Git object, not a possibly edited working-tree file.
const committed = execFileSync('git', ['-C', repo, 'show', `${commit}:${real}`], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
const rawText = values.practice ? practiceDatamine(committed) : committed;
let metadata = parseGvgDatamine(rawText, {
  path: source, commit,
  url: `https://github.com/absolutelypm/pokemas-datamine/blob/${commit}/${source.split('/').map(encodeURIComponent).join('/')}`
});
const output = path.resolve(root, values.output ?? 'exports/gvg-datamine-preview.json');
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(metadata, null, 2) + '\n');
console.log(`${metadata.name}: ${metadata.leaders.length} leaders, ${metadata.rounds.length} rounds. Preview: ${output}`);
console.table(metadata.leaders.map((l) => ({ leader: l.leader_name, type: l.boss_type, weakness: l.weakness_type })));
if (values.apply) {
  for (const filename of ['.env.seed.local', '.env.local']) {
    const file = path.join(root, filename);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([\w]+)\s*=\s*(.*?)\s*$/);
      if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for --apply');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  if (values.practice && !/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(url)) throw new Error('A practice file only goes into a local database.');
  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  let gymId = values['gym-id'];
  if (!gymId) {
    const { data, error } = await client.from('gyms').select('id').limit(2);
    if (error) throw error;
    if (data.length !== 1) throw new Error('Specify --gym-id when the database does not contain exactly one gym');
    gymId = data[0].id;
  }
  let target = values.into;
  if (target === 'auto') {
    // Adopt the hand-made challenge with the same name that has no datamine yet (e.g. a preparation draft).
    const { data: matches, error: findError } = await client.from('gym_challenges')
      .select('id,name,datamine').eq('gym_id', gymId).eq('name', metadata.name);
    if (findError) throw findError;
    const already = matches.find((c) => c.datamine?.source?.path === metadata.source.path);
    const drafts = matches.filter((c) => !c.datamine);
    if (already) { target = undefined; console.log(`${metadata.name} already imported (${already.id}); reimporting in place.`); }
    else if (drafts.length !== 1) throw new Error(`--into auto found ${drafts.length} challenges named "${metadata.name}" without a datamine; pass --into <challenge UUID>`);
    else target = drafts[0].id;
  }
  // Plans are stored by leader slot: keep the slots the challenge already has (a draft's, or an earlier import's).
  const existing = await client.from('gym_challenges').select('id,gym_challenge_leaders(slot_number,weakness_type)')
    .eq('gym_id', gymId).eq(...(target ? ['id', target] as const : ['datamine->source->>path', metadata.source.path] as const));
  if (existing.error) throw existing.error;
  const slots = existing.data[0]?.gym_challenge_leaders;
  if (slots?.length) metadata = alignLeadersToSlots(metadata, slots);
  const { data, error } = target
    ? await client.rpc('adopt_gvg_datamine', { p_gym_id: gymId, p_challenge_id: target, p_metadata: metadata })
    : await client.rpc('import_gvg_datamine', { p_gym_id: gymId, p_metadata: metadata });
  if (error) throw error;
  console.log(`${target ? 'Attached datamine to existing challenge' : 'Imported'} ${metadata.name} (${data}) into ${url}. Current challenge selection preserved.`);
  if (target) console.log('The draft\'s notes stay as they were. If they say its HP or rules are assumed, change them in Challenge Admin.');
} else {
  console.log('Preview only. Use --apply to import (add --into auto to attach to an existing same-named draft); choose it as current in the app when ready.');
}
