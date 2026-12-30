// Settings -> Backups: "System health" - is everything working? (database, live updates, backups, problems, disk space)
import fs from 'node:fs';
import path from 'node:path';
import { get, backend } from './db.js';
import { isHearingOthers } from './cache.js';
import { listBackups } from './backup.js';
import { checkData, lastDataCheck } from './datacheck.js';
import { DATA_DIR, LOG_DIR } from './paths.js';

const PROBLEM = /\b(ERROR|CRASH|FAILED|STOPPED|Server error|Screen error|Database not ready|not connected)\b/;
const DAYS = 7;

/** When a log line was written: "[2026-12-21 15:04:05] …", "2026-12-21T13:04:05Z STOPPED …", or the old "[12/21/2026, 3:04:05 PM] …". */
function lineTime(line) {
  const iso = /^\[?(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(\.\d+)?(Z)?/.exec(line);
  if (iso) return new Date(`${iso[1]}T${iso[2]}${iso[4] || ''}`).getTime();
  const old = /^\[([^\]]+)\]/.exec(line);
  return old ? Date.parse(old[1]) : NaN;
}

/** Problems written to data/logs/server.log in the last 7 days, newest first. */
export function recentProblems(logDir = LOG_DIR, now = Date.now()) {
  const since = now - DAYS * 24 * 3600 * 1000;
  const out = [];
  for (const name of ['server.log.old', 'server.log']) {
    let text;
    try { text = fs.readFileSync(path.join(logDir, name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!PROBLEM.test(line)) continue;
      const at = lineTime(line);
      if (!(at >= since)) continue;
      out.push({ at: new Date(at).toISOString(), text: line.replace(/^\[[^\]]*\]\s*|^\S+Z\s+/, '').slice(0, 240) });
    }
  }
  return out.reverse();
}

export function systemHealth() {
  const started = Date.now();
  let dbOk = true;
  try { get('SELECT 1 AS ok'); } catch { dbOk = false; }
  const dbMs = Date.now() - started;
  const newest = listBackups()[0] || null;
  let freeBytes = null;
  try { const s = fs.statfsSync(DATA_DIR); freeBytes = s.bavail * s.bsize; } catch { /* not available */ }
  if (dbOk) try { checkData(); } catch { /* shown as not run */ } // "Check again" runs the data check now
  const problems = recentProblems();
  return {
    backend, dbOk, dbMs,
    live: backend === 'supabase' ? isHearingOthers() : null,
    lastBackup: newest ? { file: newest.file, createdAt: newest.createdAt, reason: newest.reason } : null,
    problems: { count: problems.length, recent: problems.slice(0, 8), days: DAYS },
    dataCheck: lastDataCheck(),
    freeBytes,
    uptimeSeconds: Math.round(process.uptime()),
  };
}
