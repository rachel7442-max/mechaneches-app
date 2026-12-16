// Runs in a background thread: holds the one connection to Supabase (PostgreSQL) and runs queries for the
// main thread, which waits for each answer (so the rest of the app can stay simple, like with SQLite).
import { workerData } from 'node:worker_threads';
import pg from 'pg';

pg.types.setTypeParser(20, v => Number(v));     // COUNT(*) etc. come back as numbers, like SQLite
pg.types.setTypeParser(1700, v => Number(v));   // numeric

const { url, ssl, flag: sab, port } = workerData;
const flag = new Int32Array(sab);
let client = null;

async function connect() {
  const c = new pg.Client({ connectionString: url, ssl, connectionTimeoutMillis: 15000 });
  c.on('error', () => { if (client === c) client = null; });   // dropped connection: reconnect on the next query
  await c.connect();
  client = c;
}

const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

function reply(msg) {
  port.postMessage(msg);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
}

port.on('message', async ({ text, values, multi }) => {
  try {
    if (!client) await connect();
    const res = multi ? await client.query(text) : await client.query({ text, values });
    const last = Array.isArray(res) ? res[res.length - 1] : res;
    reply({ rows: last?.rows || [], rowCount: last?.rowCount ?? 0 });
  } catch (e) {
    const offline = !client || CONNECTION_CODES.has(e.code) || /terminat|timeout|Connection|tenant|ENOTFOUND/i.test(e.message);
    if (offline && client) { try { await client.end(); } catch { /* ignore */ } client = null; }
    reply({ error: { message: e.message, code: e.code, detail: e.detail, offline } });
  }
});
