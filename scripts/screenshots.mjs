// Developer tool: screenshots of the running app via headless Chrome (no packages needed).
// 1) start a test server:  MECH_DATA_DIR=/tmp/x PORT=3995 node server/index.js
// 2) start Chrome:  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/chrome about:blank
// 3) node scripts/screenshots.mjs http://localhost:3995 USER PASS /tmp/shots "dashboard=#/dashboard"
// Usage: node screenshots.mjs <baseUrl> <user> <pass> <outDir> <name=hashRoute[@action]> ...
import fs from 'node:fs';
const [base, user, pass, out, ...shots] = process.argv.slice(2);
const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
const page = list.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const W = Number(process.env.SHOT_W) || 1440, H = 900;
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.enable');
await send('Page.navigate', { url: base + '/' }); await sleep(1500);
await send('Runtime.evaluate', { expression: `fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'mechaneches'},body:JSON.stringify({username:${JSON.stringify(user)},password:${JSON.stringify(pass)}})}).then(r=>r.status)`, awaitPromise: true });
for (const s of shots) {
  const i = s.indexOf('='); const name = s.slice(0, i), rest = s.slice(i + 1);
  const j = rest.indexOf('@'); const route = j < 0 ? rest : rest.slice(0, j), action = j < 0 ? '' : rest.slice(j + 1);
  await send('Page.navigate', { url: `${base}/?r=${Date.now()}${route}` }); await sleep(1800);
  if (action) { await send('Runtime.evaluate', { expression: action, awaitPromise: true }); await sleep(1200); }
  const { result } = await send('Page.getLayoutMetrics');
  const h = Math.min(Math.ceil(result.cssContentSize?.height || H), 2600);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: Math.max(h, H), scale: 1 } });
  fs.writeFileSync(`${out}/${name}.png`, Buffer.from(shot.result.data, 'base64'));
  console.log('saved', name, h);
}
ws.close();
