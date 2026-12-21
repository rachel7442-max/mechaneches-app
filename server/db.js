// Database. Two modes, same functions for the rest of the app:
//  - "This computer": Node's built-in SQLite, one file data/mechaneches.db (the original setup).
//  - "Supabase": an online PostgreSQL database shared by every office computer. Switched on by putting the
//    connection address in data/supabase.txt (or env MECH_PG_URL). Queries run in a background thread
//    (server/pg-worker.js) and the app waits for each answer, so all/get/run/transaction stay simple.
import { DatabaseSync } from 'node:sqlite';
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import fs from 'node:fs';
import { X509Certificate } from 'node:crypto';
import path from 'node:path';
import { DB_FILE, DATA_DIR, MIGRATIONS_DIR, MIGRATIONS_PG_DIR } from './paths.js';
import { toPg } from './pg-translate.js';
import { HttpError } from './http.js';

export const SUPABASE_FILE = path.join(DATA_DIR, 'supabase.txt');
// Supabase's own certificate (Supabase Root 2021 CA, valid until 2031, downloaded from the dashboard): the app only
// talks to the real Supabase. Without the file the connection is still encrypted but not checked.
const CA_FILE = new URL('./supabase-ca.crt', import.meta.url);
export function pgSsl() {
  try {
    const ca = fs.readFileSync(CA_FILE, 'utf8');
    // After the certificate's end date it would refuse every connection (the whole app offline), so from then on
    // connect encrypted but unchecked until a new file is put in. The Dashboard warns months before (caEndDate).
    if (Date.parse(new X509Certificate(ca).validTo) < Date.now()) return { rejectUnauthorized: false };
    return { ca, rejectUnauthorized: true };
  } catch { return { rejectUnauthorized: false }; }
}

/** End date (YYYY-MM-DD) of the Supabase certificate file, or '' if there is none. */
export function caEndDate() {
  try { return new Date(new X509Certificate(fs.readFileSync(CA_FILE)).validTo).toISOString().slice(0, 10); } catch { return ''; }
}

/** The Supabase address, or '' when the app should use the file on this computer. Worked out once at start. */
let urlOnce = null;
export function supabaseUrl() { return urlOnce ??= readSupabaseUrl(); }
function readSupabaseUrl() {
  if (process.env.MECH_PG_URL) return process.env.MECH_PG_URL.trim();
  // Windows hides file endings, so the file is easily saved as "supabase.txt.txt": that name counts too.
  // (Renaming it to anything else, e.g. supabase-off.txt, switches back to the data on this computer.)
  const names = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter(f => /^supabase\.txt(\.txt)?$/i.test(f)) : [];
  names.sort((a, b) => (b.toLowerCase() === 'supabase.txt') - (a.toLowerCase() === 'supabase.txt'));
  for (const f of names) {
    try {
      // The address may have been split over several lines when pasted: join them.
      const text = fs.readFileSync(path.join(DATA_DIR, f), 'utf8').replace(/\s+/g, '');
      if (/^postgres(ql)?:\/\//.test(text)) return fixPassword(text);
    } catch { /* not readable: try the next */ }
  }
  // A supabase file that holds no address must NOT quietly start an empty database on this computer
  // (work typed there would be stranded): stop with a clear message instead.
  if (names.length) {
    const msg = `data/${names[0]} does not contain the Supabase address (it must start with postgresql://). `
      + 'Fix the file (or delete it to use the data on this computer), then start the app again.';
    try { fs.mkdirSync(path.join(DATA_DIR, 'logs'), { recursive: true }); fs.appendFileSync(path.join(DATA_DIR, 'logs', 'server.log'), `${new Date().toISOString()} STOPPED: ${msg}\n`); } catch { /* ignore */ }
    throw new Error(msg);
  }
  return '';
}
/**
 * Make a pasted address safe: the password may contain characters like @ # / ? that have a meaning in an address
 * (an @ in the password made the app look for a server called "2025"), and may still have the square brackets of
 * Supabase's "[YOUR-PASSWORD]" placeholder around it. The server name is after the LAST @.
 */
function fixPassword(url) {
  const m = /^(postgres(?:ql)?:\/\/)([^:\/]+):(.*)@([^@]+)$/.exec(url);
  if (!m) return url;
  let [, scheme, user, password, rest] = m;
  try { password = decodeURIComponent(password); } catch { /* already plain */ }
  if (password.startsWith('[') && password.endsWith(']')) password = password.slice(1, -1);
  return `${scheme}${user}:${encodeURIComponent(password)}@${rest}`;
}

const PG_URL = supabaseUrl();
export const backend = PG_URL ? 'supabase' : 'sqlite';
export const OFFLINE_MESSAGE = 'The app cannot reach the online database (Supabase). Check that this computer is connected to the internet, '
  + 'then try again. If it still does not work, log in at supabase.com: if the project says "Paused", click "Restore".';

let writes = 0, queries = 0;
/** How many database questions so far (for MECH_DEBUG_SQL timing in the log). */
export const queryCount = () => queries;
/** Goes up by one for every change to the data (used for live updates). */
export const writeCount = () => writes;
const isWrite = sql => !/^\s*(SELECT|WITH|BEGIN|COMMIT|ROLLBACK|PRAGMA|LISTEN)\b/i.test(sql);

// ---------- SQLite (this computer) ----------
export let db = null;
if (backend === 'sqlite') db = openSqlite(DB_FILE);

export function openSqlite(file, opts) {
  const d = new DatabaseSync(file, opts || {});
  if (!opts?.readOnly) {
    d.exec('PRAGMA journal_mode = WAL');      // lets several staff read while one writes
    d.exec('PRAGMA foreign_keys = ON');
    d.exec('PRAGMA busy_timeout = 5000');
  }
  return d;
}

// ---------- Supabase (PostgreSQL) ----------
// Each question carries a number and the answer must carry the same number: a late answer to an earlier question
// (after a timeout) is thrown away instead of being taken as the answer to the next one. After a timeout, or if the
// thread stops, the thread is replaced (its connection closes, so the database drops whatever it was still doing).
const QUERY_MS = 20000, LONG_QUERY_MS = 120000; // normal questions / migrations and copies (multi)
let worker = null, port = null, flag = null, seq = 0, offlineUntil = 0;
function startWorker() {
  const { port1, port2 } = new MessageChannel();
  const sab = new SharedArrayBuffer(4);
  flag = new Int32Array(sab);
  port = port1;
  const w = new Worker(new URL('./pg-worker.js', import.meta.url),
    { workerData: { url: PG_URL, ssl: pgSsl(), flag: sab, port: port2 }, transferList: [port2] });
  w.unref();
  w.on('error', () => {});
  w.on('exit', () => { if (worker === w) worker = null; });
  worker = w;
}
function stopWorker() {
  const w = worker; worker = null;
  try { port?.close(); } catch { /* ignore */ }
  try { w?.terminate(); } catch { /* ignore */ }
}
if (backend === 'supabase') startWorker();

function offline(reason, { fresh = true } = {}) {
  if (fresh) offlineUntil = Date.now() + 5000; // a real failure: for a few seconds answer at once instead of making everyone wait
  const e = new HttpError(503, OFFLINE_MESSAGE); e.reason = reason; return e;
}

// Copies of whole tables (backups, restore, first switch-over) may take long: inside withLongQueries() the wait is 120 s.
let longDepth = 0;
export function withLongQueries(fn) { longDepth++; try { return fn(); } finally { longDepth--; } }

function pg(sql, params, multi = false) {
  queries++;
  if (Date.now() < offlineUntil) throw offline('recently offline', { fresh: false }); // doesn't push the window further
  if (!worker) startWorker();
  const id = ++seq;
  const q = multi ? { text: sql, values: [], multi } : toPg(sql, params); // multi = native SQL (migrations)
  const deadline = Date.now() + (multi || longDepth ? LONG_QUERY_MS : QUERY_MS) + 5000;
  Atomics.store(flag, 0, 0);
  port.postMessage({ ...q, id });
  let msg = null;
  for (;;) {
    for (let m; (m = receiveMessageOnPort(port)); ) if (m.message.id === id) { msg = m.message; break; } // others: late answers
    if (msg) break;
    const left = deadline - Date.now();
    if (left <= 0 || Atomics.wait(flag, 0, 0, left) === 'timed-out' || !worker) {
      stopWorker(); // a fresh thread + connection for the next question
      throw offline('no answer in time');
    }
    Atomics.store(flag, 0, 0); // look again (an answer that arrived meanwhile is still in the port)
  }
  if (msg.error) {
    if (msg.error.offline) throw offline(msg.error.message);
    const e = new Error(`${msg.error.message}${msg.error.detail ? ` (${msg.error.detail})` : ''}\n  SQL: ${q.text.replace(/\s+/g, ' ').slice(0, 400)}`);
    e.code = msg.error.code;
    throw e;
  }
  if (isWrite(sql)) writes++;
  return msg;
}

// ---------- the functions the app uses ----------
export function all(sql, ...params) {
  if (db) queries++;
  if (db) return db.prepare(sql).all(...params);
  return pg(sql, params).rows;
}
export function get(sql, ...params) {
  if (db) queries++;
  if (db) return db.prepare(sql).get(...params);
  return pg(sql, params).rows[0];
}
export function run(sql, ...params) {
  if (db) { const r = db.prepare(sql).run(...params); if (r.changes) writes++; return r; }
  const r = pg(sql, params);
  return { changes: r.rowCount, lastInsertRowid: r.rows.length ? r.rows[r.rows.length - 1].id : undefined };
}
/** Several statements, no parameters (migrations). */
export function exec(sql) {
  if (db) { db.exec(sql); return; }
  pg(sql, [], true);
}

/** Run fn inside a transaction; rolls back on error. Nested calls join the outer transaction. */
let depth = 0;
export const inTransaction = () => depth > 0;
export function transaction(fn) {
  if (depth > 0) { depth++; try { return fn(); } finally { depth--; } }
  exec(db ? 'BEGIN IMMEDIATE' : 'BEGIN');
  depth = 1;
  try {
    const result = fn();
    exec('COMMIT');
    return result;
  } catch (err) {
    try { exec('ROLLBACK'); } catch { /* connection lost: the database undoes it by itself */ }
    throw err;
  } finally {
    depth = 0;
  }
}

/**
 * Migrations: files named NNN_description.sql, run exactly once each (recorded in schema_migrations).
 * SQLite uses server/migrations, Supabase server/migrations-pg. Never edit an applied file.
 */
export function runMigrations(log = console.log) {
  if (db) { applySqliteMigrations(db, log); return; }
  exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
    ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;`);
  const applied = new Set(all('SELECT version FROM schema_migrations').map(r => r.version));
  for (const file of migrationFiles(MIGRATIONS_PG_DIR)) {
    const version = parseInt(file, 10);
    if (applied.has(version)) continue;
    transaction(() => {
      exec(fs.readFileSync(path.join(MIGRATIONS_PG_DIR, file), 'utf8'));
      run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, datetime('now'))", version, file);
    });
    log(`Applied database migration ${file} (Supabase)`);
  }
}

/** Bring any SQLite file (the main one, or a new backup file) up to the current layout. */
export function applySqliteMigrations(d, log = () => {}) {
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const applied = new Set(d.prepare('SELECT version FROM schema_migrations').all().map(r => r.version));
  for (const file of migrationFiles(MIGRATIONS_DIR)) {
    const version = parseInt(file, 10);
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    d.exec('BEGIN IMMEDIATE');
    try {
      d.exec(sql);
      d.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(version, file);
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    log(`Applied database migration ${file}`);
  }
}

const migrationFiles = dir => fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort();

export function closeDb() {
  try { db?.close(); } catch { /* ignore */ }
  try { worker?.terminate(); } catch { /* ignore */ }
}
