// Stage 5: reports - meetings report (filters) and payroll (time per Mechaneches per day). Screen + Excel.
import ExcelJS from 'exceljs';
import { all, get, run } from '../db.js';
import { bad, notFound, sendFile } from '../http.js';
import { isIsoDate, today } from '../dates.js';
import { formatTime, stripTitle } from '../util.js';
import { addSheet } from '../excel/exporter.js';

const STATUS_TEXT = { completed: 'Completed', scheduled: 'Scheduled', rs: 'RS', rsa: 'RSA' };
const RS_TEXT = { student_absent: 'Student absent', mechaneches_absent: 'Mechaneches absent', schedule_change: 'Schedule change', teacher_overtime: 'Teacher overtime', other: 'Other' };
const EFFECTIVE = "COALESCE(CASE WHEN m.status = 'completed' THEN m.actual_date END, m.meeting_date)"; // the date that counts

function range(query) {
  const from = query.get('from'), to = query.get('to');
  if (!isIsoDate(from) || !isIsoDate(to)) throw bad('Please choose the dates.');
  if (from > to) throw bad('The start date is after the end date.');
  return { from, to };
}

/** Meetings report. status: all | completed | scheduled | rs (rs includes the old RSA). */
function meetingsReport(query) {
  const { from, to } = range(query);
  const where = [`${EFFECTIVE} BETWEEN ? AND ?`], params = [from, to];
  const st = query.get('status') || 'all';
  if (st === 'completed' || st === 'scheduled') where.push('m.status = ?'), params.push(st);
  else if (st === 'rs') where.push("m.status IN ('rs', 'rsa')");
  if (query.get('mechanechesId')) where.push('(m.mechaneches_id = ? OR m.assigned_mechaneches_id = ?)'), params.push(Number(query.get('mechanechesId')), Number(query.get('mechanechesId')));
  if (query.get('studentId')) where.push('m.student_id = ?'), params.push(Number(query.get('studentId')));
  return all(`SELECT m.id, ${EFFECTIVE} AS date, m.meeting_date AS scheduledDate, m.actual_date AS actualDate, m.student_name AS studentName,
    m.class_name AS className, m.period, m.start_time AS time, am.display_name AS assignedName, m.mechaneches_name AS metWith, m.is_request AS isRequest,
    m.status, m.rs_reason AS rsReason, m.rs_note AS rsNote, m.room_name AS room
    FROM meetings m LEFT JOIN mechanchos am ON am.id = m.assigned_mechaneches_id
    WHERE ${where.join(' AND ')} ORDER BY date, m.start_time, m.student_name, m.id`, ...params);
}

/**
 * Payroll (USER DECISIONS, Dec 2026): per Mechaneches, per day = from her FIRST booked meeting until 15 minutes after the
 * start of her LAST booked meeting (empty slots don't count). The whole day is paid even if some meetings didn't happen
 * because of her (they are listed). If she missed ALL her meetings that day (RS - Mechaneches absent): "didn't come",
 * with the times she was supposed to be there, no time paid. Girls taken off the schedule (last-minute) don't count.
 * Only days up to today. Each meeting can have an explanation (payroll_note).
 */
const EXTRA_MIN = 15;
// An empty time (meetings imported from Excel have none) is NO time - not midnight.
const toMin = t => { if (!t || !String(t).includes(':')) return null; const [h, m] = String(t).split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
const hhmm = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

export function payrollReport(query) {
  const { from, to } = range(query);
  const last = to < today() ? to : today();
  const mech = Number(query.get('mechanechesId')) || null;
  const rows = all(`SELECT m.id, m.mechaneches_id AS mechId, COALESCE(me.display_name, m.mechaneches_name) AS name, m.meeting_date AS date,
    m.start_time AS time, m.student_name AS studentName, m.status, m.rs_reason AS rsReason, m.rs_note AS rsNote, m.payroll_note AS note
    FROM meetings m LEFT JOIN mechanchos me ON me.id = m.mechaneches_id
    WHERE m.meeting_date BETWEEN ? AND ? AND (? IS NULL OR m.mechaneches_id = ?)
      AND NOT (m.status IN ('rs', 'rsa') AND m.week_slot_id IS NULL AND m.source = 'app')
    ORDER BY name, m.meeting_date, m.start_time, m.id`, from, last, mech, mech);
  const people = new Map();
  for (const r of rows) {
    const k = r.mechId ?? r.name;
    if (!people.has(k)) people.set(k, { id: r.mechId, name: r.name || '(no name)', minutes: 0, daysWorked: 0, daysAbsent: 0, daysNoTimes: 0, days: [] });
    const p = people.get(k);
    let day = p.days[p.days.length - 1];
    if (!day || day.date !== r.date) p.days.push(day = { date: r.date, meetings: [] });
    day.meetings.push({ id: r.id, time: r.time, studentName: r.studentName, status: r.status, rsReason: r.rsReason, rsNote: r.rsNote, note: r.note,
      herFault: (r.status === 'rs' || r.status === 'rsa') && r.rsReason === 'mechaneches_absent' });
  }
  for (const p of people.values()) {
    for (const d of p.days) {
      const times = d.meetings.map(m => toMin(m.time)).filter(t => t !== null);
      d.start = times.length ? hhmm(Math.min(...times)) : '';
      d.end = times.length ? hhmm(Math.max(...times) + EXTRA_MIN) : '';
      d.absent = d.meetings.every(m => m.herFault);
      d.noTimes = !times.length && !d.absent; // e.g. imported from Excel: the hours are unknown
      d.someNoTimes = times.length > 0 && times.length < d.meetings.length;
      d.minutes = !times.length || d.absent ? 0 : Math.max(...times) + EXTRA_MIN - Math.min(...times);
      d.missed = d.meetings.filter(m => m.herFault).length;
      d.unmarked = d.meetings.filter(m => m.status === 'scheduled').length;
      p.minutes += d.minutes;
      if (d.absent) p.daysAbsent++; else p.daysWorked++;
      if (d.noTimes) p.daysNoTimes++;
    }
  }
  const list = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { from, to, last, extraMinutes: EXTRA_MIN, totalMinutes: list.reduce((n, p) => n + p.minutes, 0),
    daysNoTimes: list.reduce((n, p) => n + p.daysNoTimes, 0), people: list };
}

/**
 * Administration (USER, Dec 2026): per Mechaneches, a table of HER girls with all their meetings in the dates (also the
 * ones with another Mechaneches - that teacher's initials), then "Other girls" = girls who met / are booked with her but
 * are not hers, with who asked for it (from Requests) if known. Counts under each table. Girls taken off a week
 * (last-minute) are not meetings, so they are left out.
 */
export function adminReport(query) {
  const { from, to } = range(query);
  const now = today();
  const only = Number(query.get('mechanechesId')) || null;
  const mechs = all(`SELECT id, display_name AS name, short_name AS last, first_initial AS fi, active FROM mechanchos
    WHERE (? IS NULL OR id = ?) ORDER BY short_name, id`, only, only);
  const girls = all(`SELECT id, first_name AS first, last_name AS last, class_name AS cls, mechaneches_id AS mid FROM students
    WHERE active = 1 ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE, id`);
  const meetings = all(`SELECT m.id, m.student_id AS sid, m.assigned_mechaneches_id AS aid, m.is_request AS isRequest, m.student_name AS studentName, m.class_name AS cls, ${EFFECTIVE} AS date,
    m.status, m.rs_reason AS rsReason, m.rs_note AS rsNote, m.mechaneches_id AS mid, m.mechaneches_name AS mname,
    me.display_name AS display, me.short_name AS mlast, me.first_initial AS fi
    FROM meetings m LEFT JOIN mechanchos me ON me.id = m.mechaneches_id
    WHERE ${EFFECTIVE} BETWEEN ? AND ? AND NOT (m.status IN ('rs', 'rsa') AND m.week_slot_id IS NULL AND m.source = 'app')
    ORDER BY date, m.start_time, m.id`, from, to);
  const mechName = new Map(all('SELECT id, display_name AS name FROM mechanchos ORDER BY id').map(x => [x.id, x.name]));
  const requests = all(`SELECT student_id AS sid, mechaneches_id AS mid, by_girl AS byGirl, by_mechaneches AS byMech
    FROM requests ORDER BY request_date, id`);
  const reqOf = new Map(); // "girl:mech" -> who asked
  for (const q of requests) {
    const k = `${q.sid}:${q.mid}`, o = reqOf.get(k) || { girl: false, mech: false };
    o.girl ||= !!q.byGirl; o.mech ||= !!q.byMech; reqOf.set(k, o);
  }
  const requestedBy = (sid, mid) => {
    const o = reqOf.get(`${sid}:${mid}`);
    return o ? [o.girl && 'girl', o.mech && 'Mechaneches'].filter(Boolean).join(' & ') || '?' : '';
  };
  const bySid = new Map();
  for (const m of meetings) if (m.sid != null) (bySid.get(m.sid) || bySid.set(m.sid, []).get(m.sid)).push(m);
  const initials = m => `${(m.fi || '').slice(0, 1)}${(m.mlast || stripTitle(m.mname || '')).slice(0, 1)}`.toUpperCase();
  const view = (m, own) => ({
    id: m.id, date: m.date, status: m.status, rsReason: m.rsReason, rsNote: m.rsNote,
    ...(m.mid !== own ? { other: initials(m), otherName: m.display || m.mname } : {}),
  });
  const counts = list => {
    // reasons: { student_absent: n, … } - only reasons that happened; no reason (imported) counts as 'other'
    const c = { meetings: 0, completed: 0, rs: 0, reasons: {}, unmarked: 0, booked: 0 };
    for (const m of list) {
      c.meetings++;
      if (m.status === 'completed') c.completed++;
      else if (m.status === 'rs' || m.status === 'rsa') {
        c.rs++;
        const k = RS_TEXT[m.rsReason] ? m.rsReason : 'other';
        c.reasons[k] = (c.reasons[k] || 0) + 1;
      } else if (m.date >= now) c.booked++; else c.unmarked++;
    }
    return c;
  };
  // Whose girl she was is decided PER MEETING (like the Meeting Tracker): a meeting is "hers" when it was booked as her
  // own girl's meeting (assigned_mechaneches_id at booking, not a request). So after New semester moves a girl to another
  // Mechaneches, her earlier meetings still count as her old Mechaneches's own girl - not as "Other girls".
  const wasHers = (m, id) => m.aid === id && !m.isRequest;
  const people = mechs.map(me => {
    const former = new Set(meetings.filter(m => m.sid != null && wasHers(m, me.id)).map(m => m.sid));
    const own = girls.filter(g => g.mid === me.id || former.has(g.id)).map(g => {
      const isNow = g.mid === me.id;
      const mine = bySid.get(g.id) || [];
      // her girl now: meetings booked while she belonged to ANOTHER Mechaneches (an earlier semester) are shown apart,
      // marked with who met her, and not counted for this Mechaneches. A girl who was hers before: only the meetings from then.
      const isOld = m => isNow && m.aid != null && m.aid !== me.id;
      const list = mine.filter(m => (isNow ? !isOld(m) : wasHers(m, me.id)));
      const old = mine.filter(isOld).map(m => ({ ...view(m, me.id), old: true, other: initials(m), otherName: m.display || m.mname }));
      const nowWith = !isNow && g.mid ? mechName.get(g.mid) || '' : '';
      return { id: g.id, name: `${g.last}, ${g.first}`, className: g.cls, ...(isNow ? {} : { before: true, nowWith }),
        old, meetings: list.map(m => view(m, me.id)), completed: list.filter(m => m.status === 'completed').length, list };
    });
    const ownIds = new Set(own.map(g => g.id));
    const others = new Map();
    for (const m of meetings) {
      if (m.mid !== me.id || (m.sid != null && ownIds.has(m.sid))) continue;
      const k = m.sid ?? `name:${m.studentName}`;
      if (!others.has(k)) {
        const g = m.sid != null ? girls.find(x => x.id === m.sid) : null;
        others.set(k, { id: m.sid, name: g ? `${g.last}, ${g.first}` : m.studentName, className: g ? g.cls : m.cls,
          requestedBy: m.sid != null ? requestedBy(m.sid, me.id) : '', meetings: [] });
      }
      others.get(k).meetings.push(view(m, me.id));
    }
    const otherList = [...others.values()].sort((a, b) => a.name.localeCompare(b.name));
    const withHer = meetings.filter(m => m.mid === me.id);
    const ownMeetings = own.flatMap(g => g.list);
    const ownCounts = counts(ownMeetings);
    for (const g of own) delete g.list;
    return {
      id: me.id, name: me.name, active: !!me.active, girls: own, others: otherList,
      ownSummary: { girls: own.length, ...ownCounts,
        average: own.length ? Math.round(ownCounts.completed / own.length * 10) / 10 : 0,
        withOthers: ownMeetings.filter(m => m.status === 'completed' && m.mid !== me.id).length,
        neverMet: own.filter(g => !g.completed).length },
      otherSummary: { girls: otherList.length, ...counts(otherList.flatMap(g => g.meetings)),
        requested: otherList.filter(g => g.requestedBy).length },
      total: counts(withHer),
    };
  }).filter(p => p.active || p.girls.length || p.others.length || p.total.meetings);
  return { from, to, today: now, people };
}

const duration = n => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

const asDate = s => (s ? new Date(`${s}T00:00:00Z`) : null);

/** The two payroll sheets (totals + days) - also in the end-of-year archive, because the year's meetings are deleted. */
export function addPayrollSheets(wb, p) {
  const sum = addSheet(wb, 'Payroll', [
    { header: 'Mechaneches', key: 'name', width: 26 }, { header: 'Days', key: 'days', width: 8 },
    { header: 'Time (h:mm)', key: 'time', width: 13 }, { header: 'Hours', key: 'hours', width: 9 }, { header: "Didn't come (days)", key: 'absent', width: 18 },
    { header: 'Days with hours unknown', key: 'unknown', width: 22 },
  ], [...p.people.map(x => ({ name: x.name, days: x.daysWorked, time: duration(x.minutes), hours: Math.round(x.minutes / 6) / 10, absent: x.daysAbsent || '', unknown: x.daysNoTimes || '' })),
    { name: 'Total', time: duration(p.totalMinutes), hours: Math.round(p.totalMinutes / 6) / 10 }]);
  sum.lastRow.font = { bold: true };
  const ws = addSheet(wb, 'Days', [
    { header: 'Mechaneches', key: 'name', width: 24 }, { header: 'Date', key: 'date', width: 13 },
    { header: 'From', key: 'from', width: 8 }, { header: 'To', key: 'to', width: 8 }, { header: 'Time (h:mm)', key: 'time', width: 12 },
    { header: 'Hours', key: 'hours', width: 8 }, { header: 'Remarks', key: 'remarks', width: 70 },
  ], p.people.flatMap(x => x.days.map(d => ({
    name: x.name, date: asDate(d.date), from: d.start, to: d.end, time: d.absent || d.noTimes ? '' : duration(d.minutes), hours: d.absent || d.noTimes ? '' : Math.round(d.minutes / 6) / 10,
    remarks: [
      d.noTimes ? 'Hours unknown (no meeting times - imported from Excel)' : '',
      d.someNoTimes ? 'Some meetings have no time - hours may be short' : '',
      d.absent ? `Didn't come (was supposed to be there ${d.start}-${d.end})` : '',
      ...(d.absent ? [] : d.meetings.filter(m => m.herFault).map(m => `${m.time} ${m.studentName}: didn't happen (Mechaneches absent)`)),
      d.unmarked ? `${d.unmarked} not marked yet` : '',
      ...d.meetings.filter(m => m.note).map(m => `${m.time} ${m.studentName}: ${m.note}`),
    ].filter(Boolean).join(' | '),
  }))));
  ws.getColumn('date').numFmt = 'mmm d, yyyy';
  ws.getColumn('remarks').alignment = { wrapText: true, vertical: 'top' };
}

export default function register(r) {
  r.get('/api/reports/meetings', ({ query }) => ({ meetings: meetingsReport(query) }));
  r.get('/api/reports/payroll', ({ query }) => payrollReport(query));
  r.get('/api/reports/admin', ({ query }) => adminReport(query));

  r.get('/api/reports/admin.xlsx', async ({ query, res }) => {
    const a = adminReport(query);
    const wb = new ExcelJS.Workbook();
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const text = m => `${MON[Number(m.date.slice(5, 7)) - 1]} ${Number(m.date.slice(8))}${m.other ? ` ${m.other}` : ''}${m.status === 'completed' ? '' : m.status === 'rs' || m.status === 'rsa' ? ' RS' : m.date >= a.today ? ' booked' : ' ?'}`;
    const rows = [];
    for (const p of a.people) {
      const s = p.ownSummary, o = p.otherSummary;
      for (const g of p.girls) rows.push({ mech: p.name, kind: g.before ? 'Earlier' : 'Her girl', name: g.name + (g.nowWith ? ` (now ${g.nowWith})` : ''), cls: g.className, req: '', n: g.completed,
        dates: [g.old.length ? `Earlier semester: ${g.old.map(text).join(', ')} |` : '', g.meetings.map(text).join(', ')].filter(Boolean).join(' ') });
      for (const g of p.others) rows.push({ mech: p.name, kind: 'Other girl', name: g.name, cls: g.className, req: g.requestedBy ? `By ${g.requestedBy}` : '', n: g.meetings.filter(m => m.status === 'completed').length, dates: g.meetings.map(text).join(', ') });
      const why = Object.entries(p.total.reasons).map(([k, n]) => `${n} ${RS_TEXT[k].toLowerCase()}`).join(', ');
      rows.push({ mech: p.name, kind: 'Total', name: `${p.total.completed} meetings held, ${s.girls} girls, average ${s.average}, ${p.total.rs} RS${why ? ` (${why})` : ''}, ${s.neverMet} never met, ${o.girls} other girls` });
    }
    const ws = addSheet(wb, 'Administration', [
      { header: 'Mechaneches', key: 'mech', width: 22 }, { header: '', key: 'kind', width: 11 }, { header: 'Name', key: 'name', width: 26 },
      { header: 'Class', key: 'cls', width: 8 }, { header: 'Requested', key: 'req', width: 22 }, { header: 'Held', key: 'n', width: 7 },
      { header: 'Meetings (with another Mechaneches: her initials)', key: 'dates', width: 80 },
    ], rows);
    ws.eachRow((row, i) => { if (i > 1 && row.getCell('kind').value === 'Total') row.font = { bold: true }; });
    sendFile(res, Buffer.from(await wb.xlsx.writeBuffer()), `Administration ${a.from} to ${a.to}.xlsx`);
  });

  r.get('/api/reports/meetings.xlsx', async ({ query, res }) => {
    const rows = meetingsReport(query);
    const wb = new ExcelJS.Workbook();
    // USER (Dec 2026): "Attendance" - no Mechaneches / Met with columns, with the time of the meeting
    const ws = addSheet(wb, 'Attendance', [
      { header: 'Date', key: 'date', width: 13 }, { header: 'Time', key: 'time', width: 10 }, { header: 'Period', key: 'period', width: 8 },
      { header: 'Name', key: 'student', width: 24 }, { header: 'Class', key: 'cls', width: 8 },
      { header: 'Status', key: 'status', width: 12 }, { header: 'RS reason', key: 'reason', width: 26 },
    ], rows.map(m => ({
      date: asDate(m.date), time: formatTime(m.time), period: m.period, student: m.studentName, cls: m.className, status: STATUS_TEXT[m.status] || m.status,
      reason: m.status === 'rs' || m.status === 'rsa' ? [RS_TEXT[m.rsReason], m.rsNote].filter(Boolean).join(': ') : '',
    })));
    ws.getColumn('date').numFmt = 'mmm d, yyyy';
    sendFile(res, Buffer.from(await wb.xlsx.writeBuffer()), `Attendance ${query.get('from')} to ${query.get('to')}.xlsx`);
  });

  // Payroll explanation for one meeting (e.g. "class trip").
  r.put('/api/meetings/:id/payroll-note', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM meetings WHERE id = ?', id)) throw notFound('This meeting no longer exists.');
    run("UPDATE meetings SET payroll_note = ?, updated_at = datetime('now') WHERE id = ?", String(body.note ?? '').trim().slice(0, 500), id);
    return { ok: true };
  });

  r.get('/api/reports/payroll.xlsx', async ({ query, res }) => {
    const p = payrollReport(query);
    const wb = new ExcelJS.Workbook();
    addPayrollSheets(wb, p);
    sendFile(res, Buffer.from(await wb.xlsx.writeBuffer()), `Payroll ${p.from} to ${p.to}.xlsx`);
  });
}
