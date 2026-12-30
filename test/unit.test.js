// Small pieces that need no server: times, days, dates, the SQLite -> PostgreSQL translator, the time guess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTime, formatTime, parseDay, stripTitle, intOrNull, nameKey, titleOf, printedName } from '../server/util.js';
import { isIsoDate, addDays, sundayOf, daysBetween, dayOfWeek, parseMonthDay, nearestDate } from '../server/dates.js';
import { toPg, ID_TABLES } from '../server/pg-translate.js';
import fs from 'node:fs';
import path from 'node:path';
import { guessTime, shortTime, nextSlotFor } from '../src/api.js';

test('times: hours 1-6 without AM/PM are afternoon', () => {
  assert.equal(normalizeTime('9:15'), '09:15');
  assert.equal(normalizeTime('1:10'), '13:10');
  assert.equal(normalizeTime('6:45'), '18:45');
  assert.equal(normalizeTime('1:10 am'), '01:10');
  assert.equal(normalizeTime('12:30'), '12:30');
  assert.equal(normalizeTime('12:30 am'), '00:30');
  assert.equal(normalizeTime('2pm'), '14:00');
  assert.equal(normalizeTime('13:10'), '13:10');
  assert.equal(normalizeTime(0.5), '12:00');                                  // Excel time number
  assert.equal(normalizeTime(new Date(Date.UTC(1899, 11, 30, 10, 5))), '10:05'); // exceljs time cell
  for (const bad of ['', 'abc', '25:00', '9:75', '9', null, 1.5]) assert.equal(normalizeTime(bad), null, String(bad));
  assert.equal(formatTime('13:10'), '1:10 PM');
  assert.equal(formatTime('09:05'), '9:05 AM');
  assert.equal(formatTime('00:15'), '12:15 AM');
  assert.equal(shortTime('13:10'), '1:10');
});

test('days: Sunday..Friday (no Saturday)', () => {
  assert.equal(parseDay('Sunday'), 0);
  assert.equal(parseDay('tue.'), 2);
  assert.equal(parseDay(4), 4);
  assert.equal(parseDay('Friday'), 5);
  assert.equal(parseDay(5), 5);
  assert.equal(parseDay('Saturday'), null);
  assert.equal(parseDay(6), null);
  assert.equal(parseDay('su'), null);
});

test('names: titles stripped, whole-name keys', () => {
  assert.equal(stripTitle('Mrs. Testone'), 'Testone');
  assert.equal(stripTitle('Rebbetzin  Testtwo'), 'Testtwo');
  assert.equal(stripTitle('Testthree'), 'Testthree');
  assert.equal(nameKey(' Alpha ', 'BETA'), 'alpha|beta');
  assert.equal(titleOf('Mrs. Testone', 'Testone'), 'Mrs.');
  assert.equal(titleOf('Rebbetzin Testone', 'testone'), 'Rebbetzin');
  assert.equal(titleOf('Testone', 'Testone'), '');
  assert.equal(titleOf('Morah Other', 'Testone'), 'Morah');
  assert.equal(printedName('Mrs.', 'Testone'), 'Mrs. Testone');
  assert.equal(printedName('', 'Testone'), 'Testone');
  assert.equal(intOrNull('7'), 7);
  assert.equal(intOrNull(''), null);
  assert.equal(intOrNull('x'), null);
});

test('dates', () => {
  assert.ok(isIsoDate('2026-02-28'));
  assert.ok(!isIsoDate('2026-02-30'));
  assert.ok(!isIsoDate('2026-2-3'));
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(sundayOf('2026-12-24'), '2026-12-20');                          // Thursday -> Sunday
  assert.equal(sundayOf('2026-12-20'), '2026-12-20');
  assert.equal(dayOfWeek('2026-12-21'), 1);
  assert.equal(daysBetween('2026-03-01', '2026-03-29'), 28);                   // across a clock change
  assert.deepEqual(parseMonthDay('Oct. 12'), { month: 10, day: 12 });
  assert.equal(nearestDate({ month: 1, day: 5 }, '2026-12-21'), '2027-01-05');
  assert.equal(nearestDate({ month: 11, day: 22 }, '2026-12-21'), '2026-11-22');
});

test('SQLite -> PostgreSQL translation', () => {
  const a = toPg('SELECT * FROM x WHERE a = ? AND b = ?', [1, 'two']);
  assert.equal(a.text, 'SELECT * FROM x WHERE a = $1 AND b = $2');
  assert.deepEqual(a.values, [1, 'two']);

  const n = toPg('UPDATE x SET a = :v WHERE id = :id OR parent = :id', [{ v: 5, id: 9 }]);
  assert.equal(n.text, 'UPDATE x SET a = $1 WHERE id = $2 OR parent = $2');
  assert.deepEqual(n.values, [5, 9]);

  assert.match(toPg("SELECT 1 WHERE a IS ? AND b IS NOT ?", [1, 2]).text, /a IS NOT DISTINCT FROM \$1 AND b IS DISTINCT FROM \$2/);
  assert.match(toPg('SELECT 1 WHERE a IS NULL AND b IS NOT NULL').text, /a IS NULL AND b IS NOT NULL/);
  assert.match(toPg('SELECT a AS studentName FROM t').text, /AS "studentName"/);
  assert.match(toPg('SELECT a AS name FROM t').text, /AS name\b/);
  assert.match(toPg("SELECT 1 WHERE (? IS NULL OR m = ?)", [null, null]).text, /\$1::text IS NULL/);
  assert.match(toPg("UPDATE t SET updated_at = datetime('now')").text, /'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d'/);
  assert.equal(toPg('BEGIN IMMEDIATE').text, 'BEGIN');
  // a ? inside a string literal or a comment is not a parameter
  const lit = toPg("SELECT 'what?' AS q, \"it's?\" FROM t WHERE a = ? -- really?\n", [3]);
  assert.match(lit.text, /'what\?'.*WHERE a = \$1 -- really\?/s);
  assert.deepEqual(lit.values, [3]);
  // INSERT into an id table gives back the new id
  assert.match(toPg('INSERT INTO students (first_name) VALUES (?)', ['A']).text, /RETURNING id$/);
  assert.doesNotMatch(toPg('INSERT INTO app_settings (key, value) VALUES (?, ?)', ['a', 'b']).text, /RETURNING/);
  // undefined -> null, booleans -> 1/0
  assert.deepEqual(toPg('SELECT ?, ?, ?', [undefined, true, false]).values, [null, 1, 0]);
});

test('period -> usual time (Master Grid pattern, every 15 minutes)', () => {
  const s = (id, day, period, time, mechanechesId) => ({ id, day, period, time, mechanechesId });
  const slots = [
    s(1, 1, '1', '09:15', 1), s(2, 1, '1', '09:30', 1), s(3, 1, '1', '09:45', 2), s(4, 2, '1', '09:15', 2),
    s(5, 1, '2', '10:05', 1), s(6, 1, '2', '10:20', 1), s(7, 1, '1', '09:22', 3),
  ];
  assert.equal(guessTime(slots, { period: '1', day: 2, mechanechesId: 1 }), '9:15');   // free that day
  assert.equal(guessTime(slots, { period: '1', day: 1, mechanechesId: 1 }), '9:45');   // 9:15 + 9:30 taken
  assert.equal(guessTime(slots, { period: '2', day: 3, mechanechesId: 9 }), '10:05');
  assert.equal(guessTime(slots, { period: '7', day: 1, mechanechesId: 1 }), '');
  assert.equal(guessTime(slots, { period: '', day: 1 }), '');
  // odd one-off times come last
  const all3 = [s(1, 1, '1', '09:15', 4), s(2, 1, '1', '09:30', 4), s(3, 1, '1', '09:45', 4)];
  assert.equal(guessTime([...all3, s(9, 0, '1', '09:22', 5)], { period: '1', day: 1, mechanechesId: 4 }), '9:22');
});

test('availability "+": next slot for that Mechaneches, same room, next time of the pattern', () => {
  const s = (id, day, period, time, mechanechesId, roomId = 7) => ({ id, day, period, time, mechanechesId, roomId });
  const slots = [
    s(1, 1, '1', '09:15', 1), s(2, 1, '1', '09:30', 1),                       // her Monday so far
    s(3, 2, '1', '09:15', 2), s(4, 2, '1', '09:30', 2), s(5, 2, '1', '09:45', 2), // the pattern elsewhere
    s(6, 2, '2', '10:05', 2), s(7, 2, '2', '10:20', 2),
    s(8, 3, '5', '13:10', 3), s(9, 3, '5', '13:25', 3),
  ];
  assert.deepEqual(nextSlotFor(slots, slots[1]), { day: 1, mechanechesId: 1, roomId: 7, period: '1', time: '09:45' });
  const full = [...slots, s(10, 1, '1', '09:45', 1)];
  assert.deepEqual(nextSlotFor(full, full[0]), { day: 1, mechanechesId: 1, roomId: 7, period: '2', time: '10:05' }, 'period 1 full -> period 2');
  assert.equal(nextSlotFor(slots, slots[8]).time, '13:40', 'afternoon, no known next time: +15 minutes');
  assert.equal(nextSlotFor([s(1, 0, '', '11:00', 4)], s(1, 0, '', '11:00', 4)).time, '11:15', 'no period: +15 minutes');
  assert.equal(nextSlotFor([s(1, 0, '', '23:50', 4)], s(1, 0, '', '23:50', 4)).time, '', 'never past midnight');
});

test('Supabase: every table with a number id gives the new id back (like SQLite lastInsertRowid)', () => {
  const dir = path.join(import.meta.dirname, '..', 'server', 'migrations');
  const sql = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const tables = [...sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)]
    .filter(m => /^\s*id\s+INTEGER PRIMARY KEY/m.test(m[2]) && !m[1].endsWith('_new')).map(m => m[1]);
  assert.ok(tables.length > 10);
  assert.deepEqual(tables.filter(t => !ID_TABLES.has(t)), []);
});

test('Excel: a broken date cell is read as empty, not a crash', () => {
  assert.equal(normalizeTime(new Date(NaN)), null);
});
