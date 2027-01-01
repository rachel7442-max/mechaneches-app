// Stage 2: weekly scheduling logic (opening weeks, week availability, priorities, booking checks).
import { all, get, run } from './db.js';
import { bad, notFound, HttpError } from './http.js';
import { DAYS, formatTime } from './util.js';
import { addDays, sundayOf, dayOfWeek, today, isIsoDate } from './dates.js';
import { currentYearStart } from './years.js';
import { hasOpenRequest } from './routes/requests.js';

export const STATUS_LABEL = { scheduled: 'Scheduled', completed: 'Completed', rs: 'RS', rsa: 'RSA' };
/** Why a meeting didn't happen (same keys as RS_REASONS in src/api.js; the meetings table CHECK = SQLite 013 / PG 012). */
export const RS_REASON_KEYS = ['student_absent', 'mechaneches_absent', 'schedule_change', 'teacher_overtime', 'other'];

// ---------- weeks ----------

export function requireWeek(id) {
  const w = get('SELECT * FROM weeks WHERE id = ?', Number(id));
  if (!w) throw notFound('This week was not found.');
  return w;
}

export function requireDraft(week) {
  if (week.status !== 'draft') {
    throw bad('This week is no longer a draft. To make changes, first click "Back to draft" at the top of the page.');
  }
}

/** Copy one template's slots for one day into a week (not the slots of a deactivated Mechaneches). */
function copyTemplateDay(weekId, templateId, day) {
  return Number(run(`INSERT INTO week_slots (week_id, day_of_week, period, start_time, mechaneches_id, room_id, template_slot_id)
    SELECT ?, day_of_week, period, start_time, mechaneches_id, room_id, id FROM template_slots
    WHERE template_id = ? AND day_of_week = ? AND NOT EXISTS (SELECT 1 FROM mechanchos x WHERE x.id = template_slots.mechaneches_id AND x.active = 0) ORDER BY start_time, id`, weekId, templateId, day).changes);
}

/** Connect meetings that have no slot (e.g. imported from Excel) to the matching week slot (same day, time, Mechaneches). */
export function attachMeetings(weekId) {
  const loose = all('SELECT * FROM meetings WHERE week_id = ? AND week_slot_id IS NULL', weekId);
  let n = 0;
  for (const m of loose) {
    const slot = get(`SELECT ws.id FROM week_slots ws WHERE ws.week_id = ? AND ws.day_of_week = ? AND ws.start_time = ?
      AND ws.mechaneches_id IS ? AND ws.is_removed = 0 AND NOT EXISTS (SELECT 1 FROM meetings x WHERE x.week_slot_id = ws.id)
      ORDER BY ws.id LIMIT 1`, weekId, dayOfWeek(m.meeting_date), m.start_time, m.mechaneches_id);
    if (slot) { run('UPDATE meetings SET week_slot_id = ? WHERE id = ?', slot.id, m.id); n++; }
  }
  return n;
}

/** The template to offer for a new week: the one the latest prepared week used, else the one with the most slots. */
export function defaultTemplateId() {
  return get(`SELECT template_id AS id FROM weeks WHERE template_id IS NOT NULL
      AND template_id IN (SELECT id FROM availability_templates) ORDER BY week_start DESC, id DESC LIMIT 1`)?.id
    ?? get('SELECT t.id FROM availability_templates t ORDER BY (SELECT COUNT(*) FROM template_slots s WHERE s.template_id = t.id) DESC, t.id LIMIT 1')?.id
    ?? null;
}

/** Open a week: create it (or fill an imported week) with the template's availability. dayTemplates: {dayIndex: templateId} */
export function openWeek(weekStart, templateId, dayTemplates = {}) {
  const start = sundayOf(weekStart);
  if (start < currentYearStart()) throw bad('This week is before the start of the current school year (it belongs to an archived year).');
  if (!get('SELECT id FROM availability_templates WHERE id = ?', templateId)) throw bad('Please choose a template.');
  let week = get('SELECT * FROM weeks WHERE week_start = ?', start);
  if (week && get('SELECT 1 FROM week_slots WHERE week_id = ?', week.id)) {
    throw new HttpError(409, 'This week is already open.', { weekId: week.id });
  }
  if (!week) {
    const id = Number(run('INSERT INTO weeks (week_start, template_id) VALUES (?, ?)', start, templateId).lastInsertRowid);
    week = requireWeek(id);
  } else {
    run("UPDATE weeks SET template_id = ?, updated_at = datetime('now') WHERE id = ?", templateId, week.id);
  }
  let slots = 0;
  for (let d = 0; d <= 5; d++) { // Sunday..Friday
    const t = Number(dayTemplates[d]) || templateId;
    if (t !== templateId && !get('SELECT id FROM availability_templates WHERE id = ?', t)) throw bad('One of the chosen templates no longer exists.');
    slots += copyTemplateDay(week.id, t, d);
  }
  attachMeetings(week.id);
  return { weekId: week.id, slots };
}

/** Replace one day of a week with that day from a template (e.g. Tuesday is Rosh Chodesh). */
export function loadDay(week, day, templateId, fromDay = day) {
  requireDraft(week);
  if (!get('SELECT id FROM availability_templates WHERE id = ?', templateId)) throw bad('Please choose a template.');
  const booked = get(`SELECT COUNT(*) AS n FROM week_slots ws JOIN meetings m ON m.week_slot_id = ws.id
    WHERE ws.week_id = ? AND ws.day_of_week = ?`, week.id, day).n;
  if (booked) throw bad(`${DAYS[day]} already has ${booked} booked meeting(s). Remove those bookings first, then load the day again.`);
  run('DELETE FROM week_slots WHERE week_id = ? AND day_of_week = ?', week.id, day);
  const n = Number(run(`INSERT INTO week_slots (week_id, day_of_week, period, start_time, mechaneches_id, room_id, template_slot_id)
    SELECT ?, ?, period, start_time, mechaneches_id, room_id, id FROM template_slots WHERE template_id = ? AND day_of_week = ?
    AND NOT EXISTS (SELECT 1 FROM mechanchos x WHERE x.id = template_slots.mechaneches_id AND x.active = 0) ORDER BY start_time, id`,
  week.id, day, templateId, fromDay).changes);
  attachMeetings(week.id);
  return n;
}

// ---------- reading a week ----------

export const SLOT_SELECT = `SELECT ws.id, ws.week_id AS weekId, ws.day_of_week AS day, ws.period, ws.start_time AS time,
  ws.mechaneches_id AS mechanechesId, me.short_name AS mechanechesName, me.display_name AS mechanechesDisplayName,
  ws.room_id AS roomId, r.name AS roomName, ws.template_slot_id AS templateSlotId,
  ws.is_added AS isAdded, ws.is_changed AS isChanged, ws.is_removed AS isRemoved
  FROM week_slots ws LEFT JOIN mechanchos me ON me.id = ws.mechaneches_id LEFT JOIN rooms r ON r.id = ws.room_id`;

export const MEETING_SELECT = `SELECT m.id, m.week_id AS weekId, m.week_slot_id AS slotId, m.student_id AS studentId,
  m.student_name AS studentName, m.class_name AS className, m.assigned_mechaneches_id AS assignedMechanechesId,
  am.short_name AS assignedMechanechesName, am.display_name AS assignedMechanechesDisplayName,
  m.mechaneches_id AS mechanechesId, m.mechaneches_name AS mechanechesName, me.short_name AS mechanechesShortName,
  m.is_request AS isRequest, m.room_id AS roomId, m.room_name AS roomName, m.meeting_date AS date, m.start_time AS time,
  m.period, m.status, m.actual_date AS actualDate, m.rs_reason AS rsReason, m.rs_note AS rsNote, m.note, m.source
  FROM meetings m LEFT JOIN mechanchos am ON am.id = m.assigned_mechaneches_id LEFT JOIN mechanchos me ON me.id = m.mechaneches_id`;

// Counts for a list of weeks, in one question to the database (fast with the online database too).
const COUNT_COLS = `
      (SELECT COUNT(*) FROM week_slots WHERE week_id = w.id AND is_removed = 0) AS slots,
      (SELECT COUNT(*) FROM meetings WHERE week_id = w.id) AS meetings,
      (SELECT COUNT(*) FROM meetings WHERE week_id = w.id AND status = 'completed') AS completed,
      (SELECT COUNT(*) FROM meetings WHERE week_id = w.id AND status IN ('rs', 'rsa')) AS rs,
      (SELECT COUNT(*) FROM meetings WHERE week_id = w.id AND status = 'scheduled') AS scheduled,
      (SELECT COUNT(*) FROM week_slots ws WHERE ws.week_id = w.id AND ws.is_removed = 0
         AND NOT EXISTS (SELECT 1 FROM meetings m WHERE m.week_slot_id = ws.id)) AS open,
      (SELECT COUNT(*) FROM meetings m WHERE m.week_id = w.id AND m.week_slot_id IS NULL AND m.status IN ('scheduled', 'completed')) AS unslotted,
      COALESCE((SELECT name FROM availability_templates t WHERE t.id = w.template_id), '') AS "templateName"`;
const WEEK_COUNTS = `SELECT w.id, ${COUNT_COLS} FROM weeks w`;

function summarize(week, c) {
  return {
    id: week.id, weekStart: week.week_start, weekEnd: addDays(week.week_start, 5), status: week.status, source: week.source,
    title: week.title, notes: week.notes, templateId: week.template_id,
    templateName: c.templateName, slots: c.slots, meetings: c.meetings, completed: c.completed, rs: c.rs, scheduled: c.scheduled, open: c.open, unslotted: c.unslotted,
  };
}

export function weekSummary(week) {
  return summarize(week, get(WEEK_COUNTS + ' WHERE w.id = ?', week.id));
}

/** One week with its counts and the previous / next week, in one question (the week page opens faster). */
export function requireWeekWithCounts(id) {
  const w = get(`SELECT w.*, ${COUNT_COLS},
      (SELECT p.id FROM weeks p WHERE p.week_start < w.week_start AND p.week_start >= ? ORDER BY p.week_start DESC, p.id DESC LIMIT 1) AS prevId,
      (SELECT p.week_start FROM weeks p WHERE p.week_start < w.week_start AND p.week_start >= ? ORDER BY p.week_start DESC, p.id DESC LIMIT 1) AS prevStart,
      (SELECT n.id FROM weeks n WHERE n.week_start > w.week_start ORDER BY n.week_start, n.id LIMIT 1) AS nextId
    FROM weeks w WHERE w.id = ?`, currentYearStart(), currentYearStart(), Number(id));
  if (!w) throw notFound('This week was not found.');
  return { week: w, summary: summarize(w, w) };
}

/** Summaries of all weeks starting on or after a date, newest first. */
export function weekSummariesFrom(start) {
  const weeks = all('SELECT * FROM weeks WHERE week_start >= ? ORDER BY week_start DESC', start);
  const counts = new Map(all(WEEK_COUNTS + ' WHERE w.week_start >= ?', start).map(c => [c.id, c]));
  return weeks.map(w => summarize(w, counts.get(w.id)));
}

// ---------- priorities (section 5B of the outline) ----------

/**
 * For every active student: last completed meeting, weeks since, priority, and this week's / future bookings.
 * High: never met, 4+ weeks, or an RS that still needs rescheduling. Approaching: 3 weeks. Lower: met recently.
 * Weeks = school weeks: a week in which no meeting took place (vacation) is skipped.
 */
export function studentPriorities(week) {
  const weekStart = week.week_start, weekEnd = addDays(weekStart, 7);
  const ys = currentYearStart(); // archived school years are ignored
  // One question for all girls: last completed meeting, latest meeting before this week (RS still to reschedule?),
  // and the next booking after this week.
  const students = all(`SELECT s.id, s.first_name AS firstName, s.last_name AS lastName, s.class_name AS className,
    s.mechaneches_id AS mechanechesId, m.short_name AS mechanechesName, m.display_name AS mechanechesDisplayName,
    (SELECT MAX(COALESCE(x.actual_date, x.meeting_date)) FROM meetings x WHERE x.student_id = s.id AND x.status = 'completed'
       AND COALESCE(x.actual_date, x.meeting_date) < ? AND x.meeting_date >= ?) AS lastCompleted,
    lb.status AS lbStatus, lb.meeting_date AS lbDate, lb.rs_reason AS lbReason,
    (SELECT MIN(x.meeting_date) FROM meetings x WHERE x.student_id = s.id AND x.status = 'scheduled' AND x.meeting_date >= ?) AS nextBooking
    FROM students s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id
    LEFT JOIN meetings lb ON lb.id = (SELECT x.id FROM meetings x WHERE x.student_id = s.id AND x.meeting_date < ? AND x.meeting_date >= ?
       ORDER BY x.meeting_date DESC, x.id DESC LIMIT 1)
    WHERE s.active = 1
    ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, s.id`, weekEnd, ys, weekEnd, weekStart, ys);

  const thisWeek = new Map();
  for (const r of all(`SELECT m.id, m.student_id AS sid, m.status, m.meeting_date AS date, m.start_time AS time,
    m.mechaneches_name AS mech, m.week_slot_id AS slotId FROM meetings m WHERE m.week_id = ? ORDER BY m.meeting_date, m.start_time, m.id`, week.id)) {
    if (!thisWeek.has(r.sid)) thisWeek.set(r.sid, []);
    thisWeek.get(r.sid).push({ id: r.id, status: r.status, day: dayOfWeek(r.date), time: r.time, mech: r.mech, slotId: r.slotId });
  }

  // Weeks in which meetings took place (not only RS). A week without any (vacation) isn't counted in "weeks since".
  const heldWeeks = new Set(all(`SELECT DISTINCT meeting_date AS d FROM meetings WHERE meeting_date >= ? AND meeting_date < ?
    AND status IN ('completed', 'scheduled')`, ys, weekStart).map(r => sundayOf(r.d)));
  const schoolWeeks = new Map(); // Sunday of her last meeting -> school weeks from then until this week
  const weeksSinceMet = from => {
    if (from >= weekStart) return 0;
    if (!schoolWeeks.has(from)) {
      let n = 1; // this week always counts
      for (let w = addDays(from, 7); w < weekStart; w = addDays(w, 7)) if (heldWeeks.has(w)) n++;
      schoolWeeks.set(from, n);
    }
    return schoolWeeks.get(from);
  };

  return students.map(({ lastCompleted, lbStatus, lbDate, lbReason, nextBooking, ...s }) => {
    const last = lastCompleted || null;
    const weeksSince = last ? weeksSinceMet(sundayOf(last)) : null;
    const lb = lbStatus ? { status: lbStatus, d: lbDate, reason: lbReason } : null;
    const needsReschedule = !!lb && (lb.status === 'rs' || lb.status === 'rsa') && (!last || last < lb.d);
    const unmarkedLastWeek = !!lb && lb.status === 'scheduled' && lb.d >= addDays(weekStart, -7);
    let priority = 'low';
    if (needsReschedule || weeksSince === null || weeksSince >= 4) priority = 'high';
    else if (weeksSince === 3) priority = 'approaching';
    return {
      ...s, lastCompleted: last, weeksSince, priority, needsReschedule,
      rsReason: needsReschedule ? lb.reason : '', rsDate: needsReschedule ? lb.d : null,
      unmarkedLastWeek, thisWeek: thisWeek.get(s.id) || [], nextBooking: nextBooking || null,
    };
  });
}

// ---------- booking ----------

function requireSlot(slotId) {
  const slot = get(`SELECT ws.*, w.week_start, w.status AS week_status, me.display_name AS mech_display, r.name AS room_name
    FROM week_slots ws JOIN weeks w ON w.id = ws.week_id LEFT JOIN mechanchos me ON me.id = ws.mechaneches_id
    LEFT JOIN rooms r ON r.id = ws.room_id WHERE ws.id = ?`, Number(slotId));
  if (!slot) throw notFound('This time slot no longer exists.');
  if (slot.is_removed) throw bad('This time slot is marked as not available this week.');
  return slot;
}

function requireStudent(id) {
  const s = get(`SELECT s.*, m.display_name AS mech_display FROM students s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id WHERE s.id = ?`, Number(id));
  if (!s) throw notFound('Student not found.');
  if (!s.active) throw bad(`${s.first_name} ${s.last_name} is inactive. Reactivate her on the Students page first.`);
  return s;
}

/** Things the office should confirm before booking (section 5D). Returns a list of plain-English warnings. */
function bookingWarnings(slot, student, { exceptMeetingId = 0, asRequest = false, skipRoomCheck = false, honorRequests = false } = {}) {
  const warnings = [];
  const name = `${student.first_name} ${student.last_name}`;
  const other = all(`SELECT * FROM meetings WHERE week_id = ? AND student_id = ? AND id <> ? AND status IN ('scheduled', 'completed')`,
    slot.week_id, student.id, exceptMeetingId);
  for (const o of other) {
    warnings.push(`${name} is already booked this week: ${DAYS[dayOfWeek(o.meeting_date)]} ${formatTime(o.start_time)} with ${o.mechaneches_name}.`);
  }
  // (an open request for this girl with this Mechaneches = no question: that is what the office asked for)
  if (slot.mechaneches_id && student.mechaneches_id !== slot.mechaneches_id && !asRequest && !(honorRequests && hasOpenRequest(student.id, slot.mechaneches_id))) {
    warnings.push(student.mechaneches_id
      ? `${name}'s Mechaneches is ${student.mech_display}, not ${slot.mech_display}. It will be recorded as "Requested by ${slot.mech_display}".`
      : `${name} has no assigned Mechaneches. It will be recorded as "Requested by ${slot.mech_display}".`);
  }
  if (slot.room_id && !skipRoomCheck) { // skipRoomCheck: the caller already asked about the room (new slot + booking)
    const clash = get(`SELECT m.student_name, m.mechaneches_name FROM week_slots ws JOIN meetings m ON m.week_slot_id = ws.id
      WHERE ws.week_id = ? AND ws.day_of_week = ? AND ws.start_time = ? AND ws.room_id = ? AND ws.id <> ? AND m.id <> ?`,
    slot.week_id, slot.day_of_week, slot.start_time, slot.room_id, slot.id, exceptMeetingId);
    if (clash) warnings.push(`${slot.room_name} is already used at ${formatTime(slot.start_time)} on ${DAYS[slot.day_of_week]} (${clash.student_name} with ${clash.mechaneches_name}).`);
  }
  return warnings;
}

function confirmOrThrow(warnings, force) {
  if (warnings.length && !force) throw new HttpError(409, 'Please confirm.', { needsConfirm: true, warnings });
}

function slotFields(slot) {
  return {
    mechaneches_id: slot.mechaneches_id, mechaneches_name: slot.mech_display || '', room_id: slot.room_id,
    room_name: slot.room_name || '', meeting_date: addDays(slot.week_start, slot.day_of_week),
    start_time: slot.start_time, period: slot.period,
  };
}

export function bookMeeting({ slotId, studentId, force, lastMinute = false, skipRoomCheck = false }) {
  const slot = requireSlot(slotId);
  if (slot.week_status !== 'draft' && !lastMinute) requireDraft({ status: slot.week_status });
  if (get('SELECT 1 FROM meetings WHERE week_slot_id = ?', slot.id)) throw bad('This slot is already booked. Choose an open slot.');
  const student = requireStudent(studentId);
  confirmOrThrow(bookingWarnings(slot, student, { skipRoomCheck, honorRequests: true }), force); // moves / swaps still ask
  const f = slotFields(slot);
  const id = run(`INSERT INTO meetings (week_id, week_slot_id, student_id, student_name, class_name, assigned_mechaneches_id,
    mechaneches_id, mechaneches_name, is_request, room_id, room_name, meeting_date, start_time, period)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  slot.week_id, slot.id, student.id, `${student.first_name} ${student.last_name}`, student.class_name, student.mechaneches_id,
  f.mechaneches_id, f.mechaneches_name, f.mechaneches_id && f.mechaneches_id !== student.mechaneches_id ? 1 : 0,
  f.room_id, f.room_name, f.meeting_date, f.start_time, f.period).lastInsertRowid;
  return Number(id);
}

function requireMeeting(id) {
  const m = get('SELECT m.*, w.status AS week_status FROM meetings m JOIN weeks w ON w.id = m.week_id WHERE m.id = ?', Number(id));
  if (!m) throw notFound('This meeting no longer exists.');
  return m;
}

/** Move a meeting to another open slot of the same week. */
export function moveMeeting(meetingId, slotId, force, lastMinute = false) {
  const m = requireMeeting(meetingId);
  if (!lastMinute) requireDraft({ status: m.week_status });
  const slot = requireSlot(slotId);
  if (slot.week_id !== m.week_id) throw bad('A meeting can only be moved to a slot in the same week.');
  if (get('SELECT 1 FROM meetings WHERE week_slot_id = ? AND id <> ?', slot.id, m.id)) throw bad('That slot is already booked.');
  const student = get(`SELECT s.*, me.display_name AS mech_display FROM students s LEFT JOIN mechanchos me ON me.id = s.mechaneches_id WHERE s.id = ?`, m.student_id);
  confirmOrThrow(bookingWarnings(slot, student, { exceptMeetingId: m.id }), force);
  const f = slotFields(slot);
  run(`UPDATE meetings SET week_slot_id = ?, mechaneches_id = ?, mechaneches_name = ?, is_request = ?, room_id = ?, room_name = ?,
    meeting_date = ?, start_time = ?, period = ?, status = 'scheduled', actual_date = NULL, rs_reason = '', rs_note = '',
    updated_at = datetime('now') WHERE id = ?`, // a new time = it hasn't happened yet (a Completed / RS mark was for the old time)
  slot.id, f.mechaneches_id, f.mechaneches_name, f.mechaneches_id && f.mechaneches_id !== student.mechaneches_id ? 1 : 0,
  f.room_id, f.room_name, f.meeting_date, f.start_time, f.period, m.id);
}

/** Put a different student into a booked slot. */
export function changeStudent(meetingId, studentId, force) {
  const m = requireMeeting(meetingId);
  requireDraft({ status: m.week_status });
  if (!m.week_slot_id) throw bad('This meeting has no time slot. Remove it and book the student again.');
  const slot = requireSlot(m.week_slot_id);
  const student = requireStudent(studentId);
  confirmOrThrow(bookingWarnings(slot, student, { exceptMeetingId: m.id }), force);
  run(`UPDATE meetings SET student_id = ?, student_name = ?, class_name = ?, assigned_mechaneches_id = ?, is_request = ?,
    status = 'scheduled', actual_date = NULL, rs_reason = '', rs_note = '', updated_at = datetime('now') WHERE id = ?`,
  student.id, `${student.first_name} ${student.last_name}`, student.class_name, student.mechaneches_id,
  slot.mechaneches_id && slot.mechaneches_id !== student.mechaneches_id ? 1 : 0, m.id);
}

export function removeMeeting(meetingId) {
  const m = requireMeeting(meetingId);
  requireDraft({ status: m.week_status });
  run('DELETE FROM meetings WHERE id = ?', m.id);
}

/** Simple status marking: Scheduled / Completed (+actual date) / RS (+reason). */
export function setMeetingStatus(meetingId, { status, actualDate, rsReason, rsNote }) {
  const m = requireMeeting(meetingId);
  if (!['scheduled', 'completed', 'rs', 'rsa'].includes(status)) throw bad('Unknown status.');
  if (status === 'completed') {
    const when = actualDate || m.meeting_date;
    if (!isIsoDate(when)) throw bad('Please choose the date it happened.');
    if (when > today()) throw bad("This date hasn't come yet. A meeting can be marked Completed on the day it happens or later.");
    run(`UPDATE meetings SET status = 'completed', actual_date = ?, rs_reason = '', rs_note = '', updated_at = datetime('now') WHERE id = ?`,
      when, m.id);
  } else if (status === 'rs' || status === 'rsa') {
    // RSA comes only from the Excel history: it stays RSA when re-saved, but nothing else can become RSA
    if (status === 'rsa' && m.status !== 'rsa') status = 'rs';
    if (!RS_REASON_KEYS.includes(rsReason)) throw bad('Please choose the reason for the RS.');
    if (rsReason === 'other' && !String(rsNote || '').trim()) throw bad('Please write the reason.');
    run(`UPDATE meetings SET status = ?, actual_date = NULL, rs_reason = ?, rs_note = ?, updated_at = datetime('now') WHERE id = ?`,
      status, rsReason, String(rsNote || '').trim(), m.id);
  } else {
    run(`UPDATE meetings SET status = 'scheduled', actual_date = NULL, rs_reason = '', rs_note = '', updated_at = datetime('now') WHERE id = ?`, m.id);
  }
}

// ---------- last-minute changes (allowed on finalized / published weeks) ----------

function requireReason(rsReason, rsNote) {
  if (!RS_REASON_KEYS.includes(rsReason)) throw bad('Please choose what happened.');
  if (rsReason === 'other' && !String(rsNote || '').trim()) throw bad('Please write what happened.');
}

/**
 * Take a girl off this week: the meeting is kept in her history as RS with the reason, and its time slot is freed
 * (so another girl can be put there). She goes back to the top of the list to be rescheduled.
 */
export function bumpMeeting(meetingId, { rsReason, rsNote }) {
  const m = requireMeeting(meetingId);
  requireReason(rsReason, rsNote);
  run(`UPDATE meetings SET status = 'rs', actual_date = NULL, rs_reason = ?, rs_note = ?, week_slot_id = NULL,
    note = 'Taken off this week (last-minute change)', updated_at = datetime('now') WHERE id = ?`,
  rsReason, String(rsNote || '').trim(), m.id);
  return m;
}

/** Put a different girl into a booked slot: the first girl is taken off (RS + reason), the new girl is booked. */
export function replaceStudent(meetingId, { studentId, rsReason, rsNote, force }) {
  const m = requireMeeting(meetingId);
  if (!m.week_slot_id) throw bad('This meeting has no time slot any more.');
  if (Number(studentId) === m.student_id) throw bad('Please choose a different girl.');
  requireReason(rsReason, rsNote);
  const slotId = m.week_slot_id;
  bumpMeeting(m.id, { rsReason, rsNote });
  return bookMeeting({ slotId, studentId, force, lastMinute: true });
}
