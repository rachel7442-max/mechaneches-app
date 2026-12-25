// School years. The current year starts at the latest school_years.start_date; everything dated before it is
// "archived": hidden from tracking (priorities, Students page, Weekly Scheduling) but still downloadable.
import { all, get, run, writeCount } from './db.js';

const BEGINNING = '0000-01-01';

/** First day of the current school year ('0000-01-01' if no new year was ever started = nothing archived). */
// Remembered for 2 seconds (it is asked many times per screen), and asked again after any change to the data.
let cached = null;
export function currentYearStart() {
  if (cached && cached.writes === writeCount() && Date.now() - cached.at < 2000) return cached.value;
  const value = get('SELECT MAX(start_date) AS d FROM school_years').d || BEGINNING;
  cached = { value, writes: writeCount(), at: Date.now() };
  return value;
}

/** "2026-2027" for a date in that school year (a year runs roughly August to July). */
export function yearLabel(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7);
  return m >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

/** All school years with their date ranges and meeting counts, newest first. Includes the time before the first start. */
export function listYears() {
  const starts = all('SELECT id, name, start_date FROM school_years ORDER BY start_date');
  const first = get('SELECT MIN(meeting_date) AS d FROM meetings').d;
  const ranges = [];
  if (first && (!starts.length || first < starts[0].start_date)) {
    ranges.push({ id: 0, name: yearLabel(first), start: BEGINNING, end: starts[0]?.start_date || null });
  }
  starts.forEach((s, i) => ranges.push({ id: s.id, name: s.name, start: s.start_date, end: starts[i + 1]?.start_date || null }));
  if (!ranges.length) ranges.push({ id: 0, name: yearLabel(new Date().toISOString().slice(0, 10)), start: BEGINNING, end: null });
  return ranges.map((r, i) => {
    const c = get(`SELECT COUNT(*) AS n, MIN(meeting_date) AS f, MAX(meeting_date) AS l,
      SUM(status = 'completed') AS done FROM meetings WHERE meeting_date >= ? AND (? IS NULL OR meeting_date < ?)`, r.start, r.end, r.end);
    return { ...r, current: i === ranges.length - 1, meetings: c.n, completed: c.done || 0, firstDate: c.f, lastDate: c.l };
  }).reverse();
}

// ---------- Semesters (USER, Dec 2026): saving "New semester" marks the day a semester starts; the Meeting Tracker draws
// a line there. Kept in app_settings 'semester_starts' (JSON list of dates). Only this school year's count.
const SEMESTER_KEY = 'semester_starts';
export function semesterStarts() {
  let list = [];
  try { list = JSON.parse(get('SELECT value FROM app_settings WHERE key = ?', SEMESTER_KEY)?.value || '[]'); } catch { list = []; }
  const ys = currentYearStart();
  return list.filter(d => typeof d === 'string' && d > ys).sort();
}
/** A new semester starts today - unless one already started in the last 30 days (a second upload = corrections). */
export function markSemesterStart(day) {
  const list = semesterStarts();
  const recent = list.some(d => Date.parse(day) - Date.parse(d) < 30 * 864e5);
  if (recent) return;
  const value = JSON.stringify([...list, day]);
  if (get('SELECT key FROM app_settings WHERE key = ?', SEMESTER_KEY)) run('UPDATE app_settings SET value = ? WHERE key = ?', value, SEMESTER_KEY);
  else run('INSERT INTO app_settings (key, value) VALUES (?, ?)', SEMESTER_KEY, value);
}

// ---------- End of year: the Excel must be downloaded before a new year can start (USER, Dec 2026) ----------
const YEAR_END_KEY = 'yearend_download';
export function markYearEndDownloaded() {
  const t = new Date().toISOString();
  if (get('SELECT key FROM app_settings WHERE key = ?', YEAR_END_KEY)) run('UPDATE app_settings SET value = ? WHERE key = ?', t, YEAR_END_KEY);
  else run('INSERT INTO app_settings (key, value) VALUES (?, ?)', YEAR_END_KEY, t);
}
/** Downloaded in the last 2 days? (long enough to finish the wizard, short enough to be this year's file) */
export function yearEndDownloadedRecently() {
  const v = get('SELECT value FROM app_settings WHERE key = ?', YEAR_END_KEY)?.value;
  return !!v && Date.now() - Date.parse(v) < 2 * 24 * 3600 * 1000;
}
