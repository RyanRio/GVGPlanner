// npm run test:sql [-- <part of a name>]
// Runs the SQL tests against the LOCAL Supabase in Docker. Each rolls back what it did. They need a gym with members and a current Gym Battle (docs/REHEARSAL.md).
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
const root = new URL('../', import.meta.url), only = process.argv[2] ?? '';
const files = ['scripts/lib', 'bot/test', 'worker/test'].flatMap((dir) => readdirSync(new URL(dir, root)).filter((f) => f.endsWith('.integration.sql') && f.includes(only)).map((f) => `${dir}/${f}`));
let failed = 0;
for (const file of files) {
  const { status, stderr, error } = spawnSync('docker', ['exec', '-i', 'supabase_db_gvgplanner', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: readFileSync(new URL(file, root)), encoding: 'utf8' });
  if (error) throw error;
  if (status) failed++;
  console.log(status ? `✗ ${file}\n${stderr.trim()}` : `✓ ${file}`);
}
console.log(failed ? `${failed} of ${files.length} failed` : `All ${files.length} passed`);
process.exitCode = !files.length || failed ? 1 : 0;
