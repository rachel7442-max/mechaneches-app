// Starts a real app server on a throw-away data folder - never the real data.
// Normally a local SQLite file. With MECH_TEST_PG_URL (npm run test:supabase) the server uses a SEPARATE Supabase TEST project,
// which is emptied first. Safety: refused if it is the school's project (data/supabase.txt), and a project that has data is
// only emptied if an earlier test run marked it as a test project (app_settings 'test_project').
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toPg } from '../server/pg-translate.js';

const ROOT = path.join(import.meta.dirname, '..');
export const TEST_PG_URL = process.env.MECH_TEST_PG_URL || '';
const projectOf = url => (String(url).match(/postgres\.([a-z0-9]+)[:@]/i) || [])[1] || '';

async function pgClient() {
  const { default: pg } = await import('pg');
  const ca = path.join(ROOT, 'server', 'supabase-ca.crt');
  const c = new pg.Client({ connectionString: TEST_PG_URL, ssl: fs.existsSync(ca) ? { ca: fs.readFileSync(ca, 'utf8') } : { rejectUnauthorized: false } });
  await c.connect();
  return c;
}

/** Empty the Supabase TEST project (all tables), after the safety checks. */
async function emptyTestProject() {
  const ref = projectOf(TEST_PG_URL);
  if (!ref) throw new Error('MECH_TEST_PG_URL is not a Supabase address (postgresql://postgres.<project>:...).');
  for (const f of ['supabase.txt', 'supabase.txt.txt']) {
    const file = path.join(ROOT, 'data', f);
    if (fs.existsSync(file) && projectOf(fs.readFileSync(file, 'utf8')) === ref) throw new Error('MECH_TEST_PG_URL is the SCHOOL\'s Supabase project. Use a separate test project.');
  }
  const c = await pgClient();
  try {
    const has = (await c.query("SELECT to_regclass('public.app_settings') AS t")).rows[0].t;
    if (has) {
      const mark = (await c.query("SELECT value FROM app_settings WHERE key = 'test_project'")).rows[0];
      if (mark?.value !== 'yes') throw new Error('This Supabase project has data and is not marked as a test project - it will not be emptied.');
    }
    await c.query(`DO $$ DECLARE t record; BEGIN
      FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP EXECUTE 'DROP TABLE IF EXISTS public.' || quote_ident(t.tablename) || ' CASCADE'; END LOOP;
      DROP AGGREGATE IF EXISTS public.sum(boolean); END $$`);
  } finally { await c.end(); }
}

export async function startServer() {
  if (TEST_PG_URL) await emptyTestProject(); // first: it may refuse
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mech-test-'));
  const port = 30000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, MECH_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' };
  delete env.MECH_PG_URL;
  delete env.MECH_DEBUG_SQL;
  if (TEST_PG_URL) env.MECH_PG_URL = TEST_PG_URL;
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'server', 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`Server stopped:\n${output}`);
    try { if ((await fetch(base + '/api/auth/status')).status !== 503) break; } catch { /* not listening yet */ }
    if (i > (TEST_PG_URL ? 600 : 100)) { child.kill(); throw new Error(`Server did not start:\n${output}`); }
    await new Promise(r => setTimeout(r, 100));
  }
  if (TEST_PG_URL) await sqlOnPg("INSERT INTO app_settings (key, value) VALUES ('test_project', 'yes') ON CONFLICT (key) DO NOTHING");
  return {
    base, dataDir, client: makeClient(base),
    log: () => output,
    /** Change the data directly (to make a test situation): SQLite-style SQL, works on both. Returns { rows, id }. */
    async sql(text, ...params) {
      if (TEST_PG_URL) return sqlOnPg(text, ...params);
      const db = new DatabaseSync(path.join(dataDir, 'mechaneches.db'));
      try {
        const st = db.prepare(text);
        if (/^\s*select/i.test(text)) return { rows: st.all(...params) };
        return { rows: [], id: Number(st.run(...params).lastInsertRowid) };
      } finally { db.close(); }
    },
    async stop() {
      child.kill();
      await new Promise(r => (child.exitCode !== null ? r() : child.once('exit', r)));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** fetch with a cookie jar + the CSRF header; returns { status, body, headers } and never throws on 4xx. */
export function makeClient(base) {
  let cookie = '';
  async function call(method, url, body, { raw, csrf = true } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== 'GET') headers['x-requested-with'] = 'mechaneches';
    let payload;
    if (raw) { payload = raw; headers['content-type'] = 'application/octet-stream'; }
    else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
    const res = await fetch(base + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const out = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, body: out, headers: res.headers };
  }
  return {
    get: (u, o) => call('GET', u, undefined, o),
    post: (u, b, o) => call('POST', u, b, o),
    put: (u, b, o) => call('PUT', u, b, o),
    del: (u, o) => call('DELETE', u, undefined, o),
    forgetCookie: () => { cookie = ''; },
  };
}

/** SQL straight on the Supabase test project; afterwards the server is told (as if another computer changed it). */
async function sqlOnPg(text, ...params) {
  const c = await pgClient();
  try {
    const q = toPg(text, params);
    const res = await c.query(q.text, q.values);
    if (!/^\s*select/i.test(text)) {
      await c.query("SELECT pg_notify('mech_changes', $1)", [JSON.stringify({ tab: '', server: 'test' })]);
      await new Promise(r => setTimeout(r, 500)); // the server clears its answer memory
    }
    return { rows: res.rows, id: res.rows[0]?.id };
  } finally { await c.end(); }
}
