// Stage 3: notes & reminders.
import { all, get, run } from '../db.js';
import { bad, notFound } from '../http.js';
import { intOrNull } from '../util.js';
import { isIsoDate } from '../dates.js';

export const OPEN = ['pending', 'ongoing', 'postponed'];
const STATUSES = ['pending', 'ongoing', 'postponed', 'completed', 'irrelevant'];

const NOTE_SELECT = `SELECT n.id, n.text, n.student_id AS studentId, s.first_name || ' ' || s.last_name AS studentName,
  n.mechaneches_id AS mechanechesId, m.display_name AS mechanechesName, n.note_date AS date, n.kind, n.status,
  n.created_by AS createdBy, n.created_at AS createdAt, n.completed_at AS completedAt
  FROM notes n LEFT JOIN students s ON s.id = n.student_id LEFT JOIN mechanchos m ON m.id = n.mechaneches_id`;

function fields(body) {
  const text = String(body.text ?? '').trim();
  const studentId = intOrNull(body.studentId), mechId = intOrNull(body.mechanechesId);
  if (studentId !== null && !get('SELECT id FROM students WHERE id = ?', studentId)) throw bad('That student no longer exists.');
  if (mechId !== null && !get('SELECT id FROM mechanchos WHERE id = ?', mechId)) throw bad('That Mechaneches no longer exists.');
  const date = body.date ? String(body.date) : null;
  if (date && !isIsoDate(date)) throw bad('Please enter a valid date.');
  const kind = body.kind === 'ongoing' ? 'ongoing' : 'temporary';
  const status = STATUSES.includes(body.status) ? body.status : 'pending';
  // Any part may be left out, but the note must say something (text, a girl, a Mechaneches or a date).
  if (!text && studentId === null && mechId === null && !date) throw bad('Please write something, or choose a girl, a Mechaneches or a date.');
  return { text, studentId, mechId, date, kind, status };
}

export default function register(r) {
  // ?status=open|done|all  &studentId= &mechanechesId= &from=&to= (date range, for a week)
  r.get('/api/notes', ({ query }) => {
    const where = [], params = [];
    const st = query.get('status') || 'open';
    if (st === 'open') where.push(`n.status IN (${OPEN.map(() => '?').join(',')})`), params.push(...OPEN);
    else if (st === 'done') where.push("n.status IN ('completed', 'irrelevant')");
    if (query.get('studentId')) where.push('n.student_id = ?'), params.push(Number(query.get('studentId')));
    if (query.get('mechanechesId')) where.push('n.mechaneches_id = ?'), params.push(Number(query.get('mechanechesId')));
    if (query.get('from')) where.push('n.note_date >= ?'), params.push(query.get('from'));
    if (query.get('to')) where.push('n.note_date <= ?'), params.push(query.get('to'));
    const sql = NOTE_SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '')
      + " ORDER BY CASE n.status WHEN 'pending' THEN 0 WHEN 'ongoing' THEN 1 WHEN 'postponed' THEN 2 ELSE 3 END, COALESCE(n.note_date, '9999') , n.created_at DESC, n.id DESC";
    return { notes: all(sql, ...params) };
  });

  r.post('/api/notes', ({ body, user }) => {
    const f = fields(body);
    const id = run(`INSERT INTO notes (text, student_id, mechaneches_id, note_date, kind, status, created_by, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, f.text, f.studentId, f.mechId, f.date, f.kind, f.status, user.displayName,
    f.status === 'completed' ? new Date().toISOString() : null).lastInsertRowid;
    return { note: get(NOTE_SELECT + ' WHERE n.id = ?', id) };
  });

  r.put('/api/notes/:id', ({ params, body }) => {
    const n = get('SELECT * FROM notes WHERE id = ?', Number(params.id));
    if (!n) throw notFound('This note no longer exists.');
    // Quick status change ({status} only) or a full edit.
    const f = body.text === undefined ? { ...n, mechId: n.mechaneches_id, studentId: n.student_id, date: n.note_date, status: STATUSES.includes(body.status) ? body.status : n.status } : fields(body);
    const completedAt = f.status === 'completed' ? (n.completed_at || new Date().toISOString()) : null;
    run(`UPDATE notes SET text = ?, student_id = ?, mechaneches_id = ?, note_date = ?, kind = ?, status = ?, completed_at = ?,
      updated_at = datetime('now') WHERE id = ?`, f.text, f.studentId, f.mechId, f.date, f.kind, f.status, completedAt, n.id);
    return { note: get(NOTE_SELECT + ' WHERE n.id = ?', n.id) };
  });

  r.delete('/api/notes/:id', ({ params }) => {
    if (!get('SELECT id FROM notes WHERE id = ?', Number(params.id))) throw notFound('This note no longer exists.');
    run('DELETE FROM notes WHERE id = ?', Number(params.id));
    return { ok: true };
  });
}
