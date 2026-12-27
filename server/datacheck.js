// Automatic data check (USER, Dec 2026: "I want to know that nothing like that will happen" + "the client must be able to
// fix it on their own, without sending a screenshot"):
// - at start, every hour and on "Check again": ONE read-only question that counts broken or missing data.
// - Setup -> Backups -> "Data check" lists the exact records of each problem with a fix button (only for safe fixes) and/or a
//   link to the screen where it can be corrected. A fix only touches a record that is STILL broken, and a backup is made first.
// - after every scheduled backup the file is opened and its girls / meetings / weeks are compared with the data.
import { all, get, run, transaction, openSqlite } from './db.js';
import { today } from './dates.js';
import { DAYS, formatTime } from './util.js';

const meetingLabel = r => `${r.student_name || 'No name'} · ${r.meeting_date || 'no date'}${r.start_time ? ' ' + formatTime(r.start_time) : ''}${r.mechaneches_name ? ' · ' + r.mechaneches_name : ''}`;
const MEETING_COLS = 'mt.id, mt.student_name, mt.meeting_date, mt.start_time, mt.mechaneches_name, mt.week_id';
const weekLink = r => (r.week_id ? `#/weeks/${r.week_id}?tab=schedule` : null);
const girlLink = r => `#/students?edit=${r.id}`;

// key, what (plural, after a number), where (the broken rows: "FROM … WHERE …" with alias), list columns, label, link, fix
const CHECKS = [
  { key: 'noname', what: 'girls without a first or last name', from: `students s WHERE TRIM(s.first_name) = '' OR TRIM(s.last_name) = ''`,
    cols: 's.id, s.first_name, s.last_name, s.class_name', label: r => `${(r.first_name || '').trim() || '(no first name)'} ${(r.last_name || '').trim() || '(no last name)'} · class ${r.class_name || '—'}`,
    link: girlLink, how: 'Open her and type the missing name.' },
  { key: 'double', what: 'girls listed twice', from: `students s WHERE LOWER(TRIM(s.first_name) || ' ' || TRIM(s.last_name)) IN
      (SELECT LOWER(TRIM(first_name) || ' ' || TRIM(last_name)) FROM students GROUP BY LOWER(TRIM(first_name) || ' ' || TRIM(last_name)) HAVING COUNT(*) > 1)`,
    // a copy may only be deleted when it is really the same girl: another row with the same name, class AND Mechaneches,
    // and this copy has no meetings, no photo and no requests (USER rule: girls are never deleted one by one otherwise)
    cols: `s.id, s.first_name, s.last_name, s.class_name, (SELECT COUNT(*) FROM meetings m WHERE m.student_id = s.id) AS meetings,
      (SELECT COUNT(*) FROM student_photos p WHERE p.student_id = s.id) + (SELECT COUNT(*) FROM requests q WHERE q.student_id = s.id) AS extras,
      (SELECT COUNT(*) FROM students t WHERE t.id <> s.id AND LOWER(TRIM(t.first_name) || ' ' || TRIM(t.last_name)) = LOWER(TRIM(s.first_name) || ' ' || TRIM(s.last_name))
        AND COALESCE(t.class_name, '') = COALESCE(s.class_name, '') AND COALESCE(t.mechaneches_id, 0) = COALESCE(s.mechaneches_id, 0)) AS twins`,
    label: r => `${r.first_name} ${r.last_name} · class ${r.class_name || '—'} · ${Number(r.meetings)} meeting${Number(r.meetings) === 1 ? '' : 's'}`,
    canFix: r => Number(r.meetings) === 0 && Number(r.extras) === 0 && Number(r.twins) > 0,
    link: girlLink, how: 'Two different girls: add something to one name (e.g. a middle name). The same girl twice (same class and Mechaneches): delete the empty copy.',
    fix: { label: 'Delete this copy', danger: true, sql: `DELETE FROM students WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM meetings m WHERE m.student_id = students.id) AND NOT EXISTS (SELECT 1 FROM student_photos p WHERE p.student_id = students.id)
      AND NOT EXISTS (SELECT 1 FROM requests q WHERE q.student_id = students.id)
      AND EXISTS (SELECT 1 FROM students t WHERE t.id <> students.id AND LOWER(TRIM(t.first_name) || ' ' || TRIM(t.last_name)) = LOWER(TRIM(students.first_name) || ' ' || TRIM(students.last_name))
        AND COALESCE(t.class_name, '') = COALESCE(students.class_name, '') AND COALESCE(t.mechaneches_id, 0) = COALESCE(students.mechaneches_id, 0))` },
    count: `SELECT COUNT(*) FROM (SELECT 1 AS x FROM students GROUP BY LOWER(TRIM(first_name) || ' ' || TRIM(last_name)) HAVING COUNT(*) > 1) AS d` },
  { key: 'mechgone', what: 'girls linked to a Mechaneches who is gone', from: `students s WHERE s.mechaneches_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mechanchos m WHERE m.id = s.mechaneches_id)`,
    cols: 's.id, s.first_name, s.last_name, s.class_name', label: r => `${r.first_name} ${r.last_name} · class ${r.class_name || '—'}`,
    link: girlLink, fix: { label: 'Remove the link', sql: 'UPDATE students SET mechaneches_id = NULL WHERE id = ?' }, how: 'Then choose her Mechaneches again.' },
  { key: 'nodate', what: 'meetings without a date', from: `meetings mt WHERE mt.meeting_date IS NULL OR mt.meeting_date = ''`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Delete the meeting', sql: 'DELETE FROM meetings WHERE id = ?', danger: true } },
  { key: 'nogirl', what: 'meetings without a girl', from: `meetings mt WHERE TRIM(COALESCE(mt.student_name, '')) = ''`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Delete the meeting', sql: 'DELETE FROM meetings WHERE id = ?', danger: true } },
  { key: 'weekgone', what: 'meetings in a week that is gone', from: `meetings mt WHERE mt.week_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM weeks w WHERE w.id = mt.week_id)`,
    cols: MEETING_COLS, label: meetingLabel, fix: { label: 'Delete the meeting', sql: 'DELETE FROM meetings WHERE id = ?', danger: true } },
  { key: 'slotgone', what: 'meetings in a time slot that is gone', from: `meetings mt WHERE mt.week_slot_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM week_slots s WHERE s.id = mt.week_slot_id)`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Keep it without the slot', sql: 'UPDATE meetings SET week_slot_id = NULL WHERE id = ?' } },
  { key: 'girlgone', what: 'meetings of a girl who is gone', from: `meetings mt WHERE mt.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM students s WHERE s.id = mt.student_id)`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Keep it with her name only', sql: 'UPDATE meetings SET student_id = NULL WHERE id = ?' } },
  { key: 'status', what: 'meetings with an unknown status', from: `meetings mt WHERE mt.status NOT IN ('scheduled', 'completed', 'rs', 'rsa')`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Set to Scheduled', sql: "UPDATE meetings SET status = 'scheduled' WHERE id = ?" }, how: 'Then mark it again.' },
  { key: 'double-slot', what: 'time slots booked twice', from: `meetings mt WHERE mt.status IN ('scheduled', 'completed') AND mt.week_slot_id IN
      (SELECT week_slot_id FROM meetings WHERE week_slot_id IS NOT NULL AND status IN ('scheduled', 'completed') GROUP BY week_slot_id HAVING COUNT(*) > 1)`,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Delete this booking', sql: 'DELETE FROM meetings WHERE id = ?', danger: true },
    how: 'Each line is one booking in a slot that has two. Delete the wrong one (or move it on the week page).',
    count: `SELECT COUNT(*) FROM (SELECT week_slot_id FROM meetings WHERE week_slot_id IS NOT NULL AND status IN ('scheduled', 'completed') GROUP BY week_slot_id HAVING COUNT(*) > 1) AS d` },
  { key: 'future', what: 'completed meetings dated in the future', from: `meetings mt WHERE mt.status = 'completed' AND COALESCE(mt.actual_date, mt.meeting_date) > ?`, today: true,
    cols: MEETING_COLS, label: meetingLabel, link: weekLink, fix: { label: 'Set back to Scheduled', sql: "UPDATE meetings SET status = 'scheduled', actual_date = NULL WHERE id = ?" } },
  { key: 'slotweekgone', what: 'time slots in a week that is gone', from: `week_slots ws WHERE NOT EXISTS (SELECT 1 FROM weeks w WHERE w.id = ws.week_id)`,
    cols: 'ws.id, ws.day_of_week, ws.start_time', label: r => `${DAYS[r.day_of_week] || '?'} ${formatTime(r.start_time)}`,
    fix: { label: 'Delete', sql: 'DELETE FROM week_slots WHERE id = ?' } },
  { key: 'tslotgone', what: 'template slots in a template that is gone', from: `template_slots ts WHERE NOT EXISTS (SELECT 1 FROM availability_templates t WHERE t.id = ts.template_id)`,
    cols: 'ts.id, ts.day_of_week, ts.start_time', label: r => `${DAYS[r.day_of_week] || '?'} ${formatTime(r.start_time)}`,
    fix: { label: 'Delete', sql: 'DELETE FROM template_slots WHERE id = ?' } },
];
// "1 girl listed twice", "2 girls listed twice"
const whatFor = (n, what) => (n === 1 ? what.replace(/\b(girls|meetings|slots)\b/, w => w.slice(0, -1)) : what);
const alias = c => c.from.split(/\s+/)[1]; // "students s WHERE …" -> "s"
const parts = c => { const i = c.from.indexOf(' WHERE '); return [c.from.slice(0, i), c.from.slice(i + 7)]; };
const where = c => { const [tbl, cond] = parts(c); return `${tbl} WHERE (${cond})`; };

let last = null; // { at, problems: [{ key, what, count }], backup: { ok, file, note, at } | null }

/** Count every problem in ONE question (one trip to Supabase). */
export function checkData() {
  try { return runChecks(); } catch (e) {
    last = { ...(last || { problems: [] }), at: null, error: e.message }; // shown as "could not run", never as "all correct"
    throw e;
  }
}
function runChecks() {
  const params = [];
  const sql = 'SELECT ' + CHECKS.map((c, i) => {
    if (c.today) params.push(today());
    return `(${c.count || `SELECT COUNT(*) FROM ${where(c)}`}) AS c${i}`;
  }).join(', ');
  const row = get(sql, ...params);
  const problems = CHECKS.map((c, i) => { const count = Number(row[`c${i}`]) || 0; return { key: c.key, what: whatFor(count, c.what), count }; })
    .filter(p => p.count > 0);
  last = { ...(last || {}), at: new Date().toISOString(), problems, error: null };
  return last;
}

/** The records behind each problem, with how to fix them (only for problems that exist). */
export function dataCheckDetails() {
  const r = checkData();
  return {
    ...r,
    problems: r.problems.map(p => {
      const c = CHECKS.find(x => x.key === p.key);
      const rows = all(`SELECT ${c.cols} FROM ${where(c)} ORDER BY ${alias(c)}.id LIMIT 200`, ...(c.today ? [today()] : []));
      return { ...p, how: c.how || null, fix: c.fix ? { label: c.fix.label, danger: !!c.fix.danger } : null,
        items: rows.map(x => ({ id: x.id, label: c.label(x), link: c.link ? c.link(x) : null, canFix: !!c.fix && (!c.canFix || c.canFix(x)) })) };
    }),
  };
}

/** Apply the safe fix of one problem to some of its records (only those that are still broken). Returns how many. */
export function fixData(key, ids) {
  const c = CHECKS.find(x => x.key === key);
  if (!c?.fix) throw new Error('There is no automatic fix for this.');
  let n = 0;
  transaction(() => {
    for (const id of [...new Set(ids.map(Number))]) {
      // still broken? (e.g. the other copy of a double girl was just deleted -> this one is fine now and stays)
      if (!get(`SELECT 1 AS x FROM ${where(c)} AND ${alias(c)}.id = ?`, ...(c.today ? [today()] : []), id)) continue;
      n += Number(run(c.fix.sql, id).changes) || 0;
    }
  });
  checkData();
  return n;
}

const COUNT_SQL = `SELECT (SELECT COUNT(*) FROM students) AS students, (SELECT COUNT(*) FROM meetings) AS meetings,
  (SELECT COUNT(*) FROM weeks) AS weeks, (SELECT COUNT(*) FROM mechanchos) AS mechanchos`;

/** Open a backup file and compare its counts with the database right now. */
export function verifyBackup(file) {
  let note = '', ok = true;
  try {
    const b = openSqlite(file, { readOnly: true });
    let copy;
    try { copy = b.prepare(COUNT_SQL).get(); } finally { b.close(); }
    const live = get(COUNT_SQL);
    const missing = Object.keys(live).filter(k => Number(copy[k]) < Number(live[k]) - 2); // a few may be added while it runs
    if (missing.length) { ok = false; note = `the backup has fewer ${missing.join(', ')} than the data`; }
  } catch (e) { ok = false; note = `the backup file could not be read (${e.message})`; }
  last = { ...(last || { at: null, problems: [], error: null }), backup: { ok, file: file.split(/[\\/]/).pop(), note, at: new Date().toISOString() } };
  return last.backup;
}
/** A later backup that checks out clears an old backup warning. */
export const lastDataCheck = () => last;

/** Problems in short words for the Dashboard, or null when all is well. */
export function dataWarning() {
  if (!last) return null;
  const parts = last.error ? ['the data check could not run'] : last.problems.map(p => `${p.count} ${p.what}`);
  if (last.backup && !last.backup.ok) parts.push(`backup check: ${last.backup.note}`);
  return parts.length ? parts.join(' · ') : null;
}
