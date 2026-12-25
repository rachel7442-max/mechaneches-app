// Supabase helpers: copy the data between a SQLite file and Supabase (first switch-over, backups, restore)
// and keep the free Supabase project awake.
import fs from 'node:fs';
import { all, get, run, exec, transaction, inTransaction, withLongQueries, backend, openSqlite, applySqliteMigrations } from './db.js';
import { DB_FILE } from './paths.js';

// In an order that respects the links between tables (a meeting needs its week, girl, etc. first).
export const TABLES = ['users', 'sessions', 'mechanchos', 'rooms', 'students', 'student_photos', 'availability_templates', 'template_slots',
  'weeks', 'week_slots', 'school_years', 'meetings', 'week_publications', 'notes', 'requests', 'app_settings', 'uploaded_files', 'year_archives', 'change_log'];
const NO_ID = new Set(['sessions', 'app_settings', 'student_photos', 'uploaded_files']);
// Not in the backups: uploaded files (they would make each copy several MB bigger; the office has the originals) and
// login sessions (a backup copied to a USB stick must not hold anyone's live login).
export const NOT_IN_BACKUP = new Set(['uploaded_files', 'sessions']);

const pgColumns = table => all(`SELECT column_name AS name FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = ? ORDER BY ordinal_position`, table).map(r => r.name);

/** Is the Supabase database still empty (no girls, no staff, no weeks)? */
export function supabaseIsEmpty() {
  return !get('SELECT 1 AS x FROM users LIMIT 1') && !get('SELECT 1 AS x FROM students LIMIT 1') && !get('SELECT 1 AS x FROM weeks LIMIT 1');
}

/** Copy everything from a SQLite file into Supabase. replace: empty Supabase first. Returns rows copied per table. */
export function copySqliteToSupabase(file, opts = {}) { return withLongQueries(() => copyUp(file, opts)); }
function copyUp(file, { replace = false } = {}) {
  if (backend !== 'supabase') throw new Error('Supabase is not switched on (data/supabase.txt).');
  const src = openSqlite(file, { readOnly: true });
  const counts = {};
  try {
    transaction(() => {
      // A restore keeps the uploaded files: backups don't hold them, so emptying the table would lose them (Dec 2026).
      const keep = replace ? new Set(['uploaded_files']) : new Set();
      if (replace) exec(`TRUNCATE ${TABLES.filter(t => !keep.has(t)).join(', ')} RESTART IDENTITY CASCADE`);
      else if (!supabaseIsEmpty()) throw new Error('Supabase already has data. Nothing was copied.');
      for (const table of TABLES.filter(t => !keep.has(t))) {
        const srcCols = new Set(src.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
        const cols = pgColumns(table).filter(c => srcCols.has(c));
        const rows = srcCols.size ? src.prepare(`SELECT ${cols.join(', ')} FROM ${table}`).all() : [];
        counts[table] = rows.length;
        const per = Math.max(1, Math.floor(20000 / cols.length));   // many rows per INSERT = far fewer trips to the internet
        for (let i = 0; i < rows.length; i += per) {
          const chunk = rows.slice(i, i + per);
          const values = chunk.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ');
          run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values}${NO_ID.has(table) ? '' : ' RETURNING id'}`,
            ...chunk.flatMap(r => cols.map(c => r[c])));
        }
        if (!NO_ID.has(table)) {
          get(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false) AS x`);
        }
      }
    });
  } finally { src.close(); }
  return counts;
}

/** Write a complete copy of the Supabase data into a new SQLite file (a backup that also works on its own). */
export function copySupabaseToSqlite(target) { return withLongQueries(() => copyDown(target)); }
function copyDown(target) {
  const dst = openSqlite(target);
  try {
    dst.exec('PRAGMA journal_mode = DELETE'); // one self-contained file
    applySqliteMigrations(dst);
    dst.exec('PRAGMA foreign_keys = OFF');
    dst.exec('BEGIN');
    // One snapshot of Supabase for all tables, so a change made by someone during the copy can't half-appear in it.
    const snap = !inTransaction();
    if (snap) exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
    for (const table of TABLES.filter(t => !NOT_IN_BACKUP.has(t))) {
      const dstCols = new Set(dst.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
      const rows = all(`SELECT * FROM ${table}`);
      dst.exec(`DELETE FROM ${table}`);
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]).filter(c => dstCols.has(c));
      const ins = dst.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const r of rows) ins.run(...cols.map(c => r[c]));
    }
    } finally { if (snap) try { exec('COMMIT'); } catch { /* connection lost: nothing to undo, it only read */ } }
    dst.exec('COMMIT');
    dst.exec('PRAGMA foreign_keys = ON');
  } finally { dst.close(); }
}

/**
 * First start with Supabase: if Supabase is empty and this computer has data, copy it up (once).
 * The old file is then renamed, so nobody mistakes it for the live data.
 */
export function uploadLocalDataIfNeeded(log, makeBackup) {
  if (backend !== 'supabase' || !fs.existsSync(DB_FILE) || !supabaseIsEmpty()) return;
  const local = openSqlite(DB_FILE);
  let hasData;
  try {
    local.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    hasData = local.prepare('SELECT (SELECT COUNT(*) FROM users) + (SELECT COUNT(*) FROM students) AS n').get().n > 0;
  } catch { hasData = false; } finally { local.close(); }
  if (!hasData) return;
  log('Supabase is empty: copying the data from this computer to Supabase...');
  const counts = copySqliteToSupabase(DB_FILE);
  log(`Copied to Supabase: ${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', ')}`);
  const stamp = new Date().toISOString().slice(0, 10);
  for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(DB_FILE + ext)) fs.renameSync(DB_FILE + ext, DB_FILE.replace(/\.db$/, `-before-supabase-${stamp}.db${ext}`));
  }
  try { log(`Backup made: ${makeBackup('supabase')}`); } catch (e) { log(`Backup after copying FAILED: ${e.message}`); }
}

/** Touch the database every hour, so Supabase sees activity while any office computer is running the app. */
export function startKeepAwake(log) {
  if (backend !== 'supabase') return;
  const touch = () => {
    try { run("UPDATE keep_awake SET last_seen = datetime('now') WHERE id = 1"); }
    catch (e) { log(`Keep-awake check: ${e.message}`); }
  };
  touch();
  setInterval(touch, 60 * 60 * 1000).unref();
}
