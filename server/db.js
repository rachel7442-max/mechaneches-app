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

/** The Supabase address, or '' when the app should use the file on this computer. */
export function supabaseUrl() {
  if (process.env.MECH_PG_URL) return process.env.MECH_PG_URL.trim();
  try {
    // The address may have been split over several lines when pasted: join them.
    const text = fs.readFileSync(SUPABASE_FILE, 'utf8').replace(/\s+/g, '');
    return /^postgres(ql)?:\/\//.test(text) ? fixPassword(text) : '';
  } catch { return ''; }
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
let worker = null, port = null, flag = null;
if (backend === 'supabase') {
  const { port1, port2 } = new MessageChannel();
  const sab = new SharedArrayBuffer(4);
  flag = new Int32Array(sab);
  port = port1;
  worker = new Worker(new URL('./pg-worker.js', import.meta.url), { workerData: { url: PG_URL, ssl: pgSsl(), flag: sab, port: port2 }, transferList: [port2] });
  worker.unref();
}

function pg(sql, params, multi = false) {
  queries++;
  while (receiveMessageOnPort(port)) { /* drop a late answer from an earlier query that timed out */ }
  const q = multi ? { text: sql, values: [], multi } : toPg(sql, params); // multi = native SQL (migrations)
  Atomics.store(flag, 0, 0);
  port.postMessage(q);
  if (Atomics.wait(flag, 0, 0, 60000) === 'timed-out') throw new HttpError(503, OFFLINE_MESSAGE);
  const msg = receiveMessageOnPort(port)?.message;
  if (!msg) throw new HttpError(503, OFFLINE_MESSAGE);
  if (msg.error) {
    if (msg.error.offline) { const e = new HttpError(503, OFFLINE_MESSAGE); e.reason = msg.error.message; throw e; }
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
