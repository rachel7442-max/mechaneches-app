// Automatic backups -> data/backups/. Which ones are kept: see pruneBackups().
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, backend, openSqlite } from './db.js';
import { copySupabaseToSqlite } from './supabase.js';
import { BACKUP_DIR } from './paths.js';
import { checkData, verifyBackup } from './datacheck.js';

const KEEP_NEWEST = 20, KEEP_DAYS = 60;
const KEEP_FOREVER = new Set(['newyear', 'import', 'supabase']); // the only copy of a deleted year / of the data before a big change
const FILE_RE = /^mechaneches-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})-([a-z]+)(-[0-9a-f]+)?\.db$/;

function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/** reason: startup | daily | import | manual | newyear | supabase */
export function makeBackup(reason) {
  let name = `mechaneches-${stamp()}-${reason}.db`;
  if (fs.existsSync(path.join(BACKUP_DIR, name))) {
    name = `mechaneches-${stamp()}-${reason}-${crypto.randomBytes(2).toString('hex')}.db`;
  }
  const target = path.join(BACKUP_DIR, name);
  const part = `${target}.part`; // written under a temporary name, renamed when complete: a half-written file is never a "backup"
  try {
    fs.rmSync(part, { force: true });
    if (backend === 'supabase') copySupabaseToSqlite(part); // a full copy of the online data, as a normal app database file
    else { // a clean, consistent copy even while the app is in use; then the same tables left out as with Supabase
      db.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
      const d = openSqlite(part);
      try { d.exec('PRAGMA journal_mode = DELETE; DELETE FROM sessions; DELETE FROM uploaded_files; VACUUM;'); } finally { d.close(); }
    }
    fs.renameSync(part, target);
  } catch (e) { try { fs.rmSync(part, { force: true }); } catch { /* ignore */ } throw e; }
  pruneBackups();
  return name;
}

export function listBackups() {
  return fs.readdirSync(BACKUP_DIR)
    .filter(f => FILE_RE.test(f))
    .map(f => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { file: f, reason: f.match(FILE_RE)[5], createdAt: st.mtime.toISOString(), size: st.size };
    })
    .sort((a, b) => b.file.slice(12, 31).localeCompare(a.file.slice(12, 31)) || b.createdAt.localeCompare(a.createdAt));
}

/**
 * Kept: "new year", "import" and "supabase" backups forever; the newest 20 of any kind; and the newest backup of each
 * day for the last 60 days. So many restarts in a row can't push the older days (or the old year) out.
 */
function pruneBackups() {
  const list = listBackups(); // newest first
  const cutoff = stamp(new Date(Date.now() - KEEP_DAYS * 86400000)).slice(0, 10);
  const seenDay = new Set();
  list.forEach((b, i) => {
    const day = b.file.slice(12, 22);
    const keep = KEEP_FOREVER.has(b.reason) || i < KEEP_NEWEST || (day >= cutoff && !seenDay.has(day));
    seenDay.add(day);
    if (!keep) try { fs.rmSync(path.join(BACKUP_DIR, b.file)); } catch { /* ignore */ }
  });
  for (const f of fs.readdirSync(BACKUP_DIR)) { // leftovers of a backup that was interrupted
    if (f.endsWith('.part')) try { if (Date.now() - fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs > 3600000) fs.rmSync(path.join(BACKUP_DIR, f)); } catch { /* ignore */ }
  }
}

function hasBackupToday() {
  const today = stamp().slice(0, 10);
  return listBackups().some(b => b.file.startsWith(`mechaneches-${today}`));
}

/** Startup backup + a daily backup (checked every hour, so it also works if the server runs for weeks). */
// + the automatic data check (datacheck.js): every hour, and each scheduled backup is opened and compared with the data.
export function startBackupSchedule(log = console.log) {
  const backup = reason => {
    const file = makeBackup(reason);
    log(`${reason === 'startup' ? 'Startup' : 'Daily'} backup created: ${file}`);
    const v = verifyBackup(path.join(BACKUP_DIR, file));
    if (!v.ok) log(`Backup check FAILED: ${v.note}`);
  };
  const check = () => {
    try {
      const r = checkData();
      if (r.problems.length) log(`Data check FAILED: ${r.problems.map(p => `${p.count} ${p.what}`).join(', ')}`);
    } catch (e) { log(`Data check could not run: ${e.message}`); }
  };
  try { backup('startup'); } catch (e) { log(`Startup backup FAILED: ${e.message}`); }
  check();
  setInterval(() => {
    try { if (!hasBackupToday()) backup('daily'); }
    catch (e) { log(`Daily backup FAILED: ${e.message}`); }
    check();
  }, 60 * 60 * 1000).unref();
}
