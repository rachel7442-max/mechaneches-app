// The whole app through its API, on a throw-away SQLite database with made-up names:
// login, setup data, weeks, booking rules, statuses, last-minute changes, payroll, Excel round trip,
// backups, the answer memory and a new school year.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { startServer, TEST_PG_URL } from './helpers.js';
import { today, sundayOf, addDays } from '../server/dates.js';

let srv, api;
const ids = {};
const TODAY = today();
const PAST_WEEK = addDays(sundayOf(TODAY), -7);    // all its days are in the past
const FUTURE_WEEK = addDays(sundayOf(TODAY), 14);  // all its days are in the future

before(async () => { srv = await startServer(); api = srv.client; });
after(async () => { await srv?.stop(); });

const ok = (r, what) => { assert.equal(r.status, 200, `${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

async function xlsx(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Girls');
  rows.forEach(r => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('first run: setup, login, logout', async () => {
  assert.equal(ok(await api.get('/api/auth/status'), 'status').needsSetup, true);
  assert.equal((await api.get('/api/students')).status, 401, 'data needs a login');
  ok(await api.post('/api/auth/setup', { username: 'office', displayName: 'Office Test', password: 'test-pass-1' }), 'setup');
  assert.equal((await api.post('/api/auth/setup', { username: 'x', displayName: 'X', password: 'test-pass-2' })).status >= 400, true, 'setup only once');
  ok(await api.post('/api/auth/logout', {}), 'logout');
  assert.equal((await api.get('/api/students')).status, 401);
  assert.equal((await api.post('/api/auth/login', { username: 'office', password: 'wrong' })).status, 401);
  ok(await api.post('/api/auth/login', { username: 'OFFICE', password: 'test-pass-1' }), 'login (any case)');
  assert.equal(ok(await api.get('/api/auth/status'), 'status').user.username, 'office');
});

test('safety: CSRF header required, bad addresses answered with 400', async () => {
  assert.equal((await api.post('/api/rooms', { name: 'Nope' }, { csrf: false })).status, 403);
  assert.equal((await api.get('/api/students/%E0%A4%A')).status, 400);
  assert.equal((await api.get('/api/no-such-thing')).status, 404);
  // the server is still up
  ok(await api.get('/api/auth/status'), 'still running');
});

test('setup data: Mechanchos, rooms, girls, template', async () => {
  ids.mA = ok(await api.post('/api/mechanchos', { shortName: 'Testone', displayName: 'Mrs. Testone' }), 'mech').mechaneches.id;
  ids.mB = ok(await api.post('/api/mechanchos', { shortName: 'Testtwo', displayName: 'Mrs. Testtwo' }), 'mech').mechaneches.id;
  assert.equal((await api.post('/api/mechanchos', { shortName: 'testone' })).status, 400, 'duplicate short name');
  // title + first initial + last name; printed name = "Title Lastname"
  const t3 = ok(await api.post('/api/mechanchos', { title: 'Rebbetzin', firstInitial: 'R.', shortName: 'Testthree' }), 'mech').mechaneches;
  assert.deepEqual([t3.title, t3.firstInitial, t3.shortName, t3.displayName], ['Rebbetzin', 'R', 'Testthree', 'Rebbetzin Testthree']);
  const t3b = ok(await api.put(`/api/mechanchos/${t3.id}`, { title: 'Mrs.', firstInitial: 'S', shortName: 'Testthree' }), 'edit').mechaneches;
  assert.equal(t3b.displayName, 'Mrs. Testthree');
  ok(await api.del(`/api/mechanchos/${t3.id}`), 'delete');
  const one = ok(await api.get('/api/mechanchos'), 'list').mechanchos.find(m => m.id === ids.mA);
  assert.equal(one.title, 'Mrs.', 'title taken from "Mrs. Testone"');
  ids.r1 = ok(await api.post('/api/rooms', { name: 'Test Room 1' }), 'room').room.id;
  ids.r2 = ok(await api.post('/api/rooms', { name: 'Test Room 2' }), 'room').room.id;
  const girl = async (first, last, cls, m) => ok(await api.post('/api/students', { firstName: first, lastName: last, className: cls, mechanechesId: m }), 'girl').student.id;
  ids.s1 = await girl('Ada', 'Alpha', '9A', ids.mA);
  ids.s2 = await girl('Bea', 'Beta', '9A', ids.mA);
  ids.s3 = await girl('Cara', 'Gamma', '9B', ids.mB);
  ids.s4 = await girl('Dora', 'Delta', '9B', ids.mB);
  assert.equal((await api.post('/api/students', { firstName: 'ada', lastName: 'ALPHA' })).status, 400, 'duplicate girl');

  ids.t = ok(await api.post('/api/templates', { name: 'Regular' }), 'template').template.id;
  const slot = async (day, period, time, m, room, force) => api.post(`/api/templates/${ids.t}/slots`, { day, period, time, mechanechesId: m, roomId: room, force });
  ok(await slot(0, '1', '9:15', ids.mA, ids.r1), 'slot');
  ok(await slot(0, '1', '9:30', ids.mA, ids.r1), 'slot');
  ok(await slot(1, '1', '9:15', ids.mB, ids.r2), 'slot');
  const clash = await slot(1, '1', '9:15', ids.mA, ids.r2);
  assert.equal(clash.status, 409, 'same room + day + time asks first');
  assert.equal(clash.body.needsConfirm, true);
  ok(await slot(1, '1', '9:15', ids.mA, ids.r2, true), 'forced');
  ok(await slot(2, '2', '1:10', ids.mB, ids.r2), 'afternoon slot');
  assert.equal((await slot(6, '1', '9:15', ids.mA, ids.r1)).status, 400, 'no Saturday');
  const t = ok(await api.get(`/api/templates/${ids.t}`), 'template');
  assert.equal(t.slots.length, 5);
  assert.ok(t.slots.some(s => s.time === '13:10'), '1:10 stored as 13:10');
});

test('weeks: open, booking rules, statuses', async () => {
  const w = ok(await api.post('/api/weeks', { weekStart: addDays(PAST_WEEK, 3), templateId: ids.t }), 'open week');
  assert.equal(w.slots, 5);
  ids.wPast = w.weekId;
  assert.equal((await api.post('/api/weeks', { weekStart: PAST_WEEK, templateId: ids.t })).status, 409, 'already open');

  const detail = ok(await api.get(`/api/weeks/${ids.wPast}`), 'week');
  assert.equal(detail.week.weekStart, PAST_WEEK);
  const sun = detail.slots.filter(s => s.day === 0);
  ids.slotSun1 = sun.find(s => s.time === '09:15').id;
  ids.slotSun2 = sun.find(s => s.time === '09:30').id;
  ids.slotMonB = detail.slots.find(s => s.day === 1 && s.mechanechesId === ids.mB).id;

  const m1 = ok(await api.post('/api/meetings', { slotId: ids.slotSun1, studentId: ids.s1 }), 'book').meeting;
  assert.equal(m1.studentName, 'Ada Alpha');
  assert.equal(m1.isRequest, 0);
  ids.m1 = m1.id;
  assert.ok((await api.post('/api/meetings', { slotId: ids.slotSun1, studentId: ids.s2 })).status >= 400, 'slot already booked');
  const twice = await api.post('/api/meetings', { slotId: ids.slotSun2, studentId: ids.s1 });
  assert.equal(twice.status, 409, 'already booked this week asks first');
  const other = await api.post('/api/meetings', { slotId: ids.slotSun2, studentId: ids.s3 });
  assert.equal(other.status, 409, 'not her own Mechaneches asks first');
  assert.ok(other.body.warnings.length >= 1);
  const req = ok(await api.post('/api/meetings', { slotId: ids.slotSun2, studentId: ids.s3, force: true }), 'forced').meeting;
  assert.equal(req.isRequest, 1, 'recorded as requested');
  ids.m3 = req.id;
  ids.m2 = ok(await api.post('/api/meetings', { slotId: ids.slotMonB, studentId: ids.s4 }), 'book').meeting.id;

  // statuses
  const date = addDays(PAST_WEEK, 0);
  const done = ok(await api.post(`/api/meetings/${ids.m1}/status`, { status: 'completed', actualDate: date }), 'completed').meeting;
  assert.equal(done.status, 'completed');
  assert.equal(done.actualDate, date);
  assert.equal((await api.post(`/api/meetings/${ids.m1}/status`, { status: 'completed', actualDate: addDays(TODAY, 1) })).status, 400, 'no completed in the future');
  assert.equal((await api.post(`/api/meetings/${ids.m3}/status`, { status: 'rs' })).status, 400, 'RS needs a reason');
  const rsa = ok(await api.post(`/api/meetings/${ids.m3}/status`, { status: 'rsa', rsReason: 'student_absent' }), 'rsa').meeting;
  assert.equal(rsa.status, 'rs', 'only Excel-history meetings are RSA');
  // USER (Jan 2027): two more reasons (SQLite 013 / PG 012 widened the CHECK)
  for (const r of ['schedule_change', 'teacher_overtime']) {
    assert.equal(ok(await api.post(`/api/meetings/${ids.m3}/status`, { status: 'rs', rsReason: r }), r).meeting.rsReason, r);
  }
  assert.equal((await api.post(`/api/meetings/${ids.m3}/status`, { status: 'rs', rsReason: 'made_up' })).status, 400, 'unknown reason');
  const again = ok(await api.post(`/api/meetings/${ids.m3}/status`, { status: 'rs', rsReason: 'student_absent', rsNote: 'sick' }), 'rs again').meeting;
  assert.equal(again.rsNote, 'sick');

  // the answer memory never shows old data after a change
  const before = ok(await api.get(`/api/weeks/${ids.wPast}`), 'week');
  assert.equal(before.meetings.find(m => m.id === ids.m2).status, 'scheduled');
  ok(await api.post(`/api/meetings/${ids.m2}/status`, { status: 'completed', actualDate: addDays(PAST_WEEK, 1) }), 'completed');
  const afterChange = ok(await api.get(`/api/weeks/${ids.wPast}`), 'week');
  assert.equal(afterChange.meetings.find(m => m.id === ids.m2).status, 'completed', 'cache cleared by the write');

  // a week with Completed meetings can't be deleted
  assert.ok((await api.del(`/api/weeks/${ids.wPast}`)).status >= 400);
});

test('priorities: who needs a meeting', async () => {
  const w = ok(await api.post('/api/weeks', { weekStart: FUTURE_WEEK, templateId: ids.t }), 'open future week');
  ids.wFuture = w.weekId;
  const list = ok(await api.get(`/api/weeks/${ids.wFuture}/students`), 'priorities').students;
  const by = Object.fromEntries(list.map(s => [s.id, s]));
  assert.equal(list.length, 4);
  // Cara's last meeting was RSA -> needs RS; Bea never met -> high; Ada met last week -> low
  assert.equal(by[ids.s3].needsReschedule, true);
  assert.equal(by[ids.s3].rsReason, 'student_absent');
  assert.equal(by[ids.s3].priority, 'high');
  assert.equal(by[ids.s2].priority, 'high');
  assert.equal(by[ids.s2].lastCompleted, null);
  assert.equal(by[ids.s1].priority, 'low');
  assert.equal(by[ids.s1].lastCompleted, PAST_WEEK);
  // Meeting Tracker: a meeting with another Mechaneches carries her initials
  ok(await api.put(`/api/mechanchos/${ids.mA}`, { title: 'Mrs.', firstInitial: 'R', shortName: 'Testone' }), 'initial');
  const tr = ok(await api.get('/api/students/tracker'), 'tracker').meetings;
  assert.equal(tr[ids.s1][0].other, undefined, 'own Mechaneches: no initials');
  assert.equal(tr[ids.s3][0].other, 'RT');
  assert.equal(tr[ids.s3][0].otherName, 'Mrs. Testone');
});

test('last-minute changes: move, take off, replace, change the Mechaneches, change the time', async () => {
  // a week slot in a room that is already used at that time asks first
  const clash = await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 2, period: '2', time: '1:10', mechanechesId: ids.mA, roomId: ids.r2 });
  assert.equal(clash.status, 409);
  assert.match(clash.body.warnings[0], /Test Room 2 is already used at this time by Mrs\. Testtwo/);
  ok(await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 2, period: '2', time: '1:10', mechanechesId: ids.mA, roomId: ids.r2, force: true }), 'forced');
  // making a removed slot available again asks if its room was taken meanwhile (Testone was forced into Room 2)
  const tue = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week').slots.find(x => x.day === 2 && x.time === '13:10' && x.mechanechesId === ids.mB).id;
  ok(await api.del(`/api/week-slots/${tue}`), 'not available this week');
  // ... and refuses if the same Mechaneches got another slot at that time meanwhile
  const dup = ok(await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 2, period: '5', time: '13:10', mechanechesId: ids.mB, roomId: ids.r1 }), 'dup')
    .slots.find(x => x.day === 2 && x.time === '13:10' && x.mechanechesId === ids.mB && x.id !== tue).id;
  assert.equal((await api.post(`/api/week-slots/${tue}/restore`, { force: true })).status, 400, 'two slots at once refused');
  ok(await api.del(`/api/week-slots/${dup}`), 'delete the duplicate');
  assert.equal((await api.post(`/api/week-slots/${tue}/restore`, {})).status, 409, 'restore into a used room asks first');
  ok(await api.post(`/api/week-slots/${tue}/restore`, { force: true }), 'restore forced');
  // Friday is allowed (USER, Dec 2026; shown only when it has meetings)
  const fri = ok(await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 5, period: '1', time: '9:15', mechanechesId: ids.mA, roomId: ids.r1 }), 'friday slot')
    .slots.find(x => x.day === 5);
  assert.equal(fri.time, '09:15');
  ok(await api.del(`/api/week-slots/${fri.id}`), 'delete the Friday slot');
  // Wednesday: two slots in Test Room 1 at different times
  const wed = async (time, m) => ok(await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 3, period: '5', time, mechanechesId: m, roomId: ids.r1 }), 'wed slot')
    .slots.find(x => x.day === 3 && x.time === time && x.mechanechesId === m).id;
  await wed('13:10', ids.mA); const wB = await wed('13:25', ids.mB);
  // changing the time into a time where the room is used asks first
  const t1 = await api.put(`/api/week-slots/${wB}/time`, { time: '1:10' });
  assert.equal(t1.status, 409);
  assert.match(t1.body.warnings[0], /Test Room 1 is already used at this time by Mrs\. Testone/);
  ok(await api.put(`/api/week-slots/${wB}/time`, { time: '1:10', force: true }), 'time forced');
  const detail = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week');
  const s = t => detail.slots.find(x => x.day === 0 && x.time === t).id;
  ids.f1 = ok(await api.post('/api/meetings', { slotId: s('09:15'), studentId: ids.s2 }), 'book').meeting.id;
  assert.equal((await api.post(`/api/meetings/${ids.f1}/status`, { status: 'completed', actualDate: addDays(FUTURE_WEEK, 0) })).status, 400, 'future: not completed yet');

  // make the week "printed" so normal changes are closed
  ok(await api.put(`/api/weeks/${ids.wFuture}`, { status: 'published' }), 'status');
  assert.ok((await api.put(`/api/meetings/${ids.f1}`, { slotId: s('09:30') })).status >= 400, 'non-draft week: normal move refused');
  const moved = ok(await api.put(`/api/meetings/${ids.f1}`, { slotId: s('09:30'), lastMinute: true }), 'last-minute move').meeting;
  assert.equal(moved.time, '09:30');

  const rep = await api.post(`/api/meetings/${ids.f1}/replace`, { studentId: ids.s1, rsReason: 'other', rsNote: 'swap' });
  ok(rep, 'replace');
  const after1 = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week');
  const bea = after1.meetings.find(m => m.id === ids.f1);
  assert.equal(bea.status, 'rs');
  assert.equal(bea.slotId, null, 'taken off = slot freed');
  const ada = after1.meetings.find(m => m.studentId === ids.s1);
  assert.equal(ada.time, '09:30');

  // last-minute add of a girl already booked this week in a used room: ONE question with both warnings, nothing saved
  // (Testone already has Wed 1:10 -> a second slot for her at that time is refused outright)
  const twice = await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 3, period: '5', time: '1:10', mechanechesId: ids.mA, roomId: ids.r2, lastMinute: true });
  assert.equal(twice.status, 400);
  assert.match(twice.body.error, /already has a slot at 1:10 PM on Wednesday \(Test Room 1\)/);
  ok(await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 3, period: '5', time: '1:40', mechanechesId: ids.mA, roomId: ids.r1, lastMinute: true }), 'slot');
  const before = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week').slots.length;
  const both = await api.post(`/api/weeks/${ids.wFuture}/slots`, { day: 3, period: '5', time: '1:40', mechanechesId: ids.mB, roomId: ids.r1, lastMinute: true, studentId: ids.s1 });
  assert.equal(both.status, 409);
  assert.match(both.body.warnings[0], /^Test Room 1 is already used at this time by Mrs\. Testone\.$/);
  assert.equal(both.body.warnings.filter(w => /Room/.test(w)).length, 1, 'the room is mentioned once');
  assert.ok(both.body.warnings.some(w => /already booked this week/.test(w)), both.body.warnings.join(' | '));
  assert.equal(ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week').slots.length, before, 'nothing saved');

  ok(await api.post(`/api/meetings/${ada.id}/bump`, { rsReason: 'mechaneches_absent' }), 'take off');
  const after2 = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week');
  assert.equal(after2.meetings.find(m => m.id === ada.id).status, 'rs');

  // change the Mechaneches (Cara with Testone -> request), then back
  const c = ok(await api.post('/api/meetings', { slotId: s('09:15'), studentId: ids.s3, force: true, lastMinute: true }), 'book').meeting;
  assert.equal(c.isRequest, 1);
  const back = ok(await api.put(`/api/meetings/${c.id}/mechaneches`, { mechanechesId: ids.mB }), 'change mech').meeting
    ?? (await api.get(`/api/weeks/${ids.wFuture}`)).body.meetings.find(m => m.id === c.id);
  assert.equal(back.mechanechesId, ids.mB);
  assert.equal(back.isRequest, 0, 'with her own Mechaneches again');

  // change the time of a slot: her meeting follows; refused if the Mechaneches already has that time
  ok(await api.put(`/api/week-slots/${s('09:15')}/time`, { time: '9:20' }), 'change time');
  const after3 = ok(await api.get(`/api/weeks/${ids.wFuture}`), 'week');
  assert.equal(after3.meetings.find(m => m.id === c.id).time, '09:20');
  assert.equal(after3.meetings.find(m => m.id === c.id).mechanechesId, ids.mB, 'the changed Mechaneches survives a time change');
  assert.ok((await api.put(`/api/week-slots/${s('09:30')}/time`, { time: '9:20' })).status >= 400, 'two slots at the same time');
});

test('change log: who changed what', async () => {
  const future = ok(await api.get(`/api/weeks/${ids.wFuture}/changes`), 'changes').changes;
  const actions = future.map(c => c.action);
  for (const a of ['Booked', 'Moved', 'Taken off', 'Mechaneches changed', 'Time changed']) assert.ok(actions.includes(a), `${a} in ${actions}`);
  assert.ok(future.every(c => c.userName === 'Office Test'));
  const move = future.find(c => c.action === 'Moved');
  assert.equal(move.studentName, 'Bea Beta');
  assert.match(move.details, /Sun 9:15 AM -> Sun 9:30 AM/);
  const time = future.find(c => c.action === 'Time changed');
  assert.match(time.details, /9:15 AM -> Sun 9:20 AM/);
  assert.ok(future[0].id > future.at(-1).id, 'newest first');

  const past = ok(await api.get(`/api/weeks/${ids.wPast}/changes`), 'changes').changes;
  const statuses = past.filter(c => c.action === 'Status');
  assert.ok(statuses.some(c => c.details === 'Completed'));
  assert.ok(statuses.some(c => /^RS - student absent/.test(c.details)));
  // saving RSA again with only a note added is recorded; refused changes are not
  assert.equal(statuses.filter(c => c.details.startsWith('RS')).length, 4, 'RS, schedule change, teacher overtime, RS + note');
  assert.ok(statuses.some(c => /^RS - teacher overtime/.test(c.details)));
});

test('requests: a girl for another Mechaneches, on her list until the meeting happened', async () => {
  const q = ok(await api.post('/api/requests', { studentId: ids.s4, mechanechesId: ids.mA, byGirl: true, important: true, comment: 'asked twice' }), 'request').request;
  assert.deepEqual([q.byGirl, q.byMechaneches, q.important, q.done, q.date], [1, 0, 1, 0, TODAY]);
  assert.equal((await api.post('/api/requests', { studentId: ids.s4 })).status, 400, 'Mechaneches needed');
  assert.ok(ok(await api.get('/api/requests?status=open'), 'open').requests.some(x => x.id === q.id));
  // a week a month back: booking her with Testone needs no "not her Mechaneches" question
  const start = addDays(PAST_WEEK, -28);
  const w = ok(await api.post('/api/weeks', { weekStart: start, templateId: ids.t }), 'week').weekId;
  const slot = ok(await api.get(`/api/weeks/${w}`), 'week').slots.find(x => x.mechanechesId === ids.mA);
  await srv.sql('UPDATE requests SET request_date = ? WHERE id = ?', addDays(start, -1), q.id); // made before that week
  const m = ok(await api.post('/api/meetings', { slotId: slot.id, studentId: ids.s4 }), 'book without a question').meeting;
  assert.equal(m.isRequest, 1);
  assert.equal(ok(await api.get('/api/requests?status=open'), 'open').requests.filter(x => x.id === q.id).length, 1, 'booked: still on her list');
  ok(await api.post(`/api/meetings/${m.id}/status`, { status: 'completed', actualDate: m.date }), 'completed');
  assert.equal(ok(await api.get('/api/requests?status=open'), 'open').requests.filter(x => x.id === q.id).length, 0, 'met: off the list');
  assert.equal(ok(await api.get('/api/requests?status=done'), 'done').requests.filter(x => x.id === q.id).length, 1);
  // "open again" works also when it closed because the meeting happened (counts from today again)
  const again = ok(await api.put(`/api/requests/${q.id}`, { done: false }), 'open again').request;
  assert.deepEqual([again.done, again.date], [0, TODAY]);
  ok(await api.put(`/api/requests/${q.id}`, { done: true }), 'done again');
  // her Mechaneches window lists girls she met who are not hers
  const others = ok(await api.get(`/api/mechanchos/${ids.mA}`), 'mech').others;
  assert.deepEqual(others.find(o => o.id === ids.s4)?.dates, [m.date]);
  // marked done by hand / open again, delete
  const q2 = ok(await api.post('/api/requests', { studentId: ids.s1, mechanechesId: ids.mB, byMechaneches: true }), 'request').request;
  assert.equal(ok(await api.put(`/api/requests/${q2.id}`, { done: true }), 'done').request.done, 1);
  assert.equal(ok(await api.put(`/api/requests/${q2.id}`, { done: false }), 'open').request.done, 0);
  // her record / the Mechaneches window: only their requests (USER, Jan 2027)
  const ofGirl = ok(await api.get(`/api/requests?status=all&studentId=${ids.s1}`), 'girl').requests;
  assert.ok(ofGirl.length >= 1 && ofGirl.every(x => x.studentId === ids.s1));
  const ofMech = ok(await api.get(`/api/requests?status=all&mechanechesId=${ids.mA}`), 'mech').requests;
  assert.ok(ofMech.some(x => x.id === q.id) && ofMech.every(x => x.mechanechesId === ids.mA));
  ok(await api.del(`/api/requests/${q2.id}`), 'delete');
});

test('Mechaneches Booklet: current girls per Mechaneches, school name kept with the data', async () => {
  const b = ok(await api.get('/api/booklet'), 'booklet');
  assert.equal(b.schoolName, '');
  assert.ok(b.mechanchos.some(m => m.id === ids.mA));
  const girls = ok(await api.get('/api/students'), 'students').students;
  assert.equal(b.girls.length, girls.length);
  for (const g of b.girls) assert.equal(g.mechanechesId, girls.find(x => x.id === g.id).mechanechesId, 'from the current lists');
  assert.equal(ok(await api.put('/api/booklet/school-name', { name: '  Test School  ' }), 'name').schoolName, 'Test School');
  assert.equal(ok(await api.get('/api/booklet'), 'again').schoolName, 'Test School');
});

test('new semester: the Meeting Tracker gets a line from today', async () => {
  assert.deepEqual(ok(await api.get('/api/students/tracker'), 'tracker').semesters, []);
  ok(await api.post('/api/students/classes', { changes: [{ id: ids.s2, className: '9C' }] }), 'new semester');
  assert.deepEqual(ok(await api.get('/api/students/tracker'), 'tracker').semesters, [TODAY]);
  ok(await api.post('/api/students/classes', { changes: [{ id: ids.s2, className: '9A' }] }), 'a correction soon after');
  assert.deepEqual(ok(await api.get('/api/students/tracker'), 'tracker').semesters, [TODAY], 'no second line within 30 days');
});

test('payroll: first to last meeting + 15 minutes; a day with no times = hours unknown', async () => {
  const q = `from=${PAST_WEEK}&to=${addDays(PAST_WEEK, 6)}`;
  let p = ok(await api.get(`/api/reports/payroll?${q}`), 'payroll');
  const one = p.people.find(x => x.mechId === ids.mA || x.id === ids.mA || /Testone/.test(x.name));
  assert.ok(one, JSON.stringify(p).slice(0, 400));
  // Sunday: 9:15 (completed, Ada) and 9:30 (Cara with Testone, RSA - student absent) -> 9:15 .. 9:45 = 30 min
  assert.equal(one.minutes, 30, JSON.stringify(one).slice(0, 400));

  // a meeting without a time (as from an old Excel) gives "hours unknown", not 15 minutes from midnight
  await srv.sql(`INSERT INTO meetings (week_id, student_id, student_name, class_name, mechaneches_id, mechaneches_name, meeting_date, start_time, status, source)
    VALUES (?, ?, 'Dora Delta', '9B', ?, 'Testtwo', ?, '', 'completed', 'import')`, ids.wPast, ids.s4, ids.mB, addDays(PAST_WEEK, 3));
  p = ok(await api.get(`/api/reports/payroll?${q}`), 'payroll');
  const two = p.people.find(x => /Testtwo/.test(x.name));
  assert.equal(two.daysNoTimes, 1, JSON.stringify(two).slice(0, 400));
  ok(await api.get(`/api/reports/payroll.xlsx?${q}`), 'payroll excel');
});

test('administration report: her girls with their meetings, other girls with who asked, counts', async () => {
  const q = `from=${addDays(PAST_WEEK, -60)}&to=${addDays(FUTURE_WEEK, 6)}`;
  const a = ok(await api.get(`/api/reports/admin?${q}`), 'admin');
  const one = a.people.find(p => p.id === ids.mA);
  assert.ok(one, JSON.stringify(a).slice(0, 300));
  const other = one.others.find(g => g.id === ids.s4);
  assert.equal(other?.requestedBy, 'girl', 'Dora asked to meet Testone');
  assert.ok(other.meetings.some(m => m.status === 'completed'));
  assert.ok(!one.girls.some(g => g.id === ids.s4), 'not one of her own girls');
  const s = one.ownSummary;
  assert.equal(s.girls, one.girls.length);
  assert.equal(s.completed, one.girls.reduce((n, g) => n + g.meetings.filter(m => m.status === 'completed').length, 0));
  assert.equal(s.average, Math.round(s.completed / s.girls * 10) / 10);
  assert.equal(Object.values(one.total.reasons).reduce((n, x) => n + x, 0), one.total.rs, 'every reschedule has a reason');
  assert.equal(one.total.completed, s.completed - s.withOthers + one.otherSummary.completed, 'held with her = her girls with her + other girls');
  assert.ok(one.total.rs >= 1 && one.total.rs === s.rs - one.girls.reduce((n, g) => n + g.meetings.filter(m => m.other && (m.status === 'rs' || m.status === 'rsa')).length, 0) + one.otherSummary.rs, 'the RSA counts as a reschedule');
  assert.equal(ok(await api.get(`/api/reports/admin?${q}&mechanechesId=${ids.mB}`), 'one Mechaneches').people.length, 1);
  ok(await api.get(`/api/reports/admin.xlsx?${q}`), 'admin excel');
  // New semester moves a girl to another Mechaneches: her earlier meetings still belong to her old Mechaneches's girls
  const moved = one.girls.find(g => g.meetings.some(m => m.status === 'completed' && !m.other));
  assert.ok(moved, 'a girl of Testone with a meeting');
  const before = ok(await api.get(`/api/reports/admin?${q}&mechanechesId=${ids.mB}`), 'B').people[0].ownSummary.withOthers;
  ok(await api.post('/api/students/classes', { changes: [{ id: moved.id, mechanechesId: ids.mB }] }), 'move her');
  const b = ok(await api.get(`/api/reports/admin?${q}`), 'admin');
  const oldMech = b.people.find(p => p.id === ids.mA), newMech = b.people.find(p => p.id === ids.mB);
  assert.equal(oldMech.girls.find(g => g.id === moved.id)?.before, true, 'still under her old Mechaneches (earlier)');
  assert.ok(!oldMech.others.some(g => g.id === moved.id), 'not an "other girl" of her old Mechaneches');
  const row = newMech.girls.find(g => g.id === moved.id);
  assert.ok(row && !row.before);
  assert.ok(row.old.length >= 1 && row.old.every(m => m.old && m.other && m.otherName === 'Mrs. Testone'), 'earlier semester: marked, with who met her');
  assert.ok(!row.meetings.some(m => row.old.some(o => o.id === m.id)), 'not also among her meetings with the new Mechaneches');
  assert.equal(row.completed, 0, 'earlier meetings are not counted for the new Mechaneches');
  assert.equal(oldMech.girls.find(g => g.id === moved.id).nowWith, 'Mrs. Testtwo');
  assert.equal(newMech.ownSummary.withOthers, before, 'her old meetings are not "with another Mechaneches"');
  ok(await api.post('/api/students/classes', { changes: [{ id: moved.id, mechanechesId: ids.mA }] }), 'move her back');
});

test('review fixes: renames reach coming meetings, inactive Mechanchos, moves, change history, template doubles', async () => {
  // a template can't hold the same Mechaneches twice at the same day + time
  const twice = await api.post(`/api/templates/${ids.t}/slots`, { day: 0, period: '1', time: '9:15', mechanechesId: ids.mA, roomId: ids.r2 });
  assert.equal(twice.status, 400, 'Testone already has Sunday 9:15');
  assert.match(twice.body.error, /already has a slot at 9:15 AM on Sunday/);

  // a deactivated Mechaneches gets no slots in a new week
  const four = ok(await api.post('/api/mechanchos', { shortName: 'Testfour', displayName: 'Mrs. Testfour' }), 'mech').mechaneches;
  const fourSlot = ok(await api.post(`/api/templates/${ids.t}/slots`, { day: 3, period: '1', time: '9:15', mechanechesId: four.id, roomId: ids.r1 }), 'slot').slot;
  ok(await api.put(`/api/mechanchos/${four.id}`, { shortName: 'Testfour', title: 'Mrs.', active: false }), 'deactivate');
  const start = addDays(FUTURE_WEEK, 7);
  const wId = ok(await api.post('/api/weeks', { weekStart: start, templateId: ids.t }), 'week').weekId;
  let w = ok(await api.get(`/api/weeks/${wId}`), 'week');
  assert.ok(!w.slots.some(x => x.mechanechesId === four.id), 'no slot for the deactivated Mechaneches');
  ok(await api.del(`/api/slots/${fourSlot.id}`), 'remove her slot');
  ok(await api.del(`/api/mechanchos/${four.id}`), 'delete her');

  // renaming a girl / Mechaneches / room reaches her coming meetings, not the ones that happened
  const slot = w.slots.find(x => x.day === 0 && x.time === '09:15');
  const coming = ok(await api.post('/api/meetings', { slotId: slot.id, studentId: ids.s2, force: true }), 'book').meeting;
  ok(await api.put(`/api/students/${ids.s2}`, { firstName: 'Beatrix', lastName: 'Beta', className: '9A', mechanechesId: ids.mA }), 'rename girl');
  ok(await api.put(`/api/mechanchos/${ids.mA}`, { shortName: 'Testone', title: 'Dr.' }), 'rename Mechaneches');
  ok(await api.put(`/api/rooms/${ids.r1}`, { name: 'Test Room 1b' }), 'rename room');
  let m = ok(await api.get(`/api/weeks/${wId}`), 'week').meetings.find(x => x.id === coming.id);
  assert.deepEqual([m.studentName, m.mechanechesName, m.roomName], ['Beatrix Beta', 'Dr. Testone', 'Test Room 1b']);
  const past = ok(await api.get(`/api/weeks/${ids.wPast}`), 'past').meetings.find(x => x.id === ids.m1);
  assert.equal(past.mechanechesName, 'Mrs. Testone', 'a meeting that happened keeps the old name');
  ok(await api.put(`/api/students/${ids.s2}`, { firstName: 'Bea', lastName: 'Beta', className: '9A', mechanechesId: ids.mA }), 'name back');
  ok(await api.put(`/api/mechanchos/${ids.mA}`, { shortName: 'Testone', title: 'Mrs.' }), 'name back');
  ok(await api.put(`/api/rooms/${ids.r1}`, { name: 'Test Room 1' }), 'name back');

  // change history: a booked slot's time changed on Availability, finalize and back to draft
  ok(await api.put(`/api/week-slots/${slot.id}`, { day: 0, period: '1', time: '9:40', mechanechesId: ids.mA, roomId: ids.r1 }), 'slot time');
  ok(await api.put(`/api/weeks/${wId}`, { status: 'finalized' }), 'finalize');
  ok(await api.put(`/api/weeks/${wId}`, { status: 'draft' }), 'back to draft');
  const actions = ok(await api.get(`/api/weeks/${wId}/changes`), 'changes').changes.map(c => c.action);
  for (const a of ['Slot changed', 'Finalized', 'Back to draft']) assert.ok(actions.includes(a), `${a} in ${actions}`);
  ok(await api.del(`/api/meetings/${coming.id}`), 'unbook');
  ok(await api.del(`/api/weeks/${wId}`), 'delete the week');

  // moving a meeting that was marked Completed: it is Scheduled again at the new time
  const pw = ok(await api.get(`/api/weeks/${ids.wPast}`), 'past');
  const booked = new Set(pw.meetings.map(x => x.slotId));
  const open = pw.slots.find(x => !booked.has(x.id) && !x.isRemoved && x.mechanechesId === ids.mA);
  assert.ok(open, 'an open slot of Testone');
  ok(await api.put(`/api/meetings/${ids.m1}`, { slotId: open.id, lastMinute: true, force: true }), 'move');
  m = ok(await api.get(`/api/weeks/${ids.wPast}`), 'past').meetings.find(x => x.id === ids.m1);
  assert.deepEqual([m.status, m.actualDate], ['scheduled', null]);
  ok(await api.put(`/api/meetings/${ids.m1}`, { slotId: ids.slotSun1, lastMinute: true, force: true }), 'move back');
  ok(await api.post(`/api/meetings/${ids.m1}/status`, { status: 'completed', actualDate: PAST_WEEK }), 'completed again');
});

test('Excel: export everything, import it back = no changes', async () => {
  const file = await api.get('/api/export/all');
  assert.equal(file.status, 200);
  assert.ok(file.body.length > 1000);
  const prev = ok(await api.post('/api/import/preview?name=all.xlsx', undefined, { raw: file.body }), 'preview');
  const p = prev.plan;
  const changes = ['mechanchos', 'rooms', 'students'].flatMap(k => [...(p[k]?.add || []), ...(p[k]?.update || [])]);
  assert.deepEqual(changes, [], 'export -> re-import changes nothing');
  assert.equal(p.students.unchanged, 4);
  assert.deepEqual(p.mechanchos.update, []);
  assert.equal(p.students.missing.length, 0);
  assert.equal(p.mechanchos.unchanged, 2);
  assert.equal(p.rooms.unchanged, 2);
  assert.deepEqual(p.templates.map(t => [t.target, t.slots, t.existingSlots]), [['Regular', 5, 5]]);
});

test('backups: made on demand, without logins', async () => {
  const b = ok(await api.post('/api/backups', {}), 'backup');
  const file = path.join(srv.dataDir, 'backups', b.file);
  assert.ok(fs.existsSync(file), b.file);
  const db = new DatabaseSync(file, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').get().n, 4);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0, 'no logins in backups');
  db.close();
  assert.ok(ok(await api.get('/api/backups'), 'list').backups.length >= 2, 'start-up backup + this one');
  assert.equal(fs.readdirSync(path.join(srv.dataDir, 'backups')).filter(f => f.endsWith('.part')).length, 0);
});

test('system health', async () => {
  let h = ok(await api.get('/api/health'), 'health');
  assert.equal(h.backend, TEST_PG_URL ? 'supabase' : 'sqlite');
  assert.equal(h.dbOk, true);
  if (!TEST_PG_URL) assert.equal(h.live, null, 'live updates only matter with Supabase');
  assert.ok(h.lastBackup, 'has a backup');
  assert.equal(h.problems.count, 0);
  // a recent problem is counted, an old one (8 days ago) is not
  const p = n => String(n).padStart(2, '0');
  const stamp = d => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  const logFile = path.join(srv.dataDir, 'logs', 'server.log');
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  fs.appendFileSync(logFile, `[${stamp(old)}] Daily backup FAILED: old disk trouble\n[${stamp(new Date())}] Daily backup FAILED: test problem\n`);
  h = ok(await api.get('/api/health'), 'health');
  assert.equal(h.problems.count, 1);
  assert.match(h.problems.recent[0].text, /^Daily backup FAILED: test problem/);
  const text = fs.readFileSync(logFile, 'utf8').split('\n').filter(l => !l.includes('FAILED')).join('\n');
  fs.writeFileSync(logFile, text); // keep the last test ("no server errors") about real errors

  // the automatic data check: all correct, the startup backup was opened and is complete; a broken girl is noticed
  assert.deepEqual(h.dataCheck.problems, []);
  assert.equal(h.dataCheck.backup?.ok, true, JSON.stringify(h.dataCheck));
  await srv.sql("UPDATE students SET last_name = ' ' WHERE id = ?", ids.s4);
  h = ok(await api.get('/api/health'), 'health');
  assert.deepEqual(h.dataCheck.problems, [{ key: 'noname', what: 'girl without a first or last name', count: 1 }]);
  assert.match(ok(await api.get('/api/dashboard'), 'dash').dataWarning, /1 girl without a first or last name/);
  const det = ok(await api.get('/api/data-check'), 'details').problems[0];
  assert.deepEqual([det.key, det.fix, det.items[0].id, det.items[0].link], ['noname', null, ids.s4, `#/students?edit=${ids.s4}`]);
  await srv.sql("UPDATE students SET last_name = 'Delta' WHERE id = ?", ids.s4);
  // the same girl twice: "Delete this copy" removes only the copy WITHOUT meetings, never both
  const copy = (await srv.sql("INSERT INTO students (first_name, last_name, class_name, mechaneches_id) VALUES ('Dora', 'Delta', '9B', ?)", ids.mB)).id;
  const dbl = ok(await api.get('/api/data-check'), 'details').problems.find(p => p.key === 'double');
  assert.deepEqual(dbl.items.map(i => i.id).sort((a, b) => a - b), [ids.s4, copy]);
  const fixed = ok(await api.post('/api/data-check/fix', { key: 'double', ids: [ids.s4, copy] }), 'fix');
  assert.equal(fixed.fixed, 1);
  assert.deepEqual(fixed.problems, []);
  assert.equal((await srv.sql('SELECT id FROM students WHERE id = ?', ids.s4)).rows.length, 1, 'the one with meetings stays');
  assert.equal((await srv.sql('SELECT id FROM students WHERE id = ?', copy)).rows.length, 0);
  assert.ok(fs.readdirSync(path.join(srv.dataDir, 'backups')).some(f => f.includes('-fix')), 'backup before a fix');
  assert.equal((await api.post('/api/data-check/fix', { key: 'noname', ids: [ids.s1] })).status, 400, 'no automatic fix for a missing name');
  assert.deepEqual(ok(await api.get('/api/health'), 'health').dataCheck.problems, []);
});

test('screen errors are written to the server log and counted in System health', async () => {
  const before = ok(await api.get('/api/health'), 'health').problems.count;
  ok(await api.post('/api/client-error', { message: 'TypeError: x is undefined\nsecond line', where: 'app.js:1', screen: '#/notes' }), 'report');
  const h = ok(await api.get('/api/health'), 'health');
  assert.equal(h.problems.count, before + 1);
  assert.match(h.problems.recent[0].text, /^Screen error \(.*\): TypeError: x is undefined second line \| app\.js:1 \| #\/notes/);
});

test('new school year: download first, then old weeks and missing girls are removed', async () => {
  const start = addDays(sundayOf(TODAY), 28);
  const list = await xlsx([['Name', 'Class', 'Mechaneches'], ['Ada Alpha', '10A', 'Mrs. Testone'], ['Bea Beta', '10A', 'Testone'], ['Ella Epsilon', '10B', 'Testtwo']]);
  const prev = ok(await api.post(`/api/years/preview?start=${start}&name=girls.xlsx`, undefined, { raw: list }), 'year preview');
  assert.deepEqual(prev.toDelete.map(g => g.name).sort(), ['Cara Gamma', 'Dora Delta']);

  const early = await api.post('/api/years/confirm', { token: prev.token, name: 'Next Year' });
  assert.equal(early.status, 400, 'must download this year first');
  const archive = await api.get('/api/export/archive');
  assert.equal(archive.status, 200);
  const done = ok(await api.post('/api/years/confirm', { token: prev.token, name: 'Next Year' }), 'confirm');
  assert.equal(done.result?.studentsDeleted ?? done.studentsDeleted, 2);

  const girls = ok(await api.get('/api/students'), 'students').students;
  assert.deepEqual(girls.map(g => `${g.firstName} ${g.lastName} ${g.className}`).sort(), ['Ada Alpha 10A', 'Bea Beta 10A', 'Ella Epsilon 10B']);
  assert.equal(ok(await api.get('/api/weeks'), 'weeks').weeks.length, 0, 'old weeks gone');
  assert.equal(ok(await api.get('/api/requests?status=all'), 'requests').requests.length, 0, 'requests gone');
  assert.equal(ok(await api.get('/api/year-archives'), 'archives').archives.length, 1, 'ending year kept as Excel');
  assert.equal(ok(await api.get('/api/templates'), 'templates').templates.length, 1, 'templates kept');
  assert.ok(fs.readdirSync(path.join(srv.dataDir, 'backups')).some(f => f.includes('newyear')), 'newyear backup');
});

test('no server errors were logged', () => {
  const log = path.join(srv.dataDir, 'logs', 'server.log');
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  assert.doesNotMatch(text, /ERROR /, text.split('\n').filter(l => l.includes('ERROR')).join('\n'));
});
