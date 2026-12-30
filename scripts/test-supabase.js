// npm run test:supabase - the API tests on a SEPARATE Supabase TEST project (never the school's project).
// Put that project's Session pooler address in data/supabase-test.txt (the data folder never goes to GitHub).
// The test project is EMPTIED at the start of every run (see test/helpers.js for the safety checks).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.join(import.meta.dirname, '..');
const file = path.join(root, 'data', 'supabase-test.txt');
const url = fs.existsSync(file) ? (fs.readFileSync(file, 'utf8').match(/postgres(?:ql)?:\/\/\S+/) || [])[0] : '';
if (!url) {
  console.log('No test project: put the address of a separate Supabase TEST project in data/supabase-test.txt');
  process.exit(1);
}
const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', path.join('test', 'api.test.js')],
  { cwd: root, stdio: 'inherit', env: { ...process.env, MECH_TEST_PG_URL: url.replace(/\[|\]/g, '') } });
process.exit(r.status ?? 1);
