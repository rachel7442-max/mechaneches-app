// Stage 2: weekly scheduling API.
import { all, get, run, transaction } from '../db.js';
import { bad, notFound } from '../http.js';
import { clean, requireTime, intOrNull } from '../util.js';
import { isIsoDate, sundayOf, addDays, today } from '../dates.js';
import { currentYearStart } from '../years.js';
import { printData, publishWeek } from '../publishing.js';
import {
  requireWeek, requireDraft, openWeek, loadDay, weekSummary, weekSummariesFrom, studentPriorities, attachMeetings,
  SLOT_SELECT, MEETING_SELECT, bookMeeting, moveMeeting, changeStudent, removeMeeting, setMeetingStatus, bumpMeeting, replaceStudent,
} from '../scheduling.js';

function slotBody(body) {
  const day = intOrNull(body.day);
  if (day === null || day < 0 || day > 4) throw bad('Please choose a day (Sunday to Thursday).');
  const mech = intOrNull(body.mechanechesId);
  if (mech !== null && !get('SELECT id FROM mechanchos WHERE id = ?', mech)) throw bad('That Mechaneches no longer exists.');
  const room = intOrNull(body.roomId);
  if (room !== null && !get('SELECT id FROM rooms WHERE id = ?', room)) throw bad('That room no longer exists.');
  return { day, period: clean(body.period), time: requireTime(body.time), mech, room };
}

function requireWeekSlot(id) {
  const s = get('SELECT ws.*, w.status AS week_status, w.template_id FROM week_slots ws JOIN weeks w ON w.id = ws.week_id WHERE ws.id = ?', Number(id));
  if (!s) throw notFound('This slot no longer exists.');
  return s;
}

/** After a booked slot's time/room/Mechaneches changed, keep its meeting's details in step. */
function refreshMeetingFromSlot(slotId) {
  const s = get(`SELECT ws.*, w.week_start, me.display_name AS mech, r.name AS room FROM week_slots ws JOIN weeks w ON w.id = ws.week_id
    LEFT JOIN mechanchos me ON me.id = ws.mechaneches_id LEFT JOIN rooms r ON r.id = ws.room_id WHERE ws.id = ?`, slotId);
  run(`UPDATE meetings SET mechaneches_id = ?, mechaneches_name = ?, room_id = ?, room_name = ?, meeting_date = ?, start_time = ?, period = ?,
    is_request = CASE WHEN ? IS NOT NULL AND ? IS NOT assigned_mechaneches_id THEN 1 ELSE 0 END, updated_at = datetime('now')
    WHERE week_slot_id = ?`, s.mechaneches_id, s.mech || '', s.room_id, s.room || '', addDays(s.week_start, s.day_of_week),
  s.start_time, s.period, s.mechaneches_id, s.mechaneches_id, s.id);
}

function weekDetail(week) {
  const prev = get('SELECT * FROM weeks WHERE week_start < ? AND week_start >= ? ORDER BY week_start DESC LIMIT 1', week.week_start, currentYearStart());
  const next = get('SELECT id FROM weeks WHERE week_start > ? ORDER BY week_start LIMIT 1', week.week_start);
  return {
    week: weekSummary(week),
    slots: all(SLOT_SELECT + ' WHERE ws.week_id = ? ORDER BY ws.day_of_week, ws.start_time, me.short_name COLLATE NOCASE, ws.id', week.id),
    meetings: all(MEETING_SELECT + ' WHERE m.week_id = ? ORDER BY m.meeting_date, m.start_time, m.id', week.id),
    prevWeek: prev ? {
      id: prev.id, weekStart: prev.week_start,
      unmarked: get(`SELECT COUNT(*) AS n FROM meetings WHERE week_id = ? AND status = 'scheduled'`, prev.id).n,
      rs: all(MEETING_SELECT + ` WHERE m.week_id = ? AND m.status IN ('rs', 'rsa') ORDER BY m.student_name, m.id`, prev.id),
    } : null,
    nextWeekId: next?.id || null,
  };
}

export default function register(r) {
  // ---------- weeks ----------
  r.get('/api/weeks', () => {
    const weeks = weekSummariesFrom(currentYearStart());
    // Suggest the next week to open: this week's Sunday, or the first later week that doesn't exist yet
    // (weeks imported from the Excel history count as existing).
    const openStarts = new Set(weeks.filter(w => w.slots > 0 || w.meetings > 0).map(w => w.weekStart));
    let suggested = sundayOf(today());
    if (suggested < currentYearStart()) suggested = currentYearStart(); // new school year starts later
    while (openStarts.has(suggested)) suggested = addDays(suggested, 7);
    const templates = all('SELECT id, name FROM availability_templates ORDER BY name COLLATE NOCASE');
    return { weeks, suggestedStart: suggested, today: today(), templates };
  });

  r.post('/api/weeks', ({ body }) => {
    if (!isIsoDate(body.weekStart)) throw bad('Please choose the week.');
    const result = transaction(() => openWeek(body.weekStart, intOrNull(body.templateId), body.dayTemplates || {}));
    return result;
  });

  r.get('/api/weeks/:id', ({ params }) => weekDetail(requireWeek(params.id)));

  r.put('/api/weeks/:id', ({ params, body }) => {
    const week = requireWeek(params.id);
    const status = body.status ?? week.status;
    if (!['draft', 'finalized', 'published'].includes(status)) throw bad('Unknown status.');
    run("UPDATE weeks SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?",
      status, body.notes === undefined ? week.notes : String(body.notes).trim(), week.id);
    return weekDetail(requireWeek(week.id));
  });

  r.delete('/api/weeks/:id', ({ params }) => {
    const week = requireWeek(params.id);
    const done = get(`SELECT COUNT(*) AS n FROM meetings WHERE week_id = ? AND status <> 'scheduled'`, week.id).n;
    if (done) throw bad(`This week has ${done} meeting(s) marked Completed or RS, so it is part of the history and cannot be deleted.`);
    run('DELETE FROM weeks WHERE id = ?', week.id);
    return { ok: true };
  });

  // Replace one day with a day from a template (e.g. Rosh Chodesh).
  r.post('/api/weeks/:id/load-day', ({ params, body }) => {
    const week = requireWeek(params.id);
    const day = intOrNull(body.day);
    if (day === null || day < 0 || day > 4) throw bad('Please choose a day.');
    const fromDay = intOrNull(body.fromDay) ?? day;
    const n = transaction(() => loadDay(week, day, intOrNull(body.templateId), fromDay));
    return { loaded: n, ...weekDetail(requireWeek(week.id)) };
  });

  // ---------- week availability (changes for this week only, or also for the template) ----------
  r.post('/api/weeks/:id/slots', ({ params, body }) => {
    const week = requireWeek(params.id);
    if (!body.lastMinute) requireDraft(week); // last-minute changes may add a slot to a finalized / published week
    const f = slotBody(body);
    transaction(() => {
      let templateSlotId = null;
      if (body.applyToTemplate && week.template_id) {
        templateSlotId = Number(run('INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id) VALUES (?, ?, ?, ?, ?, ?)',
          week.template_id, f.day, f.period, f.time, f.mech, f.room).lastInsertRowid);
      }
      const slotId = Number(run(`INSERT INTO week_slots (week_id, day_of_week, period, start_time, mechaneches_id, room_id, template_slot_id, is_added)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, week.id, f.day, f.period, f.time, f.mech, f.room, templateSlotId, templateSlotId ? 0 : 1).lastInsertRowid);
      // Last-minute "add a meeting": create the slot and book the girl in one go (all or nothing).
      if (body.studentId) {
        if (!f.mech) throw bad('Please choose the Mechaneches.');
        bookMeeting({ slotId, studentId: body.studentId, force: !!body.force, lastMinute: !!body.lastMinute });
      }
    });
    return weekDetail(week);
  });

  r.put('/api/week-slots/:id', ({ params, body }) => {
    const slot = requireWeekSlot(params.id);
    requireDraft({ status: slot.week_status });
    const f = slotBody(body);
    transaction(() => {
      let { template_slot_id: tsid, is_added: added } = slot;
      let changed = added ? 0 : 1;
      if (body.applyToTemplate) {
        if (tsid && get('SELECT id FROM template_slots WHERE id = ?', tsid)) {
          run("UPDATE template_slots SET day_of_week = ?, period = ?, start_time = ?, mechaneches_id = ?, room_id = ?, updated_at = datetime('now') WHERE id = ?",
            f.day, f.period, f.time, f.mech, f.room, tsid);
        } else if (slot.template_id) {
          tsid = Number(run('INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id) VALUES (?, ?, ?, ?, ?, ?)',
            slot.template_id, f.day, f.period, f.time, f.mech, f.room).lastInsertRowid);
          added = 0;
        }
        changed = 0; // the template now matches this week
      }
      run(`UPDATE week_slots SET day_of_week = ?, period = ?, start_time = ?, mechaneches_id = ?, room_id = ?, template_slot_id = ?,
        is_added = ?, is_changed = ?, updated_at = datetime('now') WHERE id = ?`, f.day, f.period, f.time, f.mech, f.room, tsid, added, changed, slot.id);
      refreshMeetingFromSlot(slot.id);
    });
    return weekDetail(requireWeek(slot.week_id));
  });

  // Change only the time, from "Edit this week" (any week status). Her booking moves with the slot; the template is not changed.
  r.put('/api/week-slots/:id/time', ({ params, body }) => {
    const slot = requireWeekSlot(params.id);
    const time = requireTime(body.time);
    if (time === slot.start_time) return weekDetail(requireWeek(slot.week_id));
    const clash = slot.mechaneches_id && get(`SELECT ws.id FROM week_slots ws WHERE ws.week_id = ? AND ws.day_of_week = ? AND ws.start_time = ?
      AND ws.mechaneches_id = ? AND ws.is_removed = 0 AND ws.id <> ?`, slot.week_id, slot.day_of_week, time, slot.mechaneches_id, slot.id);
    if (clash) throw bad('This Mechaneches already has a slot at that time on that day.');
    transaction(() => {
      run(`UPDATE week_slots SET start_time = ?, is_changed = CASE WHEN is_added = 1 THEN 0 ELSE 1 END, updated_at = datetime('now') WHERE id = ?`, time, slot.id);
      refreshMeetingFromSlot(slot.id);
    });
    return weekDetail(requireWeek(slot.week_id));
  });

  // Same for a meeting that has no slot (imported from Excel).
  r.put('/api/meetings/:id/time', ({ params, body }) => {
    const m = get('SELECT * FROM meetings WHERE id = ?', Number(params.id));
    if (!m) throw notFound('This meeting no longer exists.');
    const time = requireTime(body.time);
    if (m.week_slot_id) throw bad('Please change the time of the slot.');
    run("UPDATE meetings SET start_time = ?, updated_at = datetime('now') WHERE id = ?", time, m.id);
    return { ok: true };
  });

  // Not available this week (or, with ?template=1, also remove it from the regular template).
  r.delete('/api/week-slots/:id', ({ params, query }) => {
    const slot = requireWeekSlot(params.id);
    requireDraft({ status: slot.week_status });
    const booked = get('SELECT student_name FROM meetings WHERE week_slot_id = ?', slot.id);
    if (booked) throw bad(`This slot is booked for ${booked.student_name}. Move or remove her booking first.`);
    transaction(() => {
      if (query.get('template') === '1' && slot.template_slot_id) run('DELETE FROM template_slots WHERE id = ?', slot.template_slot_id);
      if (slot.is_added || query.get('template') === '1') run('DELETE FROM week_slots WHERE id = ?', slot.id);
      else run("UPDATE week_slots SET is_removed = 1, updated_at = datetime('now') WHERE id = ?", slot.id);
    });
    return weekDetail(requireWeek(slot.week_id));
  });

  r.post('/api/week-slots/:id/restore', ({ params }) => {
    const slot = requireWeekSlot(params.id);
    requireDraft({ status: slot.week_status });
    run("UPDATE week_slots SET is_removed = 0, updated_at = datetime('now') WHERE id = ?", slot.id);
    attachMeetings(slot.week_id);
    return weekDetail(requireWeek(slot.week_id));
  });

  // ---------- publishing (stage 4) ----------
  r.get('/api/weeks/:id/print-data', ({ params }) => printData(requireWeek(params.id)));

  r.post('/api/weeks/:id/publish', ({ params, user }) => {
    const week = requireWeek(params.id);
    if (!get('SELECT 1 FROM meetings WHERE week_id = ?', week.id)) throw bad('There are no meetings to publish yet.');
    const version = transaction(() => publishWeek(week, user));
    return { version, ...printData(requireWeek(week.id)) };
  });

  // ---------- booking ----------
  r.get('/api/weeks/:id/students', ({ params }) => ({ students: studentPriorities(requireWeek(params.id)) }));

  r.post('/api/meetings', ({ body }) => {
    const id = transaction(() => bookMeeting({ slotId: body.slotId, studentId: body.studentId, force: !!body.force, lastMinute: !!body.lastMinute }));
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', id) };
  });

  r.put('/api/meetings/:id', ({ params, body }) => {
    transaction(() => {
      if (body.slotId) moveMeeting(params.id, body.slotId, !!body.force, !!body.lastMinute);
      else if (body.studentId) changeStudent(params.id, body.studentId, !!body.force);
      else throw bad('Nothing to change.');
    });
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', Number(params.id)) };
  });

  // Last-minute changes on a finalized / published week.
  r.post('/api/meetings/:id/bump', ({ params, body }) => {
    transaction(() => bumpMeeting(params.id, body));
    return { ok: true };
  });
  r.post('/api/meetings/:id/replace', ({ params, body }) => {
    const id = transaction(() => replaceStudent(params.id, { ...body, force: !!body.force }));
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', id) };
  });

  r.delete('/api/meetings/:id', ({ params }) => { removeMeeting(params.id); return { ok: true }; });

  r.post('/api/meetings/:id/status', ({ params, body }) => {
    if (body.actualDate && !isIsoDate(body.actualDate)) throw bad('Please enter a valid date.');
    setMeetingStatus(params.id, body);
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', Number(params.id)) };
  });

  // A student's meeting history (student record).
  r.get('/api/students/:id/meetings', ({ params }) => ({
    meetings: all(MEETING_SELECT + ' WHERE m.student_id = ? ORDER BY m.meeting_date DESC, m.start_time DESC, m.id DESC', Number(params.id)), // every meeting she ever had
  }));
}
