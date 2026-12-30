// Mechaneches Meeting Scheduling System - server.
// Serves the React app (dist/) and the JSON API on the school's local network, port 3000.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DIST_DIR, LOG_DIR } from './paths.js';
import { runMigrations, closeDb, backend, writeCount, queryCount, OFFLINE_MESSAGE } from './db.js';
import { startBackupSchedule, makeBackup } from './backup.js';
import { uploadLocalDataIfNeeded, startKeepAwake } from './supabase.js';
import { openEventStream, dataChanged, startLiveUpdates } from './live.js';
import { fillMissingTitles } from './titles.js';
import { Router, HttpError, readBody, sendJson, parseCookies, serveStatic } from './http.js';
import { COOKIE, sessionUser } from './auth.js';
import { cacheable, cached, remember, clearCache } from './cache.js';
import authRoutes from './routes/auth.js';
import dataRoutes, { registerDeletes } from './routes/data.js';
import templateRoutes from './routes/templates.js';
import adminRoutes from './routes/admin.js';
import weekRoutes from './routes/weeks.js';
import yearRoutes from './routes/years.js';
import noteRoutes from './routes/notes.js';
import requestRoutes from './routes/requests.js';
import reportRoutes from './routes/reports.js';
import photoRoutes from './routes/photos.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // all network cards = reachable from office computers

// ---------- logging (console + data/logs/server.log) ----------
const LOG_FILE = path.join(LOG_DIR, 'server.log');
export function log(msg) {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  // local time, always the same layout (the System health box reads it back)
  const line = `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}] ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch { /* logging must never crash the app */ }
}

// ---------- start-up ----------
// With Supabase the database may be unreachable (no internet, project paused): keep trying, and meanwhile
// every screen shows a plain-English message instead of crashing.
let dbReady = false;
function startDatabase() {
  try {
    runMigrations(log);
    uploadLocalDataIfNeeded(log, makeBackup);
    fillMissingTitles(); // e.g. after a restore of an older backup
    dbReady = true;
    log(backend === 'supabase' ? 'Data: Supabase (online, shared by all office computers).' : 'Data: this computer (data/mechaneches.db).');
    startBackupSchedule(log);
    startKeepAwake(log);
    startLiveUpdates(log);
  } catch (e) {
    log(`Database not ready: ${e.reason ? `cannot reach Supabase (${e.reason})` : String(e.message).replace(/\.$/, '')}. Trying again in 30 seconds.`);
    setTimeout(startDatabase, 30000);
  }
}
startDatabase();

const router = new Router();
authRoutes(router);
dataRoutes(router);
registerDeletes(router);
templateRoutes(router);
adminRoutes(router);
weekRoutes(router);
yearRoutes(router);
noteRoutes(router);
requestRoutes(router);
reportRoutes(router);
photoRoutes(router);
router.get('/api/events', () => {}); // live updates (handled above)

// Errors on the screens (browser) are written to server.log too, so Data -> Backups -> System health shows them.
// Logged-in only, short text, at most 30 per 10 minutes (a screen stuck in a loop must not fill the log).
let screenErrors = { since: 0, n: 0 };
router.post('/api/client-error', ({ body, user }) => {
  const now = Date.now();
  if (now - screenErrors.since > 10 * 60 * 1000) screenErrors = { since: now, n: 0 };
  if (++screenErrors.n > 30) return { ok: true };
  const one = (v, max) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, max);
  log(`Screen error (${one(user?.username, 40)}): ${one(body.message, 300)} | ${one(body.where, 200)} | ${one(body.screen, 80)}`);
  return { ok: true };
});

const server = http.createServer((req, res) => {
  // Nothing a browser sends (e.g. a broken address like "/%") may stop the app: any surprise = an error answer.
  handle(req, res).catch(err => {
    log(`ERROR ${req.method} ${req.url}: ${err.stack || err}`);
    if (!res.headersSent) { res.writeHead(err instanceof URIError ? 400 : 500); res.end(); }
  });
});

async function handle(req, res) {
  let url, pathname, writesBefore = null;
  try { url = new URL(req.url, 'http://localhost'); pathname = decodeURIComponent(url.pathname); }
  catch { res.writeHead(400); res.end('Bad request'); return; }
  pathname = url.pathname;

  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    serveStatic(res, DIST_DIR, decodeURIComponent(pathname));
    return;
  }

  const headers = {};
  try {
    const route = router.match(req.method, pathname);
    if (!route) throw new HttpError(404, 'The app was updated but is still running the old version. Please restart the app (close it and start it again), then try again.');

    // Protect against other websites submitting forms to this app.
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'mechaneches') throw new HttpError(403, 'Request blocked.');

    if (!dbReady) throw new HttpError(503, backend === 'supabase' ? OFFLINE_MESSAGE : 'The app is starting. Please try again in a moment.');

    const token = parseCookies(req.headers.cookie)[COOKIE];
    const user = sessionUser(token);
    if (!route.opts.public && !user) throw new HttpError(401, 'Please log in.');

    let body = {};
    if (!route.opts.rawBody && req.method !== 'GET') {
      const buf = await readBody(req, 1024 * 1024);
      if (buf.length) {
        try { body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid request.'); }
      }
    }

    if (pathname === '/api/events') { openEventStream(req, res); return; }

    // Nothing changed since this screen's data was last read: answer from memory (no trip to Supabase).
    const cacheKey = cacheable(req.method, pathname) ? url.pathname + url.search : null;
    const hit = cacheKey && cached(cacheKey);
    if (hit) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(hit);
      return;
    }

    writesBefore = writeCount();
    const queriesBefore = queryCount(), started = Date.now();
    const result = await route.handler({
      req, res, body, user, token, params: route.params, query: url.searchParams,
      setHeader: (k, v) => { headers[k] = v; },
    });
    const changed = writeCount() !== writesBefore;
    if (changed) clearCache(); // before answering, so the next screen load already sees the change
    if (!res.headersSent) {
      const json = JSON.stringify(result ?? { ok: true });
      if (cacheKey && !changed) remember(cacheKey, json);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
      res.end(json);
    }
    if (process.env.MECH_DEBUG_SQL) log(`${req.method} ${pathname}: ${queryCount() - queriesBefore} queries, ${Date.now() - started} ms`);
    // Something was saved: tell the other open screens (logging in/out doesn't count).
    if (changed && !pathname.startsWith('/api/auth/')) dataChanged(req.headers['x-tab-id']);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err instanceof URIError ? 400 : 500;
    if (status === 500) log(`ERROR ${req.method} ${pathname}: ${err.stack || err}`);
    // Something was saved before the error (e.g. the answer's follow-up read failed): screens must not keep the old data.
    if (writesBefore !== null && writeCount() !== writesBefore) {
      clearCache();
      if (!pathname.startsWith('/api/auth/')) dataChanged(req.headers['x-tab-id']);
    }
    if (!res.headersSent) {
      sendJson(res, status, { error: status === 500 ? 'Something went wrong on the server. Please try again.' : err.message, ...(err.details || {}) }, headers);
    }
  }
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    log(`Port ${PORT} is already in use - the app is probably already running. Open http://localhost:${PORT}`);
    process.exit(3);
  }
  log(`Server error: ${err.stack || err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const addrs = Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => `http://${a.address}:${PORT}`);
  log('Mechaneches Meeting Scheduling System is running.');
  log(`  On this computer:      http://localhost:${PORT}`);
  log(`  From office computers: http://${os.hostname()}:${PORT}${addrs.length ? '  or  ' + addrs.join('  or  ') : ''}`);
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) log('WARNING: the app is not built yet. Run "npm run build".');
});

function shutdown() {
  log('Shutting down.');
  server.close();
  closeDb();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
if (process.send) process.on('disconnect', shutdown); // started by scripts/supervisor.js, which has stopped
process.on('uncaughtException', err => { log(`CRASH: ${err.stack || err}`); process.exit(1); });
