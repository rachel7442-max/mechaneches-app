// Requests (USER, Dec 2026): "this girl should meet this Mechaneches". Shown on the Notes page (right side) and on the
// Booking screen at the TOP of that Mechaneches's girls (also when she is not the girl's own Mechaneches), until a
// COMPLETED meeting of the girl with her on/after the request date - or until marked done by hand.
import { all, get, run } from '../db.js';
import { bad, notFound } from '../http.js';
import { intOrNull } from '../util.js';
import { today } from '../dates.js';

const happened = `EXISTS (SELECT 1 FROM meetings mt WHERE mt.student_id = q.student_id AND mt.mechaneches_id = q.mechaneches_id
  AND mt.status = 'completed' AND COALESCE(mt.actual_date, mt.meeting_date) >= q.request_date)`;

const SELECT = `SELECT q.id, q.student_id AS studentId, s.first_name || ' ' || s.last_name AS studentName, s.class_name AS className,
  q.mechaneches_id AS mechanechesId, m.display_name AS mechanechesName, q.by_girl AS byGirl, q.by_mechaneches AS byMechaneches,
  q.important, q.comment, q.request_date AS date, q.done_at AS doneAt, q.created_by AS createdBy,
  CASE WHEN q.done_at IS NOT NULL OR ${happened} THEN 1 ELSE 0 END AS done
  FROM requests q JOIN students s ON s.id = q.student_id JOIN mechanchos m ON m.id = q.mechaneches_id`;

/** Is there an open request for this girl with this Mechaneches? (booking her there then needs no "not her Mechaneches" question) */
export function hasOpenRequest(studentId, mechId) {
  return !!(studentId && mechId && get(`SELECT q.id FROM requests q WHERE q.student_id = ? AND q.mechaneches_id = ?
    AND q.done_at IS NULL AND NOT ${happened} LIMIT 1`, studentId, mechId));
}

function fields(body) {
  const studentId = intOrNull(body.studentId), mechId = intOrNull(body.mechanechesId);
  if (studentId === null || !get('SELECT id FROM students WHERE id = ?', studentId)) throw bad('Please choose the girl.');
  if (mechId === null || !get('SELECT id FROM mechanchos WHERE id = ?', mechId)) throw bad('Please choose the Mechaneches.');
  return { studentId, mechId, byGirl: body.byGirl ? 1 : 0, byMech: body.byMechaneches ? 1 : 0,
    important: body.important ? 1 : 0, comment: String(body.comment ?? '').trim() };
}

export default function register(r) {
  // ?status=open|done|all  &studentId= (her record)  &mechanechesId= (the Mechaneches window)
  r.get('/api/requests', ({ query }) => {
    const st = query.get('status') || 'open';
    const sid = intOrNull(query.get('studentId')), mid = intOrNull(query.get('mechanechesId'));
    const rows = all(`${SELECT} WHERE (? IS NULL OR q.student_id = ?) AND (? IS NULL OR q.mechaneches_id = ?)
      ORDER BY q.important DESC, q.request_date DESC, q.id DESC`, sid, sid, mid, mid);
    return { requests: st === 'all' ? rows : rows.filter(q => (st === 'done') === !!q.done) };
  });

  r.post('/api/requests', ({ body, user }) => {
    const f = fields(body);
    const id = run(`INSERT INTO requests (student_id, mechaneches_id, by_girl, by_mechaneches, important, comment, request_date, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, f.studentId, f.mechId, f.byGirl, f.byMech, f.important, f.comment, today(), user.displayName).lastInsertRowid;
    return { request: get(`${SELECT} WHERE q.id = ?`, id) };
  });

  r.put('/api/requests/:id', ({ params, body }) => {
    const q = get('SELECT * FROM requests WHERE id = ?', Number(params.id));
    if (!q) throw notFound('This request no longer exists.');
    if (body.studentId === undefined) { // quick "done" / "open again"
      if (body.done) run('UPDATE requests SET done_at = ? WHERE id = ?', new Date().toISOString(), q.id);
      // open again: also counts from today, so a meeting that already happened doesn't close it right away
      else run('UPDATE requests SET done_at = NULL, request_date = ? WHERE id = ?', today(), q.id);
    } else {
      const f = fields(body);
      run(`UPDATE requests SET student_id = ?, mechaneches_id = ?, by_girl = ?, by_mechaneches = ?, important = ?, comment = ? WHERE id = ?`,
        f.studentId, f.mechId, f.byGirl, f.byMech, f.important, f.comment, q.id);
    }
    return { request: get(`${SELECT} WHERE q.id = ?`, q.id) };
  });

  r.delete('/api/requests/:id', ({ params }) => {
    if (!get('SELECT id FROM requests WHERE id = ?', Number(params.id))) throw notFound('This request no longer exists.');
    run('DELETE FROM requests WHERE id = ?', Number(params.id));
    return { ok: true };
  });
}
