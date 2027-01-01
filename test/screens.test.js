// The screens: every main page is opened in a hidden Chrome / Edge (headless, no packages needed) on a throw-away
// server with made-up names. A page fails if it throws an error, shows "Something went wrong on this screen", shows a
// red error box, or a screen error reaches the server log. Skipped (with a note) when no Chrome / Edge is installed
// or the screens were not built (npm run build).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { today, sundayOf } from '../server/dates.js';

const ROOT = path.join(import.meta.dirname, '..');
const BROWSERS = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
const browserPath = BROWSERS.find(p => fs.existsSync(p));
const built = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'needs-build.js')]).status === 0;
const skip = !browserPath ? 'no Chrome or Edge found (set CHROME_PATH)' : !built ? 'the screens are not built - run npm run build first' : false;

let srv, browser, profile, cdp;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** A tiny DevTools connection: send(method, params) -> result; events collected in `events`. */
async function connect(port) {
  for (let i = 0; i < 100; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const page = list.find(t => t.type === 'page'); if (page) return open(page.webSocketDebuggerUrl); } catch { /* starting */ }
    await sleep(100);
  }
  throw new Error('The browser did not start.');
}
async function open(url) {
  const ws = new WebSocket(url);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map(), events = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else if (m.method) events.push(m);
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  return { send, evaluate, events, close: () => ws.close() };
}

before(async () => {
  if (skip) return;
  srv = await startServer();
  const api = srv.client;
  const ok = async (p, what) => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
  // made-up data: one of everything, so every screen has something to show
  await ok(api.post('/api/auth/setup', { username: 'screens', displayName: 'Screens Test', password: 'test-pass-1' }), 'setup');
  const mech = (await ok(api.post('/api/mechanchos', { shortName: 'Testone', displayName: 'Mrs. Testone' }), 'mech')).mechaneches.id;
  const room = (await ok(api.post('/api/rooms', { name: 'Test Room 1' }), 'room')).room.id;
  const girl = (await ok(api.post('/api/students', { firstName: 'Ada', lastName: 'Alpha', className: '9A', mechanechesId: mech }), 'girl')).student.id;
  const t = (await ok(api.post('/api/templates', { name: 'Regular' }), 'template')).template.id;
  await ok(api.post(`/api/templates/${t}/slots`, { day: 0, period: '1', time: '9:15', mechanechesId: mech, roomId: room }), 'slot');
  await ok(api.post(`/api/templates/${t}/slots`, { day: 1, period: '1', time: '9:15', mechanechesId: mech, roomId: room }), 'slot');
  srv.weekId = (await ok(api.post('/api/weeks', { weekStart: sundayOf(today()), templateId: t }), 'week')).weekId;
  const slot = (await ok(api.get(`/api/weeks/${srv.weekId}`), 'week')).slots[0];
  await ok(api.post('/api/meetings', { slotId: slot.id, studentId: girl, force: true }), 'book');
  await ok(api.post('/api/notes', { text: 'Test note', studentId: girl }), 'note');
  await ok(api.post('/api/requests', { studentId: girl, mechanechesId: mech, comment: 'Test request' }), 'request');

  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mech-browser-'));
  const port = 40000 + Math.floor(Math.random() * 10000);
  browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--window-size=1250,900', 'about:blank'], { stdio: 'ignore' });
  cdp = await connect(port);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url: srv.base + '/' });
  await sleep(1500);
  const status = await cdp.evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'mechaneches' },
    body: JSON.stringify({ username: 'screens', password: 'test-pass-1' }) }).then(r => r.status)`);
  assert.equal(status, 200, 'login in the browser');
  await cdp.send('Page.reload');
  await sleep(1500);
});

after(async () => {
  cdp?.close();
  if (browser) { browser.kill(); await new Promise(r => (browser.exitCode !== null ? r() : browser.once('exit', r))); }
  if (profile) try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold a file */ }
  await srv?.stop();
});

/** Open a screen (and optionally click something), wait until it has loaded, and say what went wrong (if anything). */
async function visit(route, action = '') {
  cdp.events.length = 0;
  // like the staff: one page, screens change by the address after # (full reloads would pile up live-update connections)
  await cdp.evaluate(`location.hash = ${JSON.stringify('#/' + route)}`);
  for (let i = 0; i < 40; i++) { // until nothing is loading any more (max 8 s)
    await sleep(200);
    if (await cdp.evaluate(`document.readyState === 'complete' && !!document.querySelector('#root > *') && !document.querySelector('.loading')`)) break;
  }
  if (action) { await cdp.evaluate(action); await sleep(1200); }
  const page = await cdp.evaluate(`({ text: document.body.innerText.slice(0, 20000),
    errors: [...document.querySelectorAll('.error-box')].filter(e => e.offsetParent).map(e => e.innerText) })`);
  const problems = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text)
    .concat(cdp.events.filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').map(e => e.params.args.map(a => a.value ?? a.description).join(' ')))
    .concat(page.errors.map(t => `error box: ${t}`));
  if (/Something went wrong on this screen/.test(page.text)) problems.push('the screen broke ("Something went wrong")');
  if (/Office staff login/.test(page.text)) problems.push('shows the login page');
  return { problems, text: page.text };
}

const clickTab = label => `[...document.querySelectorAll('.tabs button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click()`;

test('every main screen opens without errors', { skip }, async () => {
  const w = srv.weekId;
  const screens = [
    ['dashboard'], ['weeks'], [`weeks/${w}?tab=availability`], [`weeks/${w}?tab=booking`], [`weeks/${w}?tab=schedule`], [`weeks/${w}?tab=publish`],
    ['notes'], ['students'], ['exports'],
    ['reports'], ['reports', clickTab('Attendance')], ['reports', clickTab('Administration')],
    ['settings/year'], ['settings/template'], ['settings/semester'], ['exports/booklet'],
    ['data/mechanchos'], ['data/rooms'], ['data/staff'], ['data/backups'],
    [`print/${w}/board`], [`print/${w}/passes`], [`print/${w}/mechanchos`], ['print/girls'],
  ];
  const failed = [];
  for (const [route, action] of screens) {
    const { problems } = await visit(route, action);
    if (problems.length) failed.push(`#/${route}${action ? ' (+ click)' : ''}: ${problems.join(' | ')}`);
  }
  assert.deepEqual(failed, []);
  const log = fs.readFileSync(path.join(srv.dataDir, 'logs', 'server.log'), 'utf8');
  assert.doesNotMatch(log, /Screen error|ERROR /, 'no errors in the server log');
});

test('the made-up girl shows on the Meeting Tracker and the schedule', { skip }, async () => {
  const shows = async (route, re) => {
    await visit(route);
    for (let i = 0; i < 25 && !re.test(await cdp.evaluate('document.body.innerText')); i++) await sleep(200);
    assert.match(await cdp.evaluate('document.body.innerText'), re, route);
  };
  await shows('students', /Alpha, Ada/);
  await shows(`weeks/${srv.weekId}?tab=schedule`, /Ada/);
});
