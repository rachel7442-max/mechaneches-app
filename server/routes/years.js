// Starting a new school year:
//  - the new students file is imported (new girls added, returning girls updated by name),
//  - girls NOT in the file are deleted (their archived meetings keep their name - snapshots),
//  - all weeks and meetings before the new start date are DELETED (user decision, Dec 2026: the office downloads the
//    Meeting Tracker Excel first, in step 1 of the wizard; the 'newyear' backup still has everything),
//  - all notes are deleted too (USER, Dec 2026: "everything else from the past year should be deleted"),
//  - FIRST the whole year is saved as one Excel ("Mechaneches All Data 2026-2027", table year_archives) that can be
//    downloaded on the Data page,
//  - weekly templates, rooms, Mechanchos and office users are kept.
import crypto from 'node:crypto';
import { all, get, run, transaction } from '../db.js';
import { bad, HttpError, readBody, notFound, sendFile } from '../http.js';
import { keepFile } from '../files.js';
import { buildExport } from '../excel/exporter.js';
import { clean } from '../util.js';
import { isIsoDate, sundayOf, today } from '../dates.js';
import { currentYearStart, yearLabel, listYears, yearEndDownloadedRecently } from '../years.js';
import { parseWorkbook, buildPlan, applyPlan, publicPlan, fullKey } from '../excel/importer.js';
import { makeBackup } from '../backup.js';

const pending = new Map();
const OPTIONS = { importTemplates: false, importHistory: false, markMissingInactive: false, templateNames: {} };

function preview(parsed, start) {
  const plan = buildPlan(parsed, OPTIONS);
  const inFile = new Set(parsed.students.rows.map(r => fullKey(r.first, r.last)));
  const toDelete = all('SELECT id, first_name, last_name, class_name, active FROM students ORDER BY last_name, first_name, id')
    .filter(s => !inFile.has(fullKey(s.first_name, s.last_name)));
  const archive = get(`SELECT COUNT(*) AS meetings, COUNT(DISTINCT week_id) AS weeks, MIN(meeting_date) AS f, MAX(meeting_date) AS l
    FROM meetings WHERE meeting_date < ?`, start);
  return {
    plan, toDelete,
    archive: { ...archive, yearName: archive.f ? yearLabel(archive.f) : '' },
    keep: {
      templates: get('SELECT COUNT(*) AS n FROM availability_templates').n,
      templateSlots: get('SELECT COUNT(*) AS n FROM template_slots').n,
      rooms: get('SELECT COUNT(*) AS n FROM rooms WHERE active = 1').n,
      mechanchos: get('SELECT COUNT(*) AS n FROM mechanchos WHERE active = 1').n,
      users: get('SELECT COUNT(*) AS n FROM users WHERE active = 1').n,
    },
  };
}

function checkStart(raw) {
  if (!isIsoDate(raw)) throw bad('Please choose the first day of the new school year.');
  const start = sundayOf(raw);
  const ys = currentYearStart();
  if (start <= ys) throw bad(`The new school year must start after the current one (which started ${ys}).`);
  return start;
}

export default function register(r) {
  // Finished school years (Data page): the Excel saved when the next year started.
  r.get('/api/year-archives', () => ({
    archives: all('SELECT id, name, file_name AS fileName, size, created_at AS createdAt, created_by AS createdBy FROM year_archives ORDER BY id DESC'),
  }));
  r.get('/api/year-archives/:id', ({ params, res }) => {
    const a = get('SELECT file_name, data FROM year_archives WHERE id = ?', Number(params.id));
    if (!a) throw notFound('This file no longer exists.');
    sendFile(res, Buffer.from(a.data, 'base64'), a.file_name);
  });

  r.get('/api/years', () => {
    const suggested = sundayOf(today());
    return { years: listYears(), currentStart: currentYearStart(), suggestedStart: suggested, suggestedName: yearLabel(suggested) };
  });

  r.post('/api/years/preview', async ({ req, query }) => {
    const start = checkStart(query.get('start'));
    const buffer = await readBody(req, 25 * 1024 * 1024);
    if (!buffer.length) throw bad('The file is empty.');
    const parsed = await parseWorkbook(buffer);
    if (!parsed.students?.rows.length) {
      throw bad('This file has no list of students. The first row needs the titles "Name", "Mechaneches" and "Class" (or a "DATA TAB" sheet).');
    }
    for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60 * 1000) pending.delete(k);
    const token = crypto.randomBytes(16).toString('hex');
    pending.set(token, { parsed, start, at: Date.now(), buffer, fileName: String(query.get('name') || 'girls.xlsx') });
    const p = preview(parsed, start);
    return {
      token, start, suggestedName: yearLabel(start), fileName: String(query.get('name') || ''),
      sheetsUsed: parsed.sheetsUsed, plan: publicPlan(p.plan), archive: p.archive, keep: p.keep,
      toDelete: p.toDelete.map(s => ({ name: `${s.first_name} ${s.last_name}`, className: s.class_name, active: s.active })),
    };
  }, { rawBody: true });

  r.post('/api/years/confirm', async ({ body, user }) => {
    const p = pending.get(body.token);
    if (!p) throw new HttpError(410, 'This preview has expired. Please choose the file again.');
    const start = checkStart(p.start);
    if (!yearEndDownloadedRecently()) throw bad("Please download this year's meetings (step 1) before starting the new school year.");
    const name = clean(body.name) || yearLabel(start);
    const backup = makeBackup('newyear');
    const oldYear = listYears()[0].name;   // the year that is ending
    const archive = await buildExport('archive', { yearName: oldYear });
    const result = transaction(() => {
      run('INSERT INTO year_archives (name, file_name, data, size, created_by) VALUES (?, ?, ?, ?, ?)',
        oldYear, `Mechaneches All Data ${oldYear}.xlsx`, archive.toString('base64'), archive.length, user?.displayName || user?.username || '');
      const notesDeleted = run('DELETE FROM notes').changes;
      run('DELETE FROM requests'); // requests too (USER, Dec 2026: everything else from the past year is deleted)
      const fresh = preview(p.parsed, start); // re-check against the data as it is now
      run('INSERT INTO school_years (name, start_date) VALUES (?, ?)', name, start);
      const imported = applyPlan(p.parsed, fresh.plan, OPTIONS);
      const old = 'SELECT id FROM weeks WHERE week_start < ?';
      const meetingsDeleted = run(`DELETE FROM meetings WHERE meeting_date < ? OR week_id IN (${old})`, start, start).changes;
      run(`DELETE FROM week_publications WHERE week_id IN (${old})`, start);
      run(`DELETE FROM change_log WHERE week_id IN (${old}) OR meeting_date < ?`, start, start);
      run(`DELETE FROM week_slots WHERE week_id IN (${old})`, start);
      const weeksDeleted = run('DELETE FROM weeks WHERE week_start < ?', start).changes;
      for (const s of fresh.toDelete) run('DELETE FROM students WHERE id = ?', s.id);
      return { ...imported, studentsDeleted: fresh.toDelete.length, meetingsDeleted, weeksDeleted, notesDeleted, archived: oldYear };
    });
    pending.delete(body.token);
    keepFile('students', p.fileName, p.buffer, user);
    return { result, backup, name, start };
  });
}
