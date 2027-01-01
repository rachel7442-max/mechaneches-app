// Change log: who changed what and when (bookings, moves, girls taken off, statuses, time / Mechaneches changes).
// Each entry copies the girl's name, date, time and Mechaneches, so it stays readable after anything is deleted.
import { all, get, run } from './db.js';
import { formatTime, DAYS } from './util.js';
import { dayOfWeek } from './dates.js';

const SNAP = `SELECT m.id, m.week_id, m.student_id, m.student_name, m.meeting_date, m.start_time, m.mechaneches_name,
  m.room_name, m.status, m.rs_reason, m.rs_note, m.actual_date, m.week_slot_id FROM meetings m WHERE m.id = ?`;
const REASONS = { student_absent: 'student absent', mechaneches_absent: 'Mechaneches absent', schedule_change: 'schedule change', teacher_overtime: 'teacher overtime', other: 'other' };

export const snapshot = id => (id ? get(SNAP, Number(id)) || null : null);

const when = m => `${m.meeting_date ? DAYS[dayOfWeek(m.meeting_date)].slice(0, 3) + ' ' : ''}${formatTime(m.start_time) || ''}`.trim();
function statusText(m) {
  if (m.status === 'completed') return 'Completed';
  if (m.status === 'rs' || m.status === 'rsa') return `RS${m.rs_reason ? ' - ' + (REASONS[m.rs_reason] || m.rs_reason) : ''}${m.rs_note ? ` (${m.rs_note})` : ''}`;
  return 'Not marked';
}

/** What changed between two snapshots of one meeting, in a few words. */
export function describe(before, after) {
  if (!before || !after) return '';
  const out = [];
  if (before.student_id !== after.student_id) out.push(`${before.student_name} -> ${after.student_name}`);
  if (before.meeting_date !== after.meeting_date || before.start_time !== after.start_time) out.push(`${when(before)} -> ${when(after)}`);
  if (before.mechaneches_name !== after.mechaneches_name) out.push(`${before.mechaneches_name || '-'} -> ${after.mechaneches_name || '-'}`);
  if (before.status !== after.status || before.rs_reason !== after.rs_reason || before.rs_note !== after.rs_note) out.push(statusText(after));
  return out.join('; ');
}

export function logChange(user, action, meeting, details = '') {
  if (!meeting) return;
  run(`INSERT INTO change_log (user_name, action, week_id, meeting_id, student_name, meeting_date, start_time, mechaneches_name, details)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  user?.displayName || user?.username || '', action, meeting.week_id ?? null, meeting.id ?? null, meeting.student_name || '',
  meeting.meeting_date || null, meeting.start_time || null, meeting.mechaneches_name || '', details);
}

/** Something done to the whole week (finalized, printed, back to draft): no girl / meeting. */
export function logWeek(user, action, weekId, details = '') {
  run(`INSERT INTO change_log (user_name, action, week_id, details) VALUES (?, ?, ?, ?)`,
    user?.displayName || user?.username || '', action, Number(weekId), details);
}

/** Run a change to one meeting and log it: before/after snapshots give the details. fn may return a new meeting id. */
export function tracked(user, action, meetingId, fn) {
  const before = snapshot(meetingId);
  const result = fn();
  const after = snapshot(typeof result === 'number' ? result : meetingId);
  if (!after) logChange(user, action, before, '');
  else if (!before || before.id !== after.id) logChange(user, action, after, action === 'Booked' && after.room_name ? after.room_name : '');
  else { const d = describe(before, after); if (d) logChange(user, action, after, d); } // saved again unchanged = nothing to record
  return result;
}

export const weekChanges = weekId => all(`SELECT id, at, user_name AS userName, action, meeting_id AS meetingId, student_name AS studentName,
  meeting_date AS date, start_time AS time, mechaneches_name AS mechanechesName, details
  FROM change_log WHERE week_id = ? ORDER BY id DESC LIMIT 500`, Number(weekId));
