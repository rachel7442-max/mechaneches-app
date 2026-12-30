// Excel import: 1) parse the workbook, 2) build a plan (= the preview), 3) apply the plan.
// Understands the school's original workbook (sheets "DATA TAB" and "TEMPLATE")
// and the app's own exports (sheets "Students", "Mechanchos", "Rooms", "Template Slots").
import ExcelJS from 'exceljs';
import { all, run, get, transaction } from '../db.js';
import { clean, stripTitle, titleOf, parseDay, normalizeTime, DAYS } from '../util.js';
import { bad } from '../http.js';
import { parseMonthDay, nearestDate, sundayOf, addDays, today } from '../dates.js';
import { attachMeetings } from '../scheduling.js';

export const LEGACY_TEMPLATE_NAME = 'Regular';

// ---------- reading cells ----------

/** Plain value of a cell: unwraps formulas, rich text, hyperlinks. */
function raw(v) {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return raw(v.result);
    if (Array.isArray(v.richText)) return v.richText.map(r => r.text).join('');
    if ('text' in v) return raw(v.text);
    if ('error' in v) return '';
    return '';
  }
  return v ?? '';
}
const text = v => {
  const r = raw(v);
  return r instanceof Date ? (Number.isNaN(r.getTime()) ? '' : r.toISOString()) : clean(r); // a broken date cell = empty, not a crash
};
const headerKey = v => text(v).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Find the header row (within the first 5 rows) containing all required headers. Returns {rowNumber, cols}. */
function findHeader(ws, required) {
  for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
    const cols = {};
    ws.getRow(r).eachCell((cell, c) => { const k = headerKey(cell.value); if (k && !(k in cols)) cols[k] = c; });
    if (required.every(alts => alts.some(a => a in cols))) return { rowNumber: r, cols };
  }
  return null;
}
const col = (cols, ...alts) => { for (const a of alts) if (a in cols) return cols[a]; return null; };

const FULL_NAME_KEYS = ['name', 'fullname', 'names', 'student', 'students', 'studentname', 'studentsname', 'studentfullname',
  'girl', 'girls', 'girlname', 'girlsname'];

/**
 * Which columns of a header row hold the name, class and Mechaneches. Flexible (USER, Dec 2026): "Last, First",
 * "Student Name", "First Name"/"Last Name", "AM Class", "Mechanechet"... c = { headerKey: column }.
 */
function listColumns(c) {
  const keys = Object.keys(c);
  const find = test => { const k = keys.find(test); return k ? c[k] : null; };
  let cFirst = col(c, 'first', 'firstname', 'firstnames', 'givenname', 'name1');
  let cLast = col(c, 'last', 'lastname', 'surname', 'familyname', 'lastnames');
  // One column holding the whole name: "Last, First", "First Last", "Name", "Student"...
  let cFull = col(c, ...FULL_NAME_KEYS)
    ?? find(k => (k.includes('last') && k.includes('first')) || (k.includes('family') && k.includes('first')))
    ?? find(k => /(name|student|girl)/.test(k) && !/(mechan|teacher|display|class|room|user|file|sheet)/.test(k)
      && !['firstname', 'lastname', 'familyname'].includes(k));
  if (cFirst && cLast) cFull = null;   // separate First + Last columns win
  else { cFirst = null; cLast = null; }
  const cClass = col(c, 'newclass', 'class', 'amclass', 'classname', 'classes') ?? find(k => k.includes('class') && !k.includes('old'));
  const cMech = col(c, 'newmechaneches', 'mechaneches', 'mechanechesshortname')
    ?? find(k => k.includes('mechan') && !k.includes('display') && !k.includes('old'));
  return { cFirst, cLast, cFull, cClass, cMech };
}

/**
 * Find a student list's header row (first 10 rows).
 * namedSheet = sheet is "DATA TAB"/"Students": First + Last columns are enough.
 * Any other sheet must have a name column (full name, or First + Last) AND a Class AND a Mechaneches column,
 * so that other sheets (Meeting Tracker, weekly schedules...) are not mistaken for student lists.
 */
function findStudentHeader(ws, namedSheet) {
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const c = {};
    ws.getRow(r).eachCell((cell, i) => { const k = headerKey(cell.value); if (k && !(k in c)) c[k] = i; });
    const { cFirst, cLast, cFull, cClass, cMech } = listColumns(c);
    const cInfo = null, cActive = col(c, 'active'); // USER (Dec 2026): no "Additional info" any more - that column is ignored
    const hasNames = (cFirst && cLast) || cFull;
    if ((namedSheet && cFirst && cLast) || (hasNames && cClass && cMech)) {
      return { rowNumber: r, cFirst, cLast, cFull, cClass, cMech, cInfo, cActive };
    }
  }
  return null;
}

const ATTENDED = { y: 'completed', yes: 'completed', v: 'completed', x: 'completed', '✓': 'completed', '✔': 'completed', rs: 'rs', rsa: 'rsa' };

/**
 * "Yearly Schedule": blocks of columns side by side (Period | Time | Student | Class | Teacher | Date | Room | (Room) | Attended),
 * newest week first. Row 2 = "WEEK 8- November 22nd", then day headings and meeting rows.
 */
function parseYearlySchedule(ws, warnings) {
  const hdr = ws.getRow(1);
  const starts = [];
  hdr.eachCell((cell, i) => { if (headerKey(cell.value) === 'period') starts.push(i); });
  const byWeek = new Map();
  starts.forEach((s, bi) => {
    const end = (starts[bi + 1] || ws.columnCount + 1) - 1;
    const c = {};
    for (let i = s; i <= end; i++) { const k = headerKey(hdr.getCell(i).value); if (k) c[k] = c[k] && k !== 'attended' ? c[k] : i; }
    const title = text(ws.getRow(2).getCell(s).value);
    const md = parseMonthDay(title);
    if (!md || !c.time || !c.student) { warnings.push(`Yearly Schedule: could not read the week "${title || '(no title)'}" - skipped.`); return; }
    const weekStart = sundayOf(nearestDate(md, today()));
    if (!byWeek.has(weekStart)) byWeek.set(weekStart, { weekStart, title, meetings: [] });
    const week = byWeek.get(weekStart);
    let day = null;
    for (let r = 3; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const a = text(row.getCell(s).value);
      const d = parseDay(a);
      if (d !== null && !/^\d/.test(a)) { day = d; continue; }
      const student = text(row.getCell(c.student).value);
      if (!student) continue; // open slot
      const time = normalizeTime(raw(row.getCell(c.time).value));
      const dmd = c.date ? parseMonthDay(text(row.getCell(c.date).value)) : null;
      let date = dmd ? nearestDate(dmd, weekStart) : null;
      if (!date && day !== null) date = addDays(weekStart, day);
      if (!date || !time) { warnings.push(`Yearly Schedule "${title}" row ${r}: date or time missing for ${student} - skipped.`); continue; }
      const att = c.attended ? text(row.getCell(c.attended).value).toLowerCase() : '';
      const teacher = c.teacher ? text(row.getCell(c.teacher).value) : '';
      week.meetings.push({
        studentName: student, className: c.class ? text(row.getCell(c.class).value) : '',
        mechShort: stripTitle(teacher), mechDisplay: teacher, room: c.room ? text(row.getCell(c.room).value) : '',
        period: c.period ? text(row.getCell(c.period).value) : '', time, date,
        status: ATTENDED[att] || 'scheduled', attendedText: att, row: r,
      });
    }
  });
  return [...byWeek.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

/** Match key for a student: whole name, ignoring case and extra spaces (so the first/last split doesn't matter). */
export const fullKey = (first, last) => clean(`${first} ${last}`).toLowerCase();

/** "Rivka Leah Gold" -> ["Rivka Leah", "Gold"];  "Gold, Rivka Leah" -> ["Rivka Leah", "Gold"] */
function splitFullName(full) {
  const s = clean(full);
  if (s.includes(',')) {
    const [last, ...rest] = s.split(',');
    return [clean(rest.join(' ')), clean(last)];
  }
  const i = s.lastIndexOf(' ');
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
}

function parseActive(v) {
  const s = text(v).toLowerCase();
  if (s === '') return null;
  return ['no', 'n', 'false', '0', 'inactive'].includes(s) ? 0 : 1;
}

// ---------- parsing ----------

/**
 * End-of-semester class list: any sheet with a name column (full name, or First + Last) and a Class column.
 * Returns [{ key, name, className }] (key = fullKey, for matching girls by whole name).
 */
export async function parseClassList(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); }
  catch { throw bad('This file could not be read. Please choose an Excel file (.xlsx).'); }
  for (const ws of wb.worksheets) {
    if (ws.name.trim().toLowerCase().startsWith('meeting')) continue;
    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const c = {};
      ws.getRow(r).eachCell((cell, i) => { const k = headerKey(cell.value); if (k && !(k in c)) c[k] = i; });
      const { cFirst, cLast, cFull, cClass, cMech } = listColumns(c);
      if (!(cClass || cMech) || !((cFirst && cLast) || cFull)) continue;
      const rows = [];
      for (let i = r + 1; i <= ws.rowCount; i++) {
        const row = ws.getRow(i);
        const [first, last] = cFull ? splitFullName(text(row.getCell(cFull).value)) : [text(row.getCell(cFirst).value), text(row.getCell(cLast).value)];
        if (!first && !last) continue;
        rows.push({ key: fullKey(first, last), name: clean(`${first} ${last}`),
          className: cClass ? text(row.getCell(cClass).value) : '', mech: cMech ? text(row.getCell(cMech).value) : '' });
      }
      if (rows.length) return rows;
    }
  }
  throw bad('No list found. The file needs a title row with "Name" and "Class" and/or "Mechaneches".');
}

export async function parseWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); }
  catch { throw bad('This file could not be read. Please choose an Excel file (.xlsx).'); }

  const out = { students: null, mechanchos: null, rooms: null, templates: null, history: null, sheetsUsed: [], warnings: [] };
  const addTemplateSlots = (name, slot) => {
    out.templates ??= {};
    (out.templates[name] ??= []).push(slot);
  };

  for (const ws of wb.worksheets) {
    const sheet = ws.name.trim().toLowerCase();
    if (sheet.startsWith('meeting')) continue; // "Meeting Tracker" / "Meeting History" (export) are not imported

    // --- Original workbook: TEMPLATE sheet (weekly availability) ---
    if (sheet === 'template') {
      const h = findHeader(ws, [['period'], ['time']]);
      const c = h?.cols || {};
      const cPeriod = col(c, 'period') || 1, cTime = col(c, 'time') || 2;
      const cTeacher = col(c, 'teacher', 'mechaneches') || 5, cRoom = col(c, 'room') || 7;
      let day = null, count = 0;
      for (let r = (h?.rowNumber || 1) + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const a = text(row.getCell(1).value);
        if (!a && !text(row.getCell(cTime).value)) continue;
        if (/^week\b/i.test(a)) continue;                       // "WEEK 1- September 13th"
        const d = parseDay(a);
        if (d !== null && !/^\d/.test(a)) { day = d; continue; } // day heading row
        if (/^(saturday|shabbos|shabbat)/i.test(a)) { day = null; continue; }
        const time = normalizeTime(raw(row.getCell(cTime).value));
        if (!time) { if (a || text(row.getCell(cTeacher).value)) out.warnings.push(`TEMPLATE row ${r}: no valid time - skipped.`); continue; }
        if (day === null) { out.warnings.push(`TEMPLATE row ${r}: no day heading above it - skipped.`); continue; }
        const teacher = text(row.getCell(cTeacher).value);
        addTemplateSlots(LEGACY_TEMPLATE_NAME, {
          day, period: text(row.getCell(cPeriod).value), time,
          mechShort: teacher ? stripTitle(teacher) : '', mechDisplay: teacher,
          room: text(row.getCell(cRoom).value), row: r,
        });
        count++;
      }
      out.sheetsUsed.push(`${ws.name} (${count} weekly slots)`);
      continue;
    }

    // --- Original workbook: "Yearly Schedule" = past weeks side by side (meeting history) ---
    if (sheet === 'yearly schedule') {
      const weeks = parseYearlySchedule(ws, out.warnings);
      out.history = weeks;
      out.sheetsUsed.push(`${ws.name} (${weeks.reduce((n, w) => n + w.meetings.length, 0)} past meetings in ${weeks.length} weeks)`);
      continue;
    }

    // --- App export: Template Slots ---
    const tH = findHeader(ws, [['template'], ['day'], ['time']]);
    if (tH) {
      const c = tH.cols;
      let count = 0;
      for (let r = tH.rowNumber + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const tName = text(row.getCell(col(c, 'template')).value);
        if (!tName) continue;
        const day = parseDay(text(row.getCell(col(c, 'day')).value));
        const time = normalizeTime(raw(row.getCell(col(c, 'time')).value));
        if (day === null || !time) { out.warnings.push(`${ws.name} row ${r}: day or time missing/invalid - skipped.`); continue; }
        const cm = col(c, 'mechaneches', 'mechanechesshortname'), cd = col(c, 'mechanechesdisplayname', 'displayname');
        const cp = col(c, 'period'), cr = col(c, 'room');
        addTemplateSlots(tName, {
          day, time, period: cp ? text(row.getCell(cp).value) : '',
          mechShort: cm ? stripTitle(text(row.getCell(cm).value)) : '',
          mechDisplay: cd ? text(row.getCell(cd).value) : '',
          room: cr ? text(row.getCell(cr).value) : '', row: r,
        });
        count++;
      }
      out.sheetsUsed.push(`${ws.name} (${count} template slots)`);
      continue;
    }

    // --- Students ---
    // a) original "DATA TAB" / app export "Students": First + Last columns
    // b) any simple sheet: a full-name column ("Name", "Girl's Name", "Student"...) + Mechaneches + Class
    const sH = findStudentHeader(ws, sheet === 'data tab' || sheet === 'students');
    if (sH) {
      if (out.students) {
        out.warnings.push(`Sheet "${ws.name}" also looks like a student list - it was ignored (only "${out.students.sheet}" is used).`);
        continue;
      }
      const { cFirst, cLast, cFull, cClass, cMech, cInfo, cActive } = sH;
      out.students = { sheet: ws.name, hasInfo: !!cInfo, hasActive: !!cActive, rows: [] };
      for (let r = sH.rowNumber + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        let first, last, split = false;
        if (cFull) {
          const full = text(row.getCell(cFull).value);
          if (!full) continue;
          [first, last] = splitFullName(full);
          split = true;
          if (!first || !last) { out.warnings.push(`${ws.name} row ${r}: "${full}" needs both a first and a last name - skipped.`); continue; }
        } else {
          first = text(row.getCell(cFirst).value); last = text(row.getCell(cLast).value);
          if (!first && !last) continue;
          if (!first || !last) { out.warnings.push(`${ws.name} row ${r}: first or last name missing - skipped.`); continue; }
        }
        const mechRaw = cMech ? text(row.getCell(cMech).value) : '';
        const mechShort = stripTitle(mechRaw);
        out.students.rows.push({
          first, last, row: r, split,
          className: cClass ? text(row.getCell(cClass).value) : '',
          mechShort,
          mechDisplay: mechRaw && mechRaw !== mechShort ? mechRaw : '', // "Mrs. Levy" written in full
          info: cInfo ? String(raw(row.getCell(cInfo).value) ?? '').trim() : undefined,
          active: null, // students are always active (no inactive girls any more); an Active column is ignored
        });
      }
      out.sheetsUsed.push(`${ws.name} (${out.students.rows.length} students)`);
      continue;
    }

    // --- App export: Mechanchos ---
    const mH = findHeader(ws, [['shortname']]);
    if (mH) {
      const c = mH.cols;
      const get = (r, ...k) => { const ci = col(c, ...k); return ci ? text(r.getCell(ci).value) : undefined; };
      out.mechanchos = [];
      for (let r = mH.rowNumber + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const short = stripTitle(get(row, 'shortname'));
        if (!short) continue;
        out.mechanchos.push({
          short, display: get(row, 'displayname') || '', initial: get(row, 'firstinitial'), phone: get(row, 'phone'), email: get(row, 'email'),
          notes: col(c, 'notes') ? String(raw(row.getCell(col(c, 'notes')).value) ?? '').trim() : undefined,
          active: col(c, 'active') ? parseActive(row.getCell(col(c, 'active')).value) : null, row: r,
        });
      }
      out.sheetsUsed.push(`${ws.name} (${out.mechanchos.length} Mechanchos)`);
      continue;
    }

    // --- App export: Rooms ---
    const rH = sheet.includes('room') && findHeader(ws, [['room', 'name', 'roomname']]);
    if (rH) {
      const c = rH.cols;
      out.rooms = [];
      for (let r = rH.rowNumber + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const name = text(row.getCell(col(c, 'room', 'name', 'roomname')).value);
        if (!name) continue;
        out.rooms.push({
          name,
          restrictions: col(c, 'restrictions', 'schedulingrestrictions') ? String(raw(row.getCell(col(c, 'restrictions', 'schedulingrestrictions')).value) ?? '').trim() : undefined,
          active: col(c, 'active') ? parseActive(row.getCell(col(c, 'active')).value) : null,
        });
      }
      out.sheetsUsed.push(`${ws.name} (${out.rooms.length} rooms)`);
    }
    // Other sheets (Meeting Tracker, Yearly Schedule, ...) are ignored in Stage 1.
  }

  if (!out.students && !out.mechanchos && !out.rooms && !out.templates && !out.history) {
    throw bad('No data was found in this file. For a student list, the first row needs the column titles "Name", "Mechaneches" and "Class" '
      + '(or "First" and "Last" instead of "Name"). The original workbook ("DATA TAB" / "TEMPLATE" sheets) and files exported from this app also work.');
  }
  return out;
}

// ---------- planning (= preview) ----------

/**
 * Compare the parsed file with the database and decide exactly what will change.
 * options: { markMissingInactive: bool, importTemplates: bool, templateNames: {fileName: targetName} }
 */
export function buildPlan(parsed, options = {}) {
  const warnings = [...parsed.warnings];
  const plan = {
    mechanchos: { add: [], update: [], unchanged: 0 },
    rooms: { add: [], update: [], unchanged: 0 },
    students: null,
    templates: [],
    history: null,
    warnings,
  };

  // --- Mechanchos (from Mechanchos sheet + students' assignments + template teachers) ---
  const dbMech = new Map(all('SELECT * FROM mechanchos').map(m => [m.short_name.toLowerCase(), m]));
  const wantMech = new Map(); // key -> desired fields
  const noteMech = (short, fields) => {
    if (!short) return;
    const k = short.toLowerCase();
    const cur = wantMech.get(k) || { short };
    for (const [f, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '' && cur[f] === undefined) cur[f] = v;
    wantMech.set(k, cur);
  };
  for (const m of parsed.mechanchos || []) noteMech(m.short, { display: m.display, initial: m.initial, phone: m.phone, email: m.email, notes: m.notes, active: m.active });
  if (options.importTemplates !== false) {
    for (const slots of Object.values(parsed.templates || {})) for (const s of slots) noteMech(s.mechShort, { display: s.mechDisplay });
  }
  for (const s of parsed.students?.rows || []) noteMech(s.mechShort, { display: s.mechDisplay });
  const withHistory = parsed.history && options.importHistory !== false;
  if (withHistory) for (const w of parsed.history) for (const m of w.meetings) noteMech(m.mechShort, { display: m.mechDisplay });

  const noTitle = [];
  for (const [k, w] of wantMech) {
    const cur = dbMech.get(k);
    if (!cur) {
      if (!w.display) noTitle.push(w.short);
      plan.mechanchos.add.push({ short: w.short, display: w.display || `Mrs. ${w.short}`, initial: w.initial || '', phone: w.phone || '', email: w.email || '', notes: w.notes || '', active: w.active ?? 1 });
      continue;
    }
    const changes = {}; const desc = [];
    const cmp = (field, col, label) => {
      if (w[field] !== undefined && w[field] !== null && String(w[field]) !== String(cur[col])) {
        changes[col] = w[field]; desc.push(`${label}: "${cur[col]}" → "${w[field]}"`);
      }
    };
    cmp('display', 'display_name', 'Display name');
    cmp('initial', 'first_initial', 'First initial');
    cmp('phone', 'phone', 'Phone'); cmp('email', 'email', 'Email'); cmp('notes', 'notes', 'Notes');
    if (w.active !== undefined && w.active !== null && w.active !== cur.active) { changes.active = w.active; desc.push(w.active ? 'Reactivated' : 'Deactivated'); }
    if (desc.length) plan.mechanchos.update.push({ id: cur.id, name: cur.short_name, changes, desc });
    else plan.mechanchos.unchanged++;
  }

  if (noTitle.length) {
    warnings.push(`New Mechanchos without a title in the file: ${noTitle.sort().join(', ')}. They will be called "Mrs. ..." - change it in Data > Mechanchos if needed.`);
  }

  // --- Rooms (from Rooms sheet + template rooms) ---
  const dbRooms = new Map(all('SELECT * FROM rooms').map(r => [r.name.toLowerCase(), r]));
  const wantRooms = new Map();
  for (const r of parsed.rooms || []) wantRooms.set(r.name.toLowerCase(), r);
  if (options.importTemplates !== false) {
    for (const slots of Object.values(parsed.templates || {})) for (const s of slots) {
      if (s.room && !wantRooms.has(s.room.toLowerCase())) wantRooms.set(s.room.toLowerCase(), { name: s.room });
    }
  }
  if (withHistory) {
    for (const w of parsed.history) for (const m of w.meetings) {
      if (m.room && !wantRooms.has(m.room.toLowerCase())) wantRooms.set(m.room.toLowerCase(), { name: m.room });
    }
  }
  for (const [k, w] of wantRooms) {
    const cur = dbRooms.get(k);
    if (!cur) { plan.rooms.add.push({ name: w.name, restrictions: w.restrictions || '', active: w.active ?? 1 }); continue; }
    const changes = {}; const desc = [];
    if (w.restrictions !== undefined && w.restrictions !== cur.restrictions) { changes.restrictions = w.restrictions; desc.push('Restrictions changed'); }
    if (w.active !== undefined && w.active !== null && w.active !== cur.active) { changes.active = w.active; desc.push(w.active ? 'Reactivated' : 'Deactivated'); }
    if (desc.length) plan.rooms.update.push({ id: cur.id, name: cur.name, changes, desc });
    else plan.rooms.unchanged++;
  }

  // --- Students ---
  if (parsed.students) {
    const st = { inFile: parsed.students.rows.length, add: [], update: [], unchanged: 0, missing: [], markMissingInactive: !!options.markMissingInactive };
    plan.students = st;
    const dbStudents = all(`SELECT s.*, m.short_name AS mech FROM students s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id`);
    const byName = new Map();
    for (const s of dbStudents) {
      const k = fullKey(s.first_name, s.last_name);
      if (byName.has(k)) warnings.push(`Two students in the app are both called "${s.first_name} ${s.last_name}" - only the first one will be updated.`);
      else byName.set(k, s);
    }
    const seen = new Map();
    for (const r of parsed.students.rows) {
      const k = fullKey(r.first, r.last);
      if (seen.has(k)) warnings.push(`"${r.first} ${r.last}" appears twice in the file (rows ${seen.get(k)} and ${r.row}) - the later row is used.`);
      seen.set(k, r.row);
    }
    const rowsByKey = new Map(parsed.students.rows.map(r => [fullKey(r.first, r.last), r]));
    for (const [k, r] of rowsByKey) {
      const cur = byName.get(k);
      const active = r.active ?? 1; // being listed in the file means "active" unless an Active column says otherwise
      if (!cur) {
        st.add.push({ first: r.first, last: r.last, split: r.split, className: r.className, mech: r.mechShort, info: r.info ?? '', active });
        continue;
      }
      const changes = {}; const desc = [];
      if (r.className !== cur.class_name) { changes.class_name = r.className; desc.push(`Class: ${cur.class_name || '(none)'} → ${r.className || '(none)'}`); }
      if ((r.mechShort || '').toLowerCase() !== (cur.mech || '').toLowerCase()) { changes.mech = r.mechShort; desc.push(`Mechaneches: ${cur.mech || '(none)'} → ${r.mechShort || '(none)'}`); }
      if (active !== cur.active) { changes.active = active; desc.push(active ? 'Reactivated' : 'Deactivated'); }
      if (desc.length) st.update.push({ id: cur.id, name: `${cur.first_name} ${cur.last_name}`, changes, desc });
      else st.unchanged++;
    }
    for (const s of dbStudents) {
      if (s.active && !rowsByKey.has(fullKey(s.first_name, s.last_name))) st.missing.push({ id: s.id, name: `${s.first_name} ${s.last_name}`, className: s.class_name });
    }
    // New students whose full name had 3+ words: the split into first/last is a guess - let the office check it.
    const unsure = st.add.filter(s => s.split && s.first.includes(' '));
    if (unsure.length) {
      warnings.push(`${unsure.length} new student name(s) have 3 or more words, so the last word was taken as the last name: `
        + unsure.slice(0, 8).map(s => `${s.first} [${s.last}]`).join(', ') + (unsure.length > 8 ? ', …' : '')
        + '. You can correct any of them afterwards on the Students page.');
    }
  }

  // --- Templates ---
  if (parsed.templates) {
    for (const [fileName, slots] of Object.entries(parsed.templates)) {
      const target = clean(options.templateNames?.[fileName]) || fileName;
      const existing = get('SELECT t.id, COUNT(s.id) AS n FROM availability_templates t LEFT JOIN template_slots s ON s.template_id = t.id WHERE t.name = ? COLLATE NOCASE GROUP BY t.id', target);
      const byDay = DAYS.map(d => ({ day: d, count: 0 }));
      for (const s of slots) byDay[s.day].count++;
      plan.templates.push({
        fileName, target, slots: slots.length, byDay: byDay.filter(d => d.count),
        exists: !!existing, existingSlots: existing?.n || 0, willImport: options.importTemplates !== false,
        mechanchos: [...new Set(slots.map(s => s.mechShort).filter(Boolean))].sort(),
        rooms: [...new Set(slots.map(s => s.room).filter(Boolean))].sort(),
      });
    }
  }

  // --- Meeting history (Yearly Schedule) ---
  if (parsed.history) {
    // Students that will exist after this import: the database + new ones from this file.
    const known = new Set(all('SELECT first_name, last_name FROM students').map(s => fullKey(s.first_name, s.last_name)));
    for (const s of plan.students?.add || []) known.add(fullKey(s.first, s.last));
    const existing = new Map(all(`SELECT m.id, m.status, m.meeting_date, m.start_time, s.first_name, s.last_name FROM meetings m
      JOIN students s ON s.id = m.student_id`).map(m => [`${fullKey(m.first_name, m.last_name)}|${m.meeting_date}|${m.start_time}`, m]));
    const h = { enabled: options.importHistory !== false, weeks: [], add: 0, update: 0, unchanged: 0, unmatched: [], counts: { completed: 0, rs: 0, rsa: 0, scheduled: 0 } };
    const unmatched = new Set();
    for (const w of parsed.history) {
      const wk = { weekStart: w.weekStart, title: w.title, add: [], update: [], unchanged: 0 };
      for (const m of w.meetings) {
        const k = clean(m.studentName).toLowerCase();
        if (!known.has(k)) { unmatched.add(m.studentName); continue; }
        const cur = existing.get(`${k}|${m.date}|${m.time}`);
        if (!cur) { wk.add.push(m); h.counts[m.status]++; }
        else if (cur.status === 'scheduled' && m.status !== 'scheduled') { wk.update.push({ id: cur.id, status: m.status, date: m.date }); h.counts[m.status]++; }
        else wk.unchanged++;
      }
      h.add += wk.add.length; h.update += wk.update.length; h.unchanged += wk.unchanged;
      h.weeks.push({ weekStart: wk.weekStart, title: wk.title, add: wk.add.length, update: wk.update.length, unchanged: wk.unchanged, _add: wk.add, _update: wk.update });
    }
    h.unmatched = [...unmatched].sort();
    if (h.unmatched.length) {
      warnings.push(`${h.unmatched.length} name(s) in the Yearly Schedule don't match any student, so their meetings will not be imported: `
        + h.unmatched.slice(0, 10).join(', ') + (h.unmatched.length > 10 ? ', …' : '') + '. Check the spelling, then import again.');
    }
    plan.history = h;
  }
  return plan;
}

/** The preview sent to the screen leaves out the internal lists. */
export function publicPlan(plan) {
  if (!plan.history) return plan;
  return { ...plan, history: { ...plan.history, weeks: plan.history.weeks.map(({ _add, _update, ...w }) => w) } };
}

// ---------- applying ----------

export function applyPlan(parsed, plan, options = {}) {
  return transaction(() => {
    const now = "datetime('now')";
    for (const m of plan.mechanchos.add) {
      run('INSERT INTO mechanchos (short_name, display_name, phone, email, notes, active, title, first_initial) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        m.short, m.display, m.phone, m.email, m.notes, m.active, titleOf(m.display, m.short), m.initial || '');
    }
    for (const u of plan.mechanchos.update) {
      const changes = u.changes.display_name ? { ...u.changes, title: titleOf(u.changes.display_name, u.name) } : u.changes;
      updateRow('mechanchos', u.id, changes);
    }
    for (const r of plan.rooms.add) run('INSERT INTO rooms (name, restrictions, active) VALUES (?, ?, ?)', r.name, r.restrictions, r.active);
    for (const u of plan.rooms.update) updateRow('rooms', u.id, u.changes);

    const mechId = new Map(all('SELECT id, short_name FROM mechanchos').map(m => [m.short_name.toLowerCase(), m.id]));
    const roomId = new Map(all('SELECT id, name FROM rooms').map(r => [r.name.toLowerCase(), r.id]));
    const mid = short => (short ? mechId.get(short.toLowerCase()) ?? null : null);

    if (plan.students) {
      for (const s of plan.students.add) {
        run('INSERT INTO students (first_name, last_name, class_name, mechaneches_id, additional_info, active) VALUES (?, ?, ?, ?, ?, ?)',
          s.first, s.last, s.className, mid(s.mech), s.info, s.active);
      }
      for (const u of plan.students.update) {
        const ch = { ...u.changes };
        if ('mech' in ch) { ch.mechaneches_id = mid(ch.mech); delete ch.mech; }
        updateRow('students', u.id, ch);
      }
      if (options.markMissingInactive) {
        for (const s of plan.students.missing) run(`UPDATE students SET active = 0, updated_at = ${now} WHERE id = ?`, s.id);
      }
    }

    if (options.importTemplates !== false) {
      for (const t of plan.templates) {
        let tpl = get('SELECT id FROM availability_templates WHERE name = ? COLLATE NOCASE', t.target);
        if (!tpl) tpl = { id: Number(run('INSERT INTO availability_templates (name) VALUES (?)', t.target).lastInsertRowid) };
        else run(`UPDATE availability_templates SET updated_at = ${now} WHERE id = ?`, tpl.id);
        run('DELETE FROM template_slots WHERE template_id = ?', tpl.id);
        for (const s of parsed.templates[t.fileName]) {
          run('INSERT INTO template_slots (template_id, day_of_week, period, start_time, mechaneches_id, room_id) VALUES (?, ?, ?, ?, ?, ?)',
            tpl.id, s.day, s.period, s.time, mid(s.mechShort), s.room ? roomId.get(s.room.toLowerCase()) ?? null : null);
        }
      }
    }
    // Meeting history: one "week" row per week, meetings without a slot (attached when the week is opened).
    let historyAdded = 0, historyUpdated = 0;
    if (plan.history && options.importHistory !== false) {
      const studentByKey = new Map(all(`SELECT s.id, s.first_name, s.last_name, s.mechaneches_id FROM students s`)
        .map(s => [fullKey(s.first_name, s.last_name), s]));
      const currentWeek = sundayOf(today());
      for (const w of plan.history.weeks) {
        let week = get('SELECT id FROM weeks WHERE week_start = ?', w.weekStart);
        if (!week) {
          week = { id: Number(run(`INSERT INTO weeks (week_start, status, title, source) VALUES (?, ?, ?, 'import')`,
            w.weekStart, w.weekStart <= currentWeek ? 'published' : 'draft', w.title).lastInsertRowid) };
        }
        for (const m of w._add) {
          const s = studentByKey.get(clean(m.studentName).toLowerCase());
          if (!s) continue;
          run(`INSERT INTO meetings (week_id, student_id, student_name, class_name, assigned_mechaneches_id, mechaneches_id, mechaneches_name,
            room_id, room_name, meeting_date, start_time, period, status, actual_date, rs_reason, rs_note, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')`,
          week.id, s.id, `${s.first_name} ${s.last_name}`, m.className, s.mechaneches_id, mid(m.mechShort), m.mechDisplay,
          m.room ? roomId.get(m.room.toLowerCase()) ?? null : null, m.room, m.date, m.time, m.period, m.status,
          m.status === 'completed' ? m.date : null, m.status === 'rs' || m.status === 'rsa' ? 'other' : '',
          m.status === 'rs' || m.status === 'rsa' ? 'Imported from Excel (no reason recorded)' : '');
          historyAdded++;
        }
        for (const u of w._update) {
          run(`UPDATE meetings SET status = ?, actual_date = ?, rs_reason = ?, rs_note = ?, updated_at = ${now} WHERE id = ?`,
            u.status, u.status === 'completed' ? u.date : null, u.status === 'completed' ? '' : 'other',
            u.status === 'completed' ? '' : 'Imported from Excel (no reason recorded)', u.id);
          historyUpdated++;
        }
        attachMeetings(week.id);
      }
    }

    return {
      historyAdded, historyUpdated,
      studentsAdded: plan.students?.add.length || 0,
      studentsUpdated: plan.students?.update.length || 0,
      studentsDeactivated: options.markMissingInactive ? plan.students?.missing.length || 0 : 0,
      mechanchosAdded: plan.mechanchos.add.length, mechanchosUpdated: plan.mechanchos.update.length,
      roomsAdded: plan.rooms.add.length, roomsUpdated: plan.rooms.update.length,
      templateSlots: options.importTemplates !== false ? plan.templates.reduce((n, t) => n + t.slots, 0) : 0,
    };
  });
}

const UPDATABLE = {
  mechanchos: ['display_name', 'title', 'first_initial', 'phone', 'email', 'notes', 'active'],
  rooms: ['restrictions', 'active'],
  students: ['class_name', 'mechaneches_id', 'active'],
};
function updateRow(table, id, changes) {
  const cols = Object.keys(changes).filter(c => UPDATABLE[table].includes(c));
  if (!cols.length) return;
  run(`UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
    ...cols.map(c => changes[c]), id);
}
