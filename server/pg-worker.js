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
  // keepAlive: a dropped connection is noticed. A question that runs too long is stopped by the main thread, which
  // replaces this whole thread: the connection closes and Supabase drops the question (no SET statement_timeout here -
  // a SET inside a failed transaction is refused and then the ROLLBACK never ran).
  const c = new pg.Client({ connectionString: url, ssl, connectionTimeoutMillis: 15000, keepAlive: true });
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

port.on('message', async ({ id, text, values, multi }) => {
  try {
    if (!client) await connect();
    const res = multi ? await client.query(text) : await client.query({ text, values });
    const last = Array.isArray(res) ? res[res.length - 1] : res;
    reply({ id, rows: last?.rows || [], rowCount: last?.rowCount ?? 0 });
  } catch (e) {
    const offline = !client || CONNECTION_CODES.has(e.code) || e.code === '57014' // 57014 = stopped by statement_timeout
      || /terminat|timeout|Connection|tenant|ENOTFOUND/i.test(e.message);
    if (offline && client) { try { await client.end(); } catch { /* ignore */ } client = null; }
    reply({ id, error: { message: e.message, code: e.code, detail: e.detail, offline } });
  }
});
