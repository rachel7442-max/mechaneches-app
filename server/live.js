// Live updates: when someone changes something, every open screen (on any office computer) reloads its data.
// Browsers keep one connection open to /api/events (Server-Sent Events). With Supabase, the app on each computer
// also tells the others through the database (LISTEN/NOTIFY), so a change on computer A shows on computer B.
import crypto from 'node:crypto';
import pg from 'pg';
import { backend, supabaseUrl, pgSsl, get } from './db.js';
import { clearCache, setHearingOthers } from './cache.js';

const SERVER_ID = crypto.randomBytes(6).toString('hex');
const CHANNEL = 'mech_changes';
const clients = new Set();

function send(res, data) { try { res.write(`data: ${JSON.stringify(data)}\n\n`); } catch { clients.delete(res); } }
const broadcast = data => { for (const res of clients) send(res, data); };

/** GET /api/events: keep the connection open and send a message whenever the data changes. */
export function openEventStream(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  clients.add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
}

let listener = null;
/** Called after a request changed the data. tab = the browser tab that made the change (it already shows it). */
export function dataChanged(tab) {
  const data = { tab: String(tab || '').slice(0, 40) };
  broadcast(data);
  if (backend !== 'supabase') return;
  const payload = JSON.stringify({ ...data, server: SERVER_ID });
  const viaMain = () => {
    try { get('SELECT pg_notify(?, ?) AS x', CHANNEL, payload); }
    catch (e) { logFn?.(`Could not tell the other computers about a change: ${e.message}`); } // they catch up within 2 minutes (cache TTL)
  };
  if (listener) listener.query('SELECT pg_notify($1, $2)', [CHANNEL, payload]).catch(viaMain);
  else viaMain();
}

/** Supabase: listen for changes made on the other office computers. Reconnects by itself. */
let logFn = null;
export function startLiveUpdates(log) {
  logFn = log;
  if (backend !== 'supabase') return;
  let wait = 2000;
  const connect = async () => {
    const c = new pg.Client({ connectionString: supabaseUrl(), ssl: pgSsl(), connectionTimeoutMillis: 15000, keepAlive: true });
    let gone = false;
    const retry = () => {
      if (gone) return; // error, end and the health check can all notice the same lost connection: reconnect once
      gone = true;
      if (listener === c) listener = null;
      setHearingOthers(false); // can't hear the other computers: don't answer screens from memory
      c.removeAllListeners('error'); c.on('error', () => {}); c.end().catch(() => {});
      setTimeout(connect, wait); wait = Math.min(wait * 2, 60000);
    };
    c.on('error', retry);
    c.on('notification', msg => {
      try { const d = JSON.parse(msg.payload); if (d.server !== SERVER_ID) { clearCache(); broadcast({ tab: d.tab }); } } catch { /* ignore */ }
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${CHANNEL}`);
      if (wait > 2000) broadcast({ tab: '' });   // reconnected: we may have missed changes, so refresh the screens
      listener = c; wait = 2000;
      setHearingOthers(true);
      // A connection can die without telling us (e.g. the network dropped it): check it every 30 s, else reconnect -
      // until then screens are not answered from memory (cache.js), so nobody sees old data.
      const health = setInterval(async () => {
        if (listener !== c) { clearInterval(health); return; }
        const ok = await Promise.race([c.query('SELECT 1').then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 10000))]);
        if (!ok && listener === c) { clearInterval(health); retry(); }
      }, 30000);
      health.unref();
      c.on('end', () => { if (listener === c) retry(); });
    } catch (e) {
      if (wait === 2000) log(`Live updates between computers are not connected yet: ${e.message}`);
      retry();
    }
  };
  connect();
}
