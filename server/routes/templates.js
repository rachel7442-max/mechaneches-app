// Weekly availability templates and their slots.
import { all, get, run, transaction } from '../db.js';
import { bad, notFound, HttpError } from '../http.js';
import { clean, requireText, requireTime, intOrNull, formatTime, DAYS } from '../util.js';
import { defaultTemplateId } from '../scheduling.js';

const SLOT_SELECT = `SELECT s.id, s.template_id AS templateId, s.day_of_week AS day, s.period, s.start_time AS time,
  s.mechaneches_id AS mechanechesId, m.short_name AS mechanechesName, m.display_name AS mechanechesDisplayName, m.active AS mechanechesActive,
  s.room_id AS roomId, r.name AS roomName
  FROM template_slots s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN rooms r ON r.id = s.room_id`;
const SLOT_ORDER = ' ORDER BY s.day_of_week, s.start_time, m.short_name COLLATE NOCASE, s.id';

const TEMPLATE_SELECT = `SELECT t.id, t.name, t.description, t.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM template_slots s WHERE s.template_id = t.id) AS slotCount FROM availability_templates t`;

function requireTemplate(id) {
  const t = get(TEMPLATE_SELECT + ' WHERE t.id = ?', Number(id));
  if (!t) throw notFound('Template not found.');
  return t;
}

function slotFields(body) {
  const day = intOrNull(body.day);
  if (day === null || day < 0 || day > 5) throw bad('Please choose a day (Sunday to Friday).');
  const mech = intOrNull(body.mechanechesId);
  if (mech !== null && !get('SELECT id FROM mechanchos WHERE id = ?', mech)) throw bad('That Mechaneches no longer exists.');
  const room = intOrNull(body.roomId);
  if (room !== null && !get('SELECT id FROM rooms WHERE id = ?', room)) throw bad('That room no longer exists.');
  return [day, clean(body.period), requireTime(body.time), mech, room];
}

/** Same template, day, time and room already used by another slot (two Mechanchos in one room): ask first. */
function roomClash(templateId, [day, , time, , room], exceptId = 0, force) {
  if (!room || force) return;
  const other = get(`SELECT COALESCE(m.display_name, m.short_name, '') AS who, r.name AS room FROM template_slots s
    LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN rooms r ON r.id = s.room_id
    WHERE s.template_id = ? AND s.day_of_week = ? AND s.start_time = ? AND s.room_id = ? AND s.id <> ? ORDER BY s.id LIMIT 1`, templateId, day, time, room, exceptId);
  if (other) throw new HttpError(409, 'Please confirm.', { needsConfirm: true,
    warnings: [`${other.room} is already used at this time${other.who ? ` by ${other.who}` : ''}.`] });
}

/** One Mechaneches can't have two slots at the same day + time in one template. */
function mechTwice(templateId, [day, , time, mech], exceptId = 0) {
  if (!mech) return;
  const other = get(`SELECT COALESCE(m.display_name, m.short_name, '') AS who, r.name AS room FROM template_slots s
    LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN rooms r ON r.id = s.room_id
    WHERE s.template_id = ? AND s.day_of_week = ? AND s.start_time = ? AND s.mechaneches_id = ? AND s.id <> ? ORDER BY s.id LIMIT 1`, templateId, day, time, mech, exceptId);
  if (other) throw bad(`${other.who} already has a slot at ${formatTime(time)} on ${DAYS[day]}${other.room ? ` (${other.room})` : ''}.`);
}

const touch = id => run("UPDATE availability_templates SET updated_at = datetime('now') WHERE id = ?", id);

export default function register(r) {
  r.get('/api/templates', () => ({ templates: all(TEMPLATE_SELECT + ' ORDER BY t.name COLLATE NOCASE'), defaultTemplateId: defaultTemplateId() }));

  r.get('/api/templates/:id', ({ params }) => {
    const template = requireTemplate(params.id);
    return { template, slots: all(SLOT_SELECT + ' WHERE s.template_id = ?' + SLOT_ORDER, template.id) };
  });

  // Create a new template; optionally as a copy of another one.
  r.post('/api/templates', ({ body }) => {
    const name = requireText(body.name, 'Template name');
    if (get('SELECT id FROM availability_templates WHERE name = ? COLLATE NOCASE', name)) throw bad(`A template called "${name}" already exists.`);
    const copyFrom = intOrNull(body.copyFromId);
    if (copyFrom !== null) requireTemplate(copyFrom);
    const id = transaction(() => {
      const newId = Number(run('INSERT INTO availability_templates (name, description) VALUES (?, ?)', name, String(body.description ?? '').trim()).lastInsertRowid);
      if (copyFrom !== null) {
        run(`INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id)
          SELECT ?, day_of_week, period, start_time, mechaneches_id, room_id FROM template_slots WHERE template_id = ? ORDER BY id`, newId, copyFrom);
      }
      return newId;
    });
    return { template: requireTemplate(id) };
  });

  r.put('/api/templates/:id', ({ params, body }) => {
    const t = requireTemplate(params.id);
    const name = requireText(body.name, 'Template name');
    if (get('SELECT id FROM availability_templates WHERE name = ? COLLATE NOCASE AND id <> ?', name, t.id)) throw bad(`Another template is already called "${name}".`);
    run("UPDATE availability_templates SET name = ?, description = ?, updated_at = datetime('now') WHERE id = ?",
      name, String(body.description ?? '').trim(), t.id);
    return { template: requireTemplate(t.id) };
  });

  r.delete('/api/templates/:id', ({ params }) => {
    const t = requireTemplate(params.id);
    run('DELETE FROM availability_templates WHERE id = ?', t.id); // slots are deleted with it
    return { ok: true };
  });

  // Copy all slots of one day to another day (add to, or replace, that day's slots).
  r.post('/api/templates/:id/copy-day', ({ params, body }) => {
    const t = requireTemplate(params.id);
    const from = intOrNull(body.fromDay), to = intOrNull(body.toDay);
    if (from === null || to === null || from < 0 || from > 5 || to < 0 || to > 5) throw bad('Please choose both days.');
    if (from === to) throw bad('Please choose two different days.');
    const copied = transaction(() => {
      if (body.replace) run('DELETE FROM template_slots WHERE template_id = ? AND day_of_week = ?', t.id, to);
      const n = run(`INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id)
        SELECT template_id, ?, period, start_time, mechaneches_id, room_id FROM template_slots s WHERE template_id = ? AND day_of_week = ?
          AND NOT EXISTS (SELECT 1 FROM template_slots x WHERE x.template_id = s.template_id AND x.day_of_week = ?
            AND x.start_time = s.start_time AND x.mechaneches_id = s.mechaneches_id) ORDER BY id`, // never twice the same Mechaneches + time
      to, t.id, from, to).changes;
      touch(t.id);
      return n;
    });
    return { copied: Number(copied) };
  });

  r.post('/api/templates/:id/slots', ({ params, body }) => {
    const t = requireTemplate(params.id);
    const f = slotFields(body);
    mechTwice(t.id, f);
    roomClash(t.id, f, 0, body.force);
    const id = run('INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id) VALUES (?, ?, ?, ?, ?, ?)',
      t.id, ...f).lastInsertRowid;
    touch(t.id);
    return { slot: get(SLOT_SELECT + ' WHERE s.id = ?', id) };
  });

  r.put('/api/slots/:id', ({ params, body }) => {
    const slot = get('SELECT * FROM template_slots WHERE id = ?', Number(params.id));
    if (!slot) throw notFound('This slot no longer exists.');
    const f = slotFields(body);
    mechTwice(slot.template_id, f, slot.id);
    roomClash(slot.template_id, f, slot.id, body.force);
    run("UPDATE template_slots SET day_of_week = ?, period = ?, start_time = ?, mechaneches_id = ?, room_id = ?, updated_at = datetime('now') WHERE id = ?",
      ...f, slot.id);
    touch(slot.template_id);
    return { slot: get(SLOT_SELECT + ' WHERE s.id = ?', slot.id) };
  });

  r.delete('/api/slots/:id', ({ params }) => {
    const slot = get('SELECT * FROM template_slots WHERE id = ?', Number(params.id));
    if (!slot) throw notFound('This slot no longer exists.');
    run('DELETE FROM template_slots WHERE id = ?', slot.id);
    touch(slot.template_id);
    return { ok: true };
  });
}
