// Import / export, backups, dashboard.
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { BACKUP_DIR } from '../paths.js';
import { get, backend, caEndDate } from '../db.js';
import { markYearEndDownloaded, listYears } from '../years.js';
import { keepFile } from '../files.js';
import { bad, HttpError, readBody, sendFile } from '../http.js';
import { parseWorkbook, buildPlan, applyPlan, publicPlan } from '../excel/importer.js';
import { buildExport } from '../excel/exporter.js';
import { makeBackup, listBackups } from '../backup.js';
import { systemHealth } from '../health.js';
import { dataWarning, dataCheckDetails, fixData, checkData, verifyBackup } from '../datacheck.js';
import { sundayOf, addDays, today } from '../dates.js';
import { weekSummariesFrom } from '../scheduling.js';

// Uploaded files waiting for "Confirm" (kept in memory for 30 minutes).
const pending = new Map();
const PENDING_MS = 30 * 60 * 1000;
function cleanupPending() {
  for (const [k, v] of pending) if (Date.now() - v.at > PENDING_MS) pending.delete(k);
}

function importOptions(body = {}) {
  return {
    markMissingInactive: !!body.markMissingInactive,
    importTemplates: body.importTemplates !== false,
    importHistory: body.importHistory !== false,
    templateNames: body.templateNames && typeof body.templateNames === 'object' ? body.templateNames : {},
  };
}

function weekInfo() {
  const thisStart = sundayOf(today());
  const both = weekSummariesFrom(thisStart);
  const pick = start => both.find(w => w.weekStart === start) || null;
  return { today: today(), thisWeekStart: thisStart, thisWeek: pick(thisStart), nextWeekStart: addDays(thisStart, 7), nextWeek: pick(addDays(thisStart, 7)) };
}

/** Supabase: the outside keep-awake ping (cron-job.org) last came more than 3 days ago -> its date, else null.
 *  Never pinged yet = not set up = no warning. */
function keepAwakeLate() {
  if (backend !== 'supabase') return null;
  try {
    const t = get('SELECT outside_ping AS t FROM keep_awake WHERE id = 1')?.t;
    if (!t) return null;
    return Date.now() - Date.parse(t.replace(' ', 'T') + 'Z') > 3 * 24 * 3600 * 1000 ? t.slice(0, 10) : null;
  } catch { return null; }
}

/** Supabase: the certificate file ends within 6 months (or already ended) -> its end date, else null. */
function certEnding() {
  if (backend !== 'supabase') return null;
  const end = caEndDate();
  return end && end <= addDays(today(), 183) ? end : null;
}

export default function register(r) {
  r.get('/api/dashboard', () => { try { checkData(); } catch { /* shown as "could not run" */ } return {
    // all the counts in one question to the database
    ...get(`SELECT
      (SELECT COUNT(*) FROM students WHERE active = 1) AS "activeStudents",
      (SELECT COUNT(*) FROM students WHERE active = 0) AS "inactiveStudents",
      (SELECT COUNT(*) FROM students WHERE active = 1 AND mechaneches_id IS NULL) AS "studentsWithoutMechaneches",
      (SELECT COUNT(*) FROM mechanchos WHERE active = 1) AS "activeMechanchos",
      (SELECT COUNT(*) FROM rooms WHERE active = 1) AS "activeRooms",
      (SELECT COUNT(*) FROM availability_templates) AS templates,
      (SELECT COUNT(*) FROM template_slots) AS "templateSlots"`),
    lastBackup: listBackups()[0] || null,
    keepAwakeLate: keepAwakeLate(),
    certEnding: certEnding(),
    dataWarning: dataWarning(),
    ...weekInfo(),
  }; });

  // Step 1: upload the file -> preview of what would change. Nothing is saved yet.
  r.post('/api/import/preview', async ({ req, query }) => {
    cleanupPending();
    const buffer = await readBody(req, 25 * 1024 * 1024);
    if (!buffer.length) throw bad('The file is empty.');
    const parsed = await parseWorkbook(buffer);
    const token = crypto.randomBytes(16).toString('hex');
    pending.set(token, { parsed, buffer, at: Date.now(), fileName: String(query.get('name') || 'file.xlsx') });
    const options = importOptions({});
    return { token, fileName: pending.get(token).fileName, sheetsUsed: parsed.sheetsUsed, plan: publicPlan(buildPlan(parsed, options)) };
  }, { rawBody: true });

  // Re-calculate the preview when the user changes an option.
  r.post('/api/import/replan', ({ body }) => {
    const p = pending.get(body.token);
    if (!p) throw new HttpError(410, 'This preview has expired. Please choose the file again.');
    return { plan: publicPlan(buildPlan(p.parsed, importOptions(body))) };
  });

  // Step 2: confirm -> back up the database, then apply all changes in one transaction.
  r.post('/api/import/confirm', ({ body, user }) => {
    const p = pending.get(body.token);
    if (!p) throw new HttpError(410, 'This preview has expired. Please choose the file again.');
    const options = importOptions(body);
    const backup = makeBackup('import');
    const plan = buildPlan(p.parsed, options); // fresh plan in case data changed since the preview
    const result = applyPlan(p.parsed, plan, options);
    pending.delete(body.token);
    if (p.parsed.students?.rows.length) keepFile('students', p.fileName, p.buffer, user);
    return { result, backup };
  });

  r.get('/api/export/:what', async ({ params, query, res }) => {
    const label = { students: 'Students', mechanchos: 'Mechanchos', rooms: 'Rooms', templates: 'Weekly Templates',
      meetings: 'Past Meetings', all: 'Meeting System All Data', archive: 'All Data' }[params.what];
    if (!label) throw bad('Unknown export.');
    // Past meetings of an archived school year: ?from=YYYY-MM-DD&to=YYYY-MM-DD&name=2026-2027
    const iso = v => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const from = iso(query.get('from')), to = iso(query.get('to'));
    // archive = this school year's "All Data" (step 1 of the new-year wizard; a new year can only start after it)
    const yearName = params.what === 'archive' ? listYears()[0].name : (query.get('name') || '').replace(/[^0-9-]/g, '');
    const buffer = await buildExport(params.what, { from, to, yearName });
    if (params.what === 'archive') markYearEndDownloaded();
    sendFile(res, buffer, `Mechaneches ${label} ${yearName || today()}.xlsx`);
  });

  // The address other office computers use ("localhost" only works on this computer itself).
  r.get('/api/server-info', () => {
    const host = process.env.HOST || '0.0.0.0';
    if (/^(127\.|localhost$|::1$)/.test(host)) return { localOnly: true }; // started for this computer only: no address to give out
    const port = Number(process.env.PORT) || 3000;
    const ips = Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
    return { name: `http://${os.hostname().replace(/\.local$/, '')}:${port}`, numbers: ips.map(ip => `http://${ip}:${port}`) };
  });

  r.get('/api/health', () => systemHealth());
  // Data check (Data -> Backups): the records behind each problem, and the safe fixes (a backup is made first)
  r.get('/api/data-check', () => dataCheckDetails());
  r.post('/api/data-check/fix', ({ body }) => {
    const ids = Array.isArray(body.ids) ? body.ids : [];
    if (!ids.length) throw bad('Nothing was chosen.');
    const backup = makeBackup('fix');
    let fixed;
    try { fixed = fixData(String(body.key || ''), ids); } catch (e) { throw bad(e.message); }
    return { fixed, backup, ...dataCheckDetails() };
  });
  r.get('/api/backups', () => ({ backups: listBackups(), backend }));
  r.post('/api/backups', () => {
    const file = makeBackup('manual');
    verifyBackup(path.join(BACKUP_DIR, file)); // "Back up now" also clears an old backup warning
    return { file, backups: listBackups(), backend };
  });
}
