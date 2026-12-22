// Stage 5: reports - meetings report (filters) and payroll (time per Mechaneches per day). Screen + Excel.
import ExcelJS from 'exceljs';
import { all, get, run } from '../db.js';
import { bad, notFound, sendFile } from '../http.js';
import { isIsoDate, today } from '../dates.js';
import { formatTime } from '../util.js';
import { addSheet } from '../excel/exporter.js';

const STATUS_TEXT = { completed: 'Completed', scheduled: 'Scheduled', rs: 'RS', rsa: 'RSA' };
const RS_TEXT = { student_absent: 'Student absent', mechaneches_absent: 'Mechaneches absent', other: 'Other' };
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
