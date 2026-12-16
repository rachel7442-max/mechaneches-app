// Automatic backups -> data/backups/. Keeps the newest KEEP files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, backend } from './db.js';
import { copySupabaseToSqlite } from './supabase.js';
import { BACKUP_DIR } from './paths.js';

const KEEP = 60;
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
  if (backend === 'supabase') {
    // A full copy of the online data, saved on this computer as a normal app database file.
    try { copySupabaseToSqlite(target); } catch (e) { try { fs.rmSync(target, { force: true }); } catch { /* ignore */ } throw e; }
  } else {
    // VACUUM INTO writes a clean, consistent copy even while the app is in use.
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  }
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

function pruneBackups() {
  for (const b of listBackups().slice(KEEP)) {
    try { fs.rmSync(path.join(BACKUP_DIR, b.file)); } catch { /* ignore */ }
  }
}

function hasBackupToday() {
  const today = stamp().slice(0, 10);
  return listBackups().some(b => b.file.startsWith(`mechaneches-${today}`));
}

/** Startup backup + a daily backup (checked every hour, so it also works if the server runs for weeks). */
export function startBackupSchedule(log = console.log) {
  try { log(`Startup backup created: ${makeBackup('startup')}`); } catch (e) { log(`Startup backup FAILED: ${e.message}`); }
  setInterval(() => {
    try { if (!hasBackupToday()) log(`Daily backup created: ${makeBackup('daily')}`); }
    catch (e) { log(`Daily backup FAILED: ${e.message}`); }
  }, 60 * 60 * 1000).unref();
}
