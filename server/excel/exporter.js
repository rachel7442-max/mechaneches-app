// Excel export. Sheet and column names are chosen so the importer can read these files back in.
import ExcelJS from 'exceljs';
import { all } from '../db.js';
import { DAYS, formatTime } from '../util.js';
import { currentYearStart } from '../years.js';
import { payrollReport, addPayrollSheets } from '../routes/reports.js';
import { today } from '../dates.js';

const yesNo = v => (v ? 'Yes' : 'No');

export function addSheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width || 18 }));
  for (const r of rows) ws.addRow(r);
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  ws.eachRow(row => { row.alignment = { vertical: 'top', wrapText: true }; });
  return ws;
}

function studentsSheet(wb) {
  const rows = all(`SELECT s.*, m.short_name AS mech, m.display_name AS mech_display FROM students s
    LEFT JOIN mechanchos m ON m.id = s.mechaneches_id
    ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, s.id`);
  const cols = [
    { header: 'First', key: 'first', width: 16 }, { header: 'Last', key: 'last', width: 18 },
    { header: 'Class', key: 'cls', width: 9 }, { header: 'Mechaneches', key: 'mech', width: 16 },
    { header: 'Mechaneches Display Name', key: 'mechDisplay', width: 24 },
  ];
  addSheet(wb, 'Students', cols, rows.map(s => ({
    first: s.first_name, last: s.last_name, cls: s.class_name, mech: s.mech || '', mechDisplay: s.mech_display || '',
  })));
}

function mechanchosSheet(wb) {
  const rows = all(`SELECT m.*, (SELECT COUNT(*) FROM students s WHERE s.mechaneches_id = m.id AND s.active = 1) AS n
    FROM mechanchos m ORDER BY m.short_name COLLATE NOCASE`);
  addSheet(wb, 'Mechanchos', [
    { header: 'Short Name', key: 'short', width: 16 }, { header: 'First Initial', key: 'initial', width: 12 }, { header: 'Display Name', key: 'display', width: 24 },
    { header: 'Phone', key: 'phone', width: 16 }, { header: 'Email', key: 'email', width: 28 },
    { header: 'Notes', key: 'notes', width: 36 }, { header: 'Active', key: 'active', width: 9 },
    { header: 'Active Students', key: 'n', width: 16 },
  ], rows.map(m => ({ short: m.short_name, initial: m.first_initial, display: m.display_name, phone: m.phone, email: m.email, notes: m.notes, active: yesNo(m.active), n: m.n })));
}

function roomsSheet(wb) {
  const rows = all('SELECT * FROM rooms ORDER BY name COLLATE NOCASE');
  addSheet(wb, 'Rooms', [
    { header: 'Room', key: 'name', width: 28 }, { header: 'Restrictions', key: 'restrictions', width: 44 },
    { header: 'Active', key: 'active', width: 9 },
  ], rows.map(r => ({ name: r.name, restrictions: r.restrictions, active: yesNo(r.active) })));
}

function templatesSheet(wb) {
  const rows = all(`SELECT t.name AS template, s.*, m.short_name AS mech, m.display_name AS mech_display, r.name AS room
    FROM template_slots s JOIN availability_templates t ON t.id = s.template_id
    LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN rooms r ON r.id = s.room_id
    ORDER BY t.name COLLATE NOCASE, s.day_of_week, s.start_time, m.short_name, s.id`);
  addSheet(wb, 'Template Slots', [
    { header: 'Template', key: 'template', width: 16 }, { header: 'Day', key: 'day', width: 12 },
    { header: 'Period', key: 'period', width: 8 }, { header: 'Time', key: 'time', width: 10 },
    { header: 'Mechaneches', key: 'mech', width: 16 }, { header: 'Mechaneches Display Name', key: 'mechDisplay', width: 24 },
    { header: 'Room', key: 'room', width: 26 },
  ], rows.map(s => ({
    template: s.template, day: DAYS[s.day_of_week], period: s.period, time: formatTime(s.start_time),
    mech: s.mech || '', mechDisplay: s.mech_display || '', room: s.room || '',
  })));
}

const RS_TEXT = { student_absent: "Student absent", mechaneches_absent: "Mechaneches absent", schedule_change: "Schedule change", teacher_overtime: "Teacher overtime", other: "Other reason" };

const MON = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
const shortDate = s => `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}`; // "Oct. 12" like the Meeting Tracker sheet
// soft colours for the Mechaneches column (like the coloured names in the Meeting Tracker sheet)
const MECH_COLORS = ['FFDCE6F2', 'FFC6EFCE', 'FFFFD9E6', 'FFFFFFB3', 'FFCCF2FF', 'FFE4D7F5', 'FFFFE0C2', 'FFD9F2D9', 'FFF2DCDB', 'FFDDEBF7', 'FFEDEDED', 'FFFCE4D6'];
const thin = { style: 'thin', color: { argb: 'FFD0D0D0' } };

/**
 * "Meeting Tracker" layout (like the Master grid): one alphabetical list (by last name) - Name | Class | Mechaneches -
 * then every meeting date of the girl along the same row (oldest first).
 * Plain date = it happened; red "RS" = it did not happen; orange "?" = not marked yet.
 * Default: the current school year, meetings that are past (date <= today) or already marked.
 * Archived years: from / to (the girls then come from the meetings themselves).
 */
function meetingsSheet(wb, { from, to, onlyDone = false, sheetName = 'Meeting Tracker' } = {}) {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const archived = from !== undefined;
  const start = from ?? currentYearStart();
  const meetings = all(`SELECT m.*, me.short_name AS mech_short FROM meetings m LEFT JOIN mechanchos me ON me.id = m.mechaneches_id
    WHERE (m.meeting_date <= ? OR m.status <> 'scheduled') AND m.meeting_date >= ? AND (? IS NULL OR m.meeting_date < ?)
    ORDER BY m.meeting_date, m.start_time, m.id`, today, start, to ?? null, to ?? null);

  // The girls: current students (even without meetings), or for an archived year the girls in its meetings.
  const girls = new Map();
  if (!archived) {
    for (const s of all(`SELECT s.id, s.first_name, s.last_name, s.class_name, m.short_name AS mech FROM students s
      LEFT JOIN mechanchos m ON m.id = s.mechaneches_id WHERE s.active = 1`)) {
      girls.set(`id${s.id}`, { name: `${s.first_name} ${s.last_name}`, last: s.last_name, cls: s.class_name, mech: s.mech || '', meetings: [] });
    }
  }
  for (const m of meetings) {
    const key = m.student_id && girls.has(`id${m.student_id}`) ? `id${m.student_id}` : (archived ? `n${m.student_name}|${m.class_name}` : null);
    if (!key) continue; // a girl who is no longer a student this year
    if (!girls.has(key)) girls.set(key, { name: m.student_name, last: m.student_name.split(' ').pop(), cls: m.class_name, mech: '', meetings: [] });
    const g = girls.get(key);
    if (archived && !g.mech) g.mech = m.mech_short || stripName(m.mechaneches_name);
    g.meetings.push(m);
  }

  if (onlyDone) for (const g of girls.values()) g.meetings = g.meetings.filter(m => m.status === 'completed');
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  const classes = ['Class']; // one alphabetical list (the user did not want separate blocks per class)
  const mechNames = [...new Set([...girls.values()].map(g => g.mech).filter(Boolean))].sort();
  const mechColor = Object.fromEntries(mechNames.map((n, i) => [n, MECH_COLORS[i % MECH_COLORS.length]]));
  let col = 1, maxRow = 1;
  for (const cls of classes) {
    const list = [...girls.values()]
      .sort((a, b) => a.last.localeCompare(b.last) || a.name.localeCompare(b.name));
    const dateCols = Math.max(4, ...list.map(g => g.meetings.length));
    // header
    ['Name', cls, 'Mechaneches'].forEach((h, i) => {
      const c = ws.getCell(1, col + i);
      c.value = i === 1 && /^\d+$/.test(cls) ? Number(cls) : h;
      c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA5A5A5' } }; c.border = { bottom: thin };
    });
    for (let k = 0; k < dateCols; k++) { const c = ws.getCell(1, col + 3 + k); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA5A5A5' } }; }
    ws.getColumn(col).width = 22; ws.getColumn(col + 1).width = 6; ws.getColumn(col + 2).width = 13;
    for (let k = 0; k < dateCols; k++) ws.getColumn(col + 3 + k).width = 10;
    // girls
    list.forEach((g, i) => {
      const r = i + 2;
      ws.getCell(r, col).value = g.name;
      ws.getCell(r, col + 1).value = /^\d+$/.test(g.cls) ? Number(g.cls) : g.cls;
      const mc = ws.getCell(r, col + 2); mc.value = g.mech;
      if (g.mech) mc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: mechColor[g.mech] } };
      g.meetings.forEach((m, k) => {
        const c = ws.getCell(r, col + 3 + k);
        const date = shortDate(m.status === 'completed' ? m.actual_date || m.meeting_date : m.meeting_date);
        if (m.status === 'completed') c.value = date;
        else if (m.status === 'scheduled') { c.value = `${date} ?`; c.font = { color: { argb: 'FFC55A00' } }; }
        else {
          c.value = `${date} RS`; c.font = { color: { argb: 'FFC00000' }, bold: true };
          const why = [RS_TEXT[m.rs_reason], m.rs_note].filter(Boolean).join(': ');
          if (why) c.note = why;
        }
      });
      for (let k = 0; k < 3 + dateCols; k++) ws.getCell(r, col + k).border = { bottom: thin };
      maxRow = Math.max(maxRow, r);
    });
    col += 3 + dateCols + 1; // one empty column between classes
  }
  const legend = ws.getCell(maxRow + 2, 1);
  legend.value = onlyDone ? 'Only the meetings that happened' : 'Date = the meeting happened   ·   "RS" (red) = it did not happen (hover for the reason)   ·   "?" (orange) = not marked yet';
  legend.font = { italic: true, color: { argb: 'FF666666' } };
}

const stripName = n => String(n || '').replace(/^(mrs|mr|ms|miss|rebbetzin|rabbi|morah|dr)\.?\s+/i, '');

function notesSheet(wb) {
  const rows = all(`SELECT n.*, s.first_name, s.last_name, m.short_name AS mech FROM notes n
    LEFT JOIN students s ON s.id = n.student_id LEFT JOIN mechanchos m ON m.id = n.mechaneches_id
    ORDER BY COALESCE(n.note_date, substr(n.created_at, 1, 10)), n.id`);
  addSheet(wb, 'Notes', [
    { header: 'Date', key: 'date', width: 12 }, { header: 'Girl', key: 'girl', width: 22 }, { header: 'Mechaneches', key: 'mech', width: 16 },
    { header: 'Note', key: 'text', width: 60 }, { header: 'Status', key: 'status', width: 12 }, { header: 'Written', key: 'created', width: 12 },
  ], rows.map(n => ({
    date: n.note_date || '', girl: n.first_name ? `${n.first_name} ${n.last_name}` : '', mech: n.mech || '',
    text: n.text, status: n.status, created: String(n.created_at || '').slice(0, 10),
  })));
}

/** First sheet of a finished school year's file: what it is. */
function aboutSheet(wb, yearName) {
  const ws = wb.addWorksheet('About');
  ws.getColumn(1).width = 90;
  ws.getCell('A1').value = `Mechaneches Meetings - school year ${yearName}`;
  ws.getCell('A1').font = { bold: true, size: 16 };
  ws.getCell('A2').value = `Saved by the app on ${new Date().toISOString().slice(0, 10)}, when the next school year was started.`;
  ws.getCell('A4').value = 'Students = the girls at the end of the year · Meeting Tracker = all meetings · Meetings - done = only the ones that happened';
  ws.getCell('A5').value = 'Notes = the notes written during the year · Mechanchos, Rooms, Template Slots = the setup at the end of the year';
  ws.getCell('A6').value = 'Payroll, Days = the payroll for the whole year (time per Mechaneches)';
}

/** what: students | mechanchos | rooms | templates | meetings | all | archive (a finished school year: yearName) */
export async function buildExport(what, { from, to, yearName = '' } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mechaneches Meeting Scheduling System';
  wb.created = new Date();
  if (what === 'archive') {   // a finished school year, kept when the next one starts (USER, Dec 2026)
    aboutSheet(wb, yearName);
    studentsSheet(wb, false); mechanchosSheet(wb); roomsSheet(wb); templatesSheet(wb);
    meetingsSheet(wb, {}); meetingsSheet(wb, { onlyDone: true, sheetName: 'Meetings - done' });
    notesSheet(wb);
    // Payroll for the whole year: after the new year starts the meetings are gone, so this is the only record.
    const from = currentYearStart() === '0000-01-01' ? '2000-01-01' : currentYearStart();
    if (from <= today()) addPayrollSheets(wb, payrollReport(new URLSearchParams({ from, to: today() }))); // a year that hasn't started has no payroll
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  if (what === 'students' || what === 'all') studentsSheet(wb);
  if (what === 'mechanchos' || what === 'all') mechanchosSheet(wb);
  if (what === 'rooms' || what === 'all') roomsSheet(wb);
  if (what === 'templates' || what === 'all') templatesSheet(wb);
  if (what === 'meetings' || what === 'all') meetingsSheet(wb, { from, to });
  if (!wb.worksheets.length) return null;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
