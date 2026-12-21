// Starts a real app server on a throw-away SQLite data folder (never the real data, never Supabase).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mech-test-'));
  const port = 30000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, MECH_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' };
  delete env.MECH_PG_URL;
  delete env.MECH_DEBUG_SQL;
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'server', 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`Server stopped:\n${output}`);
    try { await fetch(base + '/api/auth/status'); break; } catch { /* not listening yet */ }
    if (i > 100) { child.kill(); throw new Error(`Server did not start:\n${output}`); }
    await new Promise(r => setTimeout(r, 100));
  }
  return {
    base, dataDir, client: makeClient(base),
    log: () => output,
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
