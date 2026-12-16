// Keeps the server running: starts server/index.js and restarts it if it ever stops/crashes.
// The Windows startup task (INSTALL-AUTOSTART.bat) runs this file.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = path.join(process.env.MECH_DATA_DIR || path.join(ROOT, 'data'), 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(LOG_DIR, 'supervisor.log');

function log(msg) {
  const line = `[${new Date().toLocaleString()}] ${msg}\n`;
  process.stdout.write(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    fs.appendFileSync(LOG_FILE, line);
  } catch { /* ignore */ }
}

let quickCrashes = 0;
function start() {
  const startedAt = Date.now();
  // 'ipc' channel: if this supervisor is stopped, the server notices and shuts down too.
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], { cwd: ROOT, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  log(`Server started (process ${child.pid}).`);
  child.on('exit', code => {
    const ranFor = Date.now() - startedAt;
    quickCrashes = ranFor < 60_000 ? quickCrashes + 1 : 0;
    // Wait longer if it keeps crashing straight away (max 5 minutes).
    // 5s, then 10s, 20s ... for repeated quick crashes.
    const wait = code === 3 ? 30_000 : Math.min(5_000 * 2 ** Math.max(0, Math.min(quickCrashes - 1, 6)), 300_000);
    log(`Server stopped (exit code ${code}). Restarting in ${Math.round(wait / 1000)} seconds...`);
    setTimeout(start, wait);
  });
  const stop = () => { child.kill(); process.exit(0); };
  process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM');
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

log('Supervisor starting.');
start();
