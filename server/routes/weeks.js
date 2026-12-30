// Stage 2: weekly scheduling API.
import { all, get, run, transaction } from '../db.js';
import { bad, notFound, HttpError } from '../http.js';
import { clean, requireTime, intOrNull, DAYS, formatTime } from '../util.js';
import { isIsoDate, sundayOf, addDays, today } from '../dates.js';
import { currentYearStart } from '../years.js';
import { printData, publishWeek } from '../publishing.js';
import { tracked, weekChanges, logWeek } from '../changelog.js';
import {
  requireWeek, requireWeekWithCounts, requireDraft, openWeek, loadDay, weekSummariesFrom, studentPriorities, attachMeetings,
  SLOT_SELECT, MEETING_SELECT, bookMeeting, moveMeeting, changeStudent, removeMeeting, setMeetingStatus, bumpMeeting, replaceStudent, defaultTemplateId,
} from '../scheduling.js';

function slotBody(body) {
  const day = intOrNull(body.day);
  if (day === null || day < 0 || day > 5) throw bad('Please choose a day (Sunday to Friday).');
  const mech = intOrNull(body.mechanechesId);
  if (mech !== null && !get('SELECT id FROM mechanchos WHERE id = ?', mech)) throw bad('That Mechaneches no longer exists.');
  const room = intOrNull(body.roomId);
  if (room !== null && !get('SELECT id FROM rooms WHERE id = ?', room)) throw bad('That room no longer exists.');
  return { day, period: clean(body.period), time: requireTime(body.time), mech, room };
}

/** Same week, day, time and room already used by another slot (two Mechanchos in one room)? -> the warning text, else null.
 *  USER (Dec 2026): ask first. Call it inside the transaction that saves the slot. */
function weekRoomWarning(weekId, f, exceptId) {
  if (!f.room) return null;
  const others = all(`SELECT COALESCE(m.display_name, m.short_name, '') AS who, r.name AS room,
    (SELECT mt.student_name FROM meetings mt WHERE mt.week_slot_id = s.id AND mt.status IN ('scheduled', 'completed') ORDER BY mt.id LIMIT 1) AS girl
    FROM week_slots s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN rooms r ON r.id = s.room_id
    WHERE s.week_id = ? AND s.day_of_week = ? AND s.start_time = ? AND s.room_id = ? AND s.is_removed = 0 AND s.id <> ?
    ORDER BY s.id`, weekId, f.day, f.time, f.room, exceptId || 0);
  if (!others.length) return null;
  const who = others.map(o => `${o.who || 'a slot'}${o.girl ? ` (${o.girl})` : ''}`).join(' and ');
  return `${others[0].room} is already used at this time by ${who}.`;
}

/** USER rule: one Mechaneches can't have two slots at the same day + time in a week (names the slot in the way). */
function mechTwice(weekId, f, exceptId) {
  if (!f.mech) return;
  const other = get(`SELECT r.name AS room FROM week_slots s LEFT JOIN rooms r ON r.id = s.room_id
    WHERE s.week_id = ? AND s.day_of_week = ? AND s.start_time = ? AND s.mechaneches_id = ? AND s.is_removed = 0 AND s.id <> ?
    ORDER BY s.id LIMIT 1`, weekId, f.day, f.time, f.mech, exceptId || 0);
  if (other) throw bad(`This Mechaneches already has a slot at ${formatTime(f.time)} on ${DAYS[f.day]}${other.room ? ` (${other.room})` : ''}. Delete or change that one first.`);
}
const confirmFirst = warnings => new HttpError(409, 'Please confirm.', { needsConfirm: true, warnings });
function weekRoomClash(weekId, f, exceptId, force) {
  const w = !force && weekRoomWarning(weekId, f, exceptId);
  if (w) throw confirmFirst([w]);
}

function requireWeekSlot(id) {
  const s = get('SELECT ws.*, w.status AS week_status, w.template_id FROM week_slots ws JOIN weeks w ON w.id = ws.week_id WHERE ws.id = ?', Number(id));
  if (!s) throw notFound('This slot no longer exists.');
  return s;
}

/** After a booked slot's time/room/Mechaneches changed, keep its meeting's details in step. */
/** Copy the slot's day/time/room (and Mechaneches, unless keepMech: a "Change the Mechaneches" on the meeting must survive
 *  a later time or room change) onto her meeting. */
function refreshMeetingFromSlot(slotId, { keepMech = false } = {}) {
  const s = get(`SELECT ws.*, w.week_start, me.display_name AS mech, r.name AS room FROM week_slots ws JOIN weeks w ON w.id = ws.week_id
    LEFT JOIN mechanchos me ON me.id = ws.mechaneches_id LEFT JOIN rooms r ON r.id = ws.room_id WHERE ws.id = ?`, slotId);
  if (keepMech) {
    run(`UPDATE meetings SET room_id = ?, room_name = ?, meeting_date = ?, start_time = ?, period = ?, updated_at = datetime('now')
      WHERE week_slot_id = ?`, s.room_id, s.room || '', addDays(s.week_start, s.day_of_week), s.start_time, s.period, s.id);
    return;
  }
  run(`UPDATE meetings SET mechaneches_id = ?, mechaneches_name = ?, room_id = ?, room_name = ?, meeting_date = ?, start_time = ?, period = ?,
    is_request = CASE WHEN ? IS NOT NULL AND ? IS NOT assigned_mechaneches_id THEN 1 ELSE 0 END, updated_at = datetime('now')
    WHERE week_slot_id = ?`, s.mechaneches_id, s.mech || '', s.room_id, s.room || '', addDays(s.week_start, s.day_of_week),
  s.start_time, s.period, s.mechaneches_id, s.mechaneches_id, s.id);
}

function weekDetail(id) {
  const { week, summary } = requireWeekWithCounts(id);
  // Previous week: girls not marked yet + RS girls to reschedule (one question).
  const prev = week.prevId ? all(MEETING_SELECT + ` WHERE m.week_id = ? AND m.status IN ('scheduled', 'rs', 'rsa') ORDER BY m.student_name, m.id`, week.prevId) : null;
  return {
    week: summary,
    slots: all(SLOT_SELECT + ' WHERE ws.week_id = ? ORDER BY ws.day_of_week, ws.start_time, me.short_name COLLATE NOCASE, ws.id', week.id),
    meetings: all(MEETING_SELECT + ' WHERE m.week_id = ? ORDER BY m.meeting_date, m.start_time, m.id', week.id),
    prevWeek: prev ? {
      id: week.prevId, weekStart: week.prevStart,
      unmarked: prev.filter(m => m.status === 'scheduled').length,
      rs: prev.filter(m => m.status !== 'scheduled'),
    } : null,
    nextWeekId: week.nextId || null,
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
    return { weeks, suggestedStart: suggested, today: today(), templates, defaultTemplateId: defaultTemplateId() };
  });

  r.post('/api/weeks', ({ body }) => {
    if (!isIsoDate(body.weekStart)) throw bad('Please choose the week.');
    const result = transaction(() => openWeek(body.weekStart, intOrNull(body.templateId), body.dayTemplates || {}));
    return result;
  });

  r.get('/api/weeks/:id', ({ params }) => weekDetail(params.id));

  r.put('/api/weeks/:id', ({ params, body, user }) => {
    const week = requireWeek(params.id);
    const status = body.status ?? week.status;
    if (!['draft', 'finalized', 'published'].includes(status)) throw bad('Unknown status.');
    transaction(() => {
      run("UPDATE weeks SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?",
        status, body.notes === undefined ? week.notes : String(body.notes).trim(), week.id);
      if (status !== week.status) logWeek(user, { draft: 'Back to draft', finalized: 'Finalized', published: 'Printed' }[status], week.id);
    });
    return weekDetail(week.id);
  });

  r.delete('/api/weeks/:id', ({ params }) => {
    const week = requireWeek(params.id);
    const done = get(`SELECT COUNT(*) AS n FROM meetings WHERE week_id = ? AND status <> 'scheduled'`, week.id).n;
    if (done) throw bad(`This week has ${done} meeting(s) marked Completed or RS, so it is part of the history and cannot be deleted.`);
    transaction(() => {
      run('DELETE FROM change_log WHERE week_id = ?', week.id); // a new week may get the same id later
      run('DELETE FROM weeks WHERE id = ?', week.id);
    });
    return { ok: true };
  });

  // Replace one day with a day from a template (e.g. Rosh Chodesh).
  r.post('/api/weeks/:id/load-day', ({ params, body }) => {
    const week = requireWeek(params.id);
    const day = intOrNull(body.day);
    if (day === null || day < 0 || day > 5) throw bad('Please choose a day.');
    const fromDay = intOrNull(body.fromDay) ?? day;
    const n = transaction(() => loadDay(week, day, intOrNull(body.templateId), fromDay));
    return { loaded: n, ...weekDetail(week.id) };
  });

  // ---------- week availability (changes for this week only, or also for the template) ----------
  r.post('/api/weeks/:id/slots', ({ params, body, user }) => {
    const week = requireWeek(params.id);
    if (!body.lastMinute) requireDraft(week); // last-minute changes may add a slot to a finalized / published week
    const f = slotBody(body);
    transaction(() => {
      mechTwice(week.id, f, 0);
      const roomWarning = !body.force && weekRoomWarning(week.id, f, 0);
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
        try {
          // the room was already asked about above (all slots in that room), so the booking doesn't ask again
          tracked(user, 'Booked', null, () => bookMeeting({ slotId, studentId: body.studentId, force: !!body.force, lastMinute: !!body.lastMinute, skipRoomCheck: true }));
        } catch (e) {
          // the booking asks too (e.g. she already has a meeting this week): one question with all the warnings
          if (roomWarning && e.details?.needsConfirm) throw confirmFirst([roomWarning, ...e.details.warnings]);
          throw e;
        }
      }
      if (roomWarning) throw confirmFirst([roomWarning]); // nothing is saved (the transaction is undone)
    });
    return weekDetail(week.id);
  });

  r.put('/api/week-slots/:id', ({ params, body, user }) => {
    const slot = requireWeekSlot(params.id);
    requireDraft({ status: slot.week_status });
    const f = slotBody(body);
    const booked = get('SELECT id FROM meetings WHERE week_slot_id = ?', slot.id);
    transaction(() => tracked(user, 'Slot changed', booked?.id, () => { // her meeting follows the slot: recorded in Changes
      // only refuse when this edit MAKES the clash (an older double can still get e.g. a new room)
      if (f.day !== slot.day_of_week || f.time !== slot.start_time || f.mech !== slot.mechaneches_id) mechTwice(slot.week_id, f, slot.id);
      weekRoomClash(slot.week_id, f, slot.id, body.force);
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
      refreshMeetingFromSlot(slot.id, { keepMech: (f.mech ?? null) === (slot.mechaneches_id ?? null) });
    }));
    return weekDetail(slot.week_id);
  });

  // Change only the time, from "Edit this week" (any week status). Her booking moves with the slot; the template is not changed.
  r.put('/api/week-slots/:id/time', ({ params, body, user }) => {
    const slot = requireWeekSlot(params.id);
    const time = requireTime(body.time);
    if (time === slot.start_time) return weekDetail(slot.week_id);
    mechTwice(slot.week_id, { day: slot.day_of_week, time, mech: slot.mechaneches_id }, slot.id);
    transaction(() => {
      weekRoomClash(slot.week_id, { day: slot.day_of_week, time, room: slot.room_id }, slot.id, body.force);
      const booked = get("SELECT id FROM meetings WHERE week_slot_id = ? AND status <> 'rs' AND status <> 'rsa'", slot.id);
      tracked(user, 'Time changed', booked?.id, () => {
        run(`UPDATE week_slots SET start_time = ?, is_changed = CASE WHEN is_added = 1 THEN 0 ELSE 1 END, updated_at = datetime('now') WHERE id = ?`, time, slot.id);
        refreshMeetingFromSlot(slot.id, { keepMech: true });
      });
    });
    return weekDetail(slot.week_id);
  });

  // Same for a meeting that has no slot (imported from Excel).
  r.put('/api/meetings/:id/time', ({ params, body, user }) => {
    const m = get('SELECT * FROM meetings WHERE id = ?', Number(params.id));
    if (!m) throw notFound('This meeting no longer exists.');
    const time = requireTime(body.time);
    if (m.week_slot_id) throw bad('Please change the time of the slot.');
    transaction(() => tracked(user, 'Time changed', m.id, () => { run("UPDATE meetings SET start_time = ?, updated_at = datetime('now') WHERE id = ?", time, m.id); }));
    return { ok: true };
  });

  // Who the meeting is (or was) with: e.g. another Mechaneches covered. Any week status; her own Mechaneches stays.
  r.put('/api/meetings/:id/mechaneches', ({ params, body, user }) => {
    const m = get('SELECT * FROM meetings WHERE id = ?', Number(params.id));
    if (!m) throw notFound('This meeting no longer exists.');
    const me = get('SELECT id, display_name FROM mechanchos WHERE id = ?', Number(body.mechanechesId));
    if (!me) throw bad('Please choose the Mechaneches.');
    if (m.meeting_date < currentYearStart()) throw bad('This meeting is from a past school year.');
    // She already has a girl at that date and time: ask first (like every other booking).
    const clash = m.start_time && get(`SELECT student_name FROM meetings WHERE mechaneches_id = ? AND meeting_date = ? AND start_time = ?
      AND id <> ? AND status IN ('scheduled', 'completed') LIMIT 1`, me.id, m.meeting_date, m.start_time, m.id);
    if (clash && !body.force) throw new HttpError(409, 'Please confirm.', { needsConfirm: true,
      warnings: [`${me.display_name} already has ${clash.student_name} at this time.`] });
    transaction(() => tracked(user, 'Mechaneches changed', m.id, () => {
      run("UPDATE meetings SET mechaneches_id = ?, mechaneches_name = ?, is_request = ?, updated_at = datetime('now') WHERE id = ?",
        me.id, me.display_name, m.assigned_mechaneches_id && m.assigned_mechaneches_id !== me.id ? 1 : 0, m.id);
    }));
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
    return weekDetail(slot.week_id);
  });

  r.post('/api/week-slots/:id/restore', ({ params, body }) => {
    const slot = requireWeekSlot(params.id);
    requireDraft({ status: slot.week_status });
    transaction(() => {
      mechTwice(slot.week_id, { day: slot.day_of_week, time: slot.start_time, mech: slot.mechaneches_id }, slot.id);
      weekRoomClash(slot.week_id, { day: slot.day_of_week, time: slot.start_time, room: slot.room_id }, slot.id, body.force);
      run("UPDATE week_slots SET is_removed = 0, updated_at = datetime('now') WHERE id = ?", slot.id);
      attachMeetings(slot.week_id);
    });
    return weekDetail(slot.week_id);
  });

  // ---------- publishing (stage 4) ----------
  r.get('/api/weeks/:id/print-data', ({ params }) => printData(requireWeek(params.id)));

  r.post('/api/weeks/:id/publish', ({ params, user }) => {
    const week = requireWeek(params.id);
    if (!get('SELECT 1 FROM meetings WHERE week_id = ?', week.id)) throw bad('There are no meetings to publish yet.');
    const version = transaction(() => { const v = publishWeek(week, user); logWeek(user, 'Printed', week.id, `Notice board, version ${v}`); return v; });
    return { version, ...printData(requireWeek(week.id)) };
  });

  // ---------- booking ----------
  r.get('/api/weeks/:id/students', ({ params }) => ({ students: studentPriorities(requireWeek(params.id)) }));

  r.get('/api/weeks/:id/changes', ({ params }) => ({ changes: weekChanges(requireWeek(params.id).id) }));

  r.post('/api/meetings', ({ body, user }) => {
    const id = transaction(() => tracked(user, 'Booked', null, () => bookMeeting({ slotId: body.slotId, studentId: body.studentId, force: !!body.force, lastMinute: !!body.lastMinute })));
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', id) };
  });

  r.put('/api/meetings/:id', ({ params, body, user }) => {
    transaction(() => {
      if (body.slotId) tracked(user, 'Moved', params.id, () => { moveMeeting(params.id, body.slotId, !!body.force, !!body.lastMinute); });
      else if (body.studentId) tracked(user, 'Girl changed', params.id, () => { changeStudent(params.id, body.studentId, !!body.force); });
      else throw bad('Nothing to change.');
    });
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', Number(params.id)) };
  });

  // Last-minute changes on a finalized / published week.
  r.post('/api/meetings/:id/bump', ({ params, body, user }) => {
    transaction(() => tracked(user, 'Taken off', params.id, () => { bumpMeeting(params.id, body); }));
    return { ok: true };
  });
  r.post('/api/meetings/:id/replace', ({ params, body, user }) => {
    const id = transaction(() => {
      let newId;
      tracked(user, 'Taken off', params.id, () => { newId = replaceStudent(params.id, { ...body, force: !!body.force }); });
      tracked(user, 'Booked', null, () => newId);
      return newId;
    });
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', id) };
  });

  r.delete('/api/meetings/:id', ({ params, user }) => {
    transaction(() => tracked(user, 'Removed', params.id, () => { removeMeeting(params.id); }));
    return { ok: true };
  });

  r.post('/api/meetings/:id/status', ({ params, body, user }) => {
    if (body.actualDate && !isIsoDate(body.actualDate)) throw bad('Please enter a valid date.');
    transaction(() => tracked(user, 'Status', params.id, () => { setMeetingStatus(params.id, body); }));
    return { meeting: get(MEETING_SELECT + ' WHERE m.id = ?', Number(params.id)) };
  });

  // A student's meeting history (student record).
  r.get('/api/students/:id/meetings', ({ params }) => ({
    meetings: all(MEETING_SELECT + ' WHERE m.student_id = ? ORDER BY m.meeting_date DESC, m.start_time DESC, m.id DESC', Number(params.id)), // every meeting she ever had
  }));
}
