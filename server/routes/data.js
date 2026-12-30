// Students, Mechanchos, Rooms.
import { all, get, run, transaction } from '../db.js';
import { today } from '../dates.js';
import { currentYearStart, semesterStarts, markSemesterStart } from '../years.js';
import { bad, notFound, readBody } from '../http.js';
import { parseClassList, fullKey } from '../excel/importer.js';
import { clean, requireText, toBool, intOrNull, stripTitle, titleOf, printedName } from '../util.js';

const STUDENT_SELECT = `SELECT s.id, s.first_name AS firstName, s.last_name AS lastName, s.class_name AS className,
  s.mechaneches_id AS mechanechesId, m.short_name AS mechanechesName, m.display_name AS mechanechesDisplayName,
  s.active, s.updated_at AS updatedAt,
  (SELECT MAX(COALESCE(x.actual_date, x.meeting_date)) FROM meetings x WHERE x.student_id = s.id AND x.meeting_date >= (SELECT COALESCE(MAX(start_date), '0000-01-01') FROM school_years) AND x.status = 'completed') AS lastCompleted,
  (SELECT COUNT(*) FROM meetings x WHERE x.student_id = s.id AND x.meeting_date >= (SELECT COALESCE(MAX(start_date), '0000-01-01') FROM school_years) AND x.status = 'completed') AS completedCount,
  (SELECT COUNT(*) FROM meetings x WHERE x.student_id = s.id AND x.meeting_date >= (SELECT COALESCE(MAX(start_date), '0000-01-01') FROM school_years) AND x.status IN ('rs', 'rsa')) AS rsCount,
  (SELECT COUNT(*) FROM meetings x WHERE x.student_id = s.id AND x.meeting_date >= (SELECT COALESCE(MAX(start_date), '0000-01-01') FROM school_years) AND x.status = 'scheduled' AND x.meeting_date < date('now', 'localtime')) AS unmarkedCount,
  (SELECT MIN(x.meeting_date) FROM meetings x WHERE x.student_id = s.id AND x.meeting_date >= (SELECT COALESCE(MAX(start_date), '0000-01-01') FROM school_years) AND x.status = 'scheduled' AND x.meeting_date >= date('now', 'localtime')) AS nextBooked
  FROM students s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id`;
const STUDENT_ORDER = ' ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, s.id';

const MECH_SELECT = `SELECT m.id, m.short_name AS shortName, m.display_name AS displayName, m.title, m.first_initial AS firstInitial, m.phone, m.email, m.notes, m.active,
  (SELECT COUNT(*) FROM students s WHERE s.mechaneches_id = m.id AND s.active = 1) AS studentCount,
  (SELECT COUNT(*) FROM template_slots t WHERE t.mechaneches_id = m.id) AS slotCount
  FROM mechanchos m`;

const ROOM_SELECT = `SELECT r.id, r.name, r.restrictions, r.active,
  (SELECT COUNT(*) FROM template_slots t WHERE t.room_id = r.id) AS slotCount FROM rooms r`;

function checkMech(id) {
  const v = intOrNull(id);
  if (v !== null && !get('SELECT id FROM mechanchos WHERE id = ?', v)) throw bad('That Mechaneches no longer exists.');
  return v;
}

/** Meetings that haven't happened yet show her new class (passes, schedules). Past meetings are history: unchanged. */
function newClassOnComingMeetings(studentId, cls) {
  run(`UPDATE meetings SET class_name = ?, updated_at = datetime('now')
    WHERE student_id = ? AND status = 'scheduled' AND meeting_date >= ? AND class_name <> ?`, cls, studentId, today(), cls);
}

// A new name reaches the meetings still to come (passes, notice board); past / marked meetings keep the old one.
const COMING = `status = 'scheduled' AND meeting_date >= ?`;
function newNameOnComingMeetings(column, value, where, id) {
  run(`UPDATE meetings SET ${column} = ?, updated_at = datetime('now') WHERE ${where} = ? AND ${COMING} AND ${column} <> ?`, value, id, today(), value);
}

function studentFields(body) {
  return [
    requireText(body.firstName, 'First name'), requireText(body.lastName, 'Last name'),
    clean(body.className), checkMech(body.mechanechesId), '', // additional_info: USER removed it (Dec 2026), always empty
    1, // USER (Dec 2026): no inactive girls - a girl who left is deleted
  ];
}

function warnDuplicateStudent(first, last, exceptId = 0) {
  const d = get('SELECT id FROM students WHERE first_name = ? COLLATE NOCASE AND last_name = ? COLLATE NOCASE AND id <> ?', first, last, exceptId);
  if (d) throw bad(`A student called "${first} ${last}" already exists. Please search for her and edit that record instead.`);
}

function mechFields(body) {
  const shortName = requireText(body.shortName, 'Last name');
  // USER (Dec 2026): Title + first initial + last name; the printed name is "Title Lastname" (e.g. "Mrs. Levy").
  const title = body.title === undefined ? titleOf(body.displayName, shortName) : clean(body.title);
  const initial = clean(body.firstInitial).replace(/\.+$/, '').slice(0, 3);
  return [shortName, printedName(title, shortName), clean(body.phone), clean(body.email),
    String(body.notes ?? '').trim(), body.active === undefined ? 1 : toBool(body.active), title, initial];
}

export default function register(r) {
  // ---------- Students ----------
  r.get('/api/students', () => ({ students: all(STUDENT_SELECT + STUDENT_ORDER) }));

  r.post('/api/students', ({ body }) => {
    const f = studentFields(body);
    warnDuplicateStudent(f[0], f[1]);
    const id = run(`INSERT INTO students (first_name, last_name, class_name, mechaneches_id, additional_info, active)
      VALUES (?, ?, ?, ?, ?, ?)`, ...f).lastInsertRowid;
    return { student: get(STUDENT_SELECT + ' WHERE s.id = ?', id) };
  });

  r.put('/api/students/:id', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM students WHERE id = ?', id)) throw notFound('Student not found.');
    const f = studentFields(body);
    warnDuplicateStudent(f[0], f[1], id);
    transaction(() => {
      run(`UPDATE students SET first_name = ?, last_name = ?, class_name = ?, mechaneches_id = ?, additional_info = ?, active = ?,
        updated_at = datetime('now') WHERE id = ?`, ...f, id);
      newClassOnComingMeetings(id, f[2]);
      newNameOnComingMeetings('student_name', `${f[0]} ${f[1]}`, 'student_id', id);
    });
    return { student: get(STUDENT_SELECT + ' WHERE s.id = ?', id) };
  });

  // Students page = like the Master Grid's Meeting Tracker: every girl's meetings this school year (oldest first), one query.
  r.get('/api/students/tracker', () => {
    const meetings = {};
    // USER (Dec 2026): a meeting with a different Mechaneches than her own shows that teacher's initials ("RF").
    for (const m of all(`SELECT m.id, m.student_id AS sid, m.meeting_date AS date, m.actual_date AS actual, m.status, m.rs_reason AS rsReason,
      m.rs_note AS rsNote, m.is_request AS isRequest, m.mechaneches_id AS mid, m.assigned_mechaneches_id AS aid, m.mechaneches_name AS mname,
      me.first_initial AS fi, me.short_name AS last, me.display_name AS display
      FROM meetings m LEFT JOIN mechanchos me ON me.id = m.mechaneches_id
      WHERE m.student_id IS NOT NULL AND m.meeting_date >= ? ORDER BY m.meeting_date, m.start_time, m.id`, currentYearStart())) {
      const other = !!m.isRequest || (m.mid != null && m.aid != null && m.mid !== m.aid);
      const last = m.last || stripTitle(m.mname);
      (meetings[m.sid] ??= []).push({
        id: m.id, date: m.status === 'completed' && m.actual ? m.actual : m.date, status: m.status, rsReason: m.rsReason, rsNote: m.rsNote,
        ...(other ? { other: `${(m.fi || '').slice(0, 1)}${last.slice(0, 1)}`.toUpperCase(), otherName: m.display || m.mname } : {}),
      });
    }
    return { meetings, today: today(), semesters: semesterStarts() };
  });

  // New semester: Excel with Name + Class and/or Mechaneches -> what would change (nothing saved; the window then sends
  // /api/students/classes). Mechaneches matched by short name or display name, titles ignored ("Mrs. Levy" = "Levy").
  r.post('/api/students/classes/preview', async ({ req }) => {
    const buffer = await readBody(req, 25 * 1024 * 1024);
    if (!buffer.length) throw bad('The file is empty.');
    const rows = await parseClassList(buffer);
    const girls = all('SELECT id, first_name, last_name, class_name FROM students WHERE active = 1 ORDER BY last_name, first_name, id');
    const byKey = new Map(girls.map(g => [fullKey(g.first_name, g.last_name), g]));
    const mechKey = t => stripTitle(t).toLowerCase().replace(/\s+/g, ' ');
    const mechByName = new Map();
    for (const m of all('SELECT id, short_name, display_name FROM mechanchos ORDER BY active DESC, id')) {
      for (const n of [m.short_name, m.display_name]) if (n && !mechByName.has(mechKey(n))) mechByName.set(mechKey(n), m.id);
    }
    const seen = new Set(), notFound = [], classes = {}, mechs = {}, unknownMechs = new Set();
    for (const row of rows) {
      const g = byKey.get(row.key);
      if (!g) { notFound.push(row.name); continue; }
      if (row.className) { seen.add(g.id); classes[g.id] = row.className; }   // empty cell: leave it as it is
      if (row.mech) {
        const id = mechByName.get(mechKey(row.mech));
        seen.add(g.id);
        if (id) mechs[g.id] = id;
        else { const short = stripTitle(row.mech); mechs[g.id] = 'new:' + short; unknownMechs.add(short); }   // added on Save
      }
    }
    const notInFile = girls.filter(g => !seen.has(g.id)).map(g => `${g.first_name} ${g.last_name}`);
    return { classes, mechs, unknownMechs: [...unknownMechs], notFound, notInFile, rows: rows.length };
  }, { rawBody: true });

  // New semester: [{ id, className?, mechanechesId? }]. Only her record changes. Meetings keep the class and Mechaneches
  // they had (the tracker / history stay as they were); coming meetings show her new class on passes.
  r.post('/api/students/classes', ({ body }) => {
    // A Mechaneches from the file who isn't in the app yet is added (like the yearly girls-list upload does).
    const newMech = name => {
      const short = clean(stripTitle(name));
      if (!short) return null;
      const m = get('SELECT id FROM mechanchos WHERE short_name = ? COLLATE NOCASE', short);
      return m ? m.id : run("INSERT INTO mechanchos (short_name, display_name, phone, email, notes, active, title) VALUES (?, ?, '', '', '', 1, 'Mrs.')",
        short, `Mrs. ${short}`).lastInsertRowid;
    };
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (!changes.length) throw bad('Nothing was changed.');
    let n = 0;
    transaction(() => {
      for (const c of changes) {
        const id = Number(c.id);
        const s = get('SELECT class_name, mechaneches_id FROM students WHERE id = ?', id);
        if (!s) continue;
        let changed = false;
        if (c.className !== undefined) {
          const cls = clean(c.className);
          if (s.class_name !== cls) {
            run("UPDATE students SET class_name = ?, updated_at = datetime('now') WHERE id = ?", cls, id);
            newClassOnComingMeetings(id, cls);
            changed = true;
          }
        }
        if (c.mechanechesId !== undefined) {
          const m = /^new:/.test(String(c.mechanechesId)) ? newMech(String(c.mechanechesId).slice(4)) : checkMech(c.mechanechesId);
          if ((s.mechaneches_id ?? null) !== m) {
            run("UPDATE students SET mechaneches_id = ?, updated_at = datetime('now') WHERE id = ?", m, id);
            changed = true;
          }
        }
        if (changed) n++;
      }
      if (n) markSemesterStart(today()); // the Meeting Tracker starts a new block of columns here
    });
    return { changed: n };
  });

  // ---------- Mechanchos ----------
  r.get('/api/mechanchos', () => ({ mechanchos: all(MECH_SELECT + ' ORDER BY m.short_name COLLATE NOCASE') }));

  r.get('/api/mechanchos/:id', ({ params }) => {
    const m = get(MECH_SELECT + ' WHERE m.id = ?', Number(params.id));
    if (!m) throw notFound('Mechaneches not found.');
    const students = all(STUDENT_SELECT + ' WHERE s.mechaneches_id = ?' + STUDENT_ORDER, m.id);
    const slots = all(`SELECT s.id, s.day_of_week AS day, s.period, s.start_time AS time, t.name AS template, r.name AS room
      FROM template_slots s JOIN availability_templates t ON t.id = s.template_id LEFT JOIN rooms r ON r.id = s.room_id
      WHERE s.mechaneches_id = ? ORDER BY t.name COLLATE NOCASE, s.day_of_week, s.start_time, s.id`, m.id);
    // USER (Dec 2026): girls who met / are booked with her this school year but are not hers (requests, covering)
    const byGirl = new Map();
    for (const r of all(`SELECT mt.student_id AS id, mt.student_name AS name, mt.class_name AS className,
      COALESCE(mt.actual_date, mt.meeting_date) AS date
      FROM meetings mt LEFT JOIN students s ON s.id = mt.student_id
      WHERE mt.mechaneches_id = ? AND mt.status IN ('scheduled', 'completed') AND mt.meeting_date >= ?
        AND mt.student_id IS NOT NULL AND (s.mechaneches_id IS NULL OR s.mechaneches_id <> ?)
      ORDER BY mt.meeting_date, mt.id`, m.id, currentYearStart(), m.id)) {
      if (!byGirl.has(r.id)) byGirl.set(r.id, { id: r.id, name: r.name, className: r.className, dates: [] });
      byGirl.get(r.id).dates.push(r.date);
    }
    const others = [...byGirl.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { mechaneches: m, students, slots, others };
  });

  r.post('/api/mechanchos', ({ body }) => {
    const f = mechFields(body);
    if (get('SELECT id FROM mechanchos WHERE short_name = ? COLLATE NOCASE', f[0])) throw bad(`A Mechaneches with the last name "${f[0]}" already exists.`);
    const id = run('INSERT INTO mechanchos (short_name, display_name, phone, email, notes, active, title, first_initial) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ...f).lastInsertRowid;
    return { mechaneches: get(MECH_SELECT + ' WHERE m.id = ?', id) };
  });

  r.put('/api/mechanchos/:id', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM mechanchos WHERE id = ?', id)) throw notFound('Mechaneches not found.');
    const f = mechFields(body);
    if (get('SELECT id FROM mechanchos WHERE short_name = ? COLLATE NOCASE AND id <> ?', f[0], id)) throw bad(`Another Mechaneches already has the last name "${f[0]}".`);
    transaction(() => {
      run(`UPDATE mechanchos SET short_name = ?, display_name = ?, phone = ?, email = ?, notes = ?, active = ?, title = ?, first_initial = ?,
        updated_at = datetime('now') WHERE id = ?`, ...f, id);
      newNameOnComingMeetings('mechaneches_name', f[1], 'mechaneches_id', id);
    });
    return { mechaneches: get(MECH_SELECT + ' WHERE m.id = ?', id) };
  });

  // ---------- Rooms ----------
  r.get('/api/rooms', () => ({ rooms: all(ROOM_SELECT + ' ORDER BY r.name COLLATE NOCASE') }));

  r.post('/api/rooms', ({ body }) => {
    const name = requireText(body.name, 'Room name');
    if (get('SELECT id FROM rooms WHERE name = ? COLLATE NOCASE', name)) throw bad(`A room called "${name}" already exists.`);
    const id = run('INSERT INTO rooms (name, restrictions, active) VALUES (?, ?, ?)',
      name, String(body.restrictions ?? '').trim(), body.active === undefined ? 1 : toBool(body.active)).lastInsertRowid;
    return { room: get(ROOM_SELECT + ' WHERE r.id = ?', id) };
  });

  r.put('/api/rooms/:id', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM rooms WHERE id = ?', id)) throw notFound('Room not found.');
    const name = requireText(body.name, 'Room name');
    if (get('SELECT id FROM rooms WHERE name = ? COLLATE NOCASE AND id <> ?', name, id)) throw bad(`Another room is already called "${name}".`);
    transaction(() => {
      run(`UPDATE rooms SET name = ?, restrictions = ?, active = ?, updated_at = datetime('now') WHERE id = ?`,
        name, String(body.restrictions ?? '').trim(), toBool(body.active ?? 1), id);
      newNameOnComingMeetings('room_name', name, 'room_id', id);
    });
    return { room: get(ROOM_SELECT + ' WHERE r.id = ?', id) };
  });
}

// ---------- permanent delete (Settings). Past meetings keep the names (snapshots); links are cleared. ----------
export function registerDeletes(r) {
  // USER (Dec 2026): girls are NEVER deleted one by one (no delete button, no route). Only "Start a new school year"
  // removes girls who are not on the new list.
  r.delete('/api/mechanchos/:id', ({ params }) => {
    const m = get('SELECT id FROM mechanchos WHERE id = ?', Number(params.id));
    if (!m) throw notFound('Mechaneches not found.');
    run('DELETE FROM mechanchos WHERE id = ?', m.id); // her girls become "no Mechaneches"; her template slots lose the name
    return { ok: true };
  });
  r.delete('/api/rooms/:id', ({ params }) => {
    const room = get('SELECT id FROM rooms WHERE id = ?', Number(params.id));
    if (!room) throw notFound('Room not found.');
    run('DELETE FROM rooms WHERE id = ?', room.id);
    return { ok: true };
  });
}
