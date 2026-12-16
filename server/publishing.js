// Stage 4: publishing - snapshots of a published week, and what changed since.
import { all, get, run } from './db.js';
import { MEETING_SELECT, weekSummary } from './scheduling.js';

const ACTIVE = m => m.status !== 'rs' && m.status !== 'rsa';
const snapItem = m => ({
  id: m.id, studentId: m.studentId, studentName: m.studentName, className: m.className,
  mech: m.mechanechesName, mechanechesId: m.mechanechesId, room: m.roomName, date: m.date, time: m.time, status: m.status,
});

export function weekMeetings(weekId) {
  return all(MEETING_SELECT + ' WHERE m.week_id = ? ORDER BY m.meeting_date, m.start_time, m.id', weekId);
}

export function publications(weekId) {
  return all(`SELECT id, version, published_at AS publishedAt, published_by AS publishedBy,
    json_array_length(snapshot) AS meetings FROM week_publications WHERE week_id = ? ORDER BY version`, weekId);
}

export function latestSnapshot(weekId) {
  const p = get('SELECT version, published_at AS publishedAt, snapshot FROM week_publications WHERE week_id = ? ORDER BY version DESC LIMIT 1', weekId);
  return p ? { version: p.version, publishedAt: p.publishedAt, items: JSON.parse(p.snapshot) } : null;
}

/** Save the week as it is now as a new published version (and mark the week Published). */
export function publishWeek(week, user) {
  const items = weekMeetings(week.id).filter(ACTIVE).map(snapItem);
  const version = (get('SELECT MAX(version) AS v FROM week_publications WHERE week_id = ?', week.id).v || 0) + 1;
  run('INSERT INTO week_publications (week_id, version, published_by, snapshot) VALUES (?, ?, ?, ?)',
    week.id, version, user?.displayName || '', JSON.stringify(items));
  run("UPDATE weeks SET status = 'published', updated_at = datetime('now') WHERE id = ?", week.id);
  return version;
}

/**
 * What changed since the latest published version:
 *  added:     meetings that were not in it (new girl / new slot)
 *  changed:   same meeting, different day / time / Mechaneches / room  -> {id: old values}
 *  cancelled: meetings that were published but are now taken off (RS) or removed -> with movedTo if she was re-booked
 */
export function changesSince(weekId, meetings = weekMeetings(weekId)) {
  const snap = latestSnapshot(weekId);
  if (!snap) return null;
  const byId = new Map(meetings.map(m => [m.id, m]));
  const snapById = new Map(snap.items.map(s => [s.id, s]));
  const added = [], changed = {}, cancelled = [];
  for (const m of meetings.filter(ACTIVE)) {
    const s = snapById.get(m.id);
    if (!s) added.push(m.id);
    else if (s.date !== m.date || s.time !== m.time || s.mechanechesId !== m.mechanechesId || s.room !== m.roomName) {
      changed[m.id] = { date: s.date, time: s.time, mech: s.mech, room: s.room };
    }
  }
  for (const s of snap.items) {
    const m = byId.get(s.id);
    if (m && ACTIVE(m)) continue;
    const again = meetings.find(x => x.studentId === s.studentId && x.id !== s.id && ACTIVE(x));
    cancelled.push({ ...s, reason: m?.rsReason || '', note: m?.rsNote || '', movedTo: again ? { date: again.date, time: again.time, mech: again.mechanechesName } : null });
  }
  return { version: snap.version, publishedAt: snap.publishedAt, added, changed, cancelled,
    count: added.length + Object.keys(changed).length + cancelled.length };
}

/** Everything the print documents need. */
export function printData(week) {
  const meetings = weekMeetings(week.id);
  return {
    week: weekSummary(week),
    meetings,
    publications: publications(week.id),
    changes: changesSince(week.id, meetings),
    mechanchos: all('SELECT id, short_name AS shortName, display_name AS displayName FROM mechanchos ORDER BY short_name COLLATE NOCASE'),
  };
}
