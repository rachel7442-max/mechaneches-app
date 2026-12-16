// Detects when the app's server files were updated after this server process started
// (e.g. a new version was copied in or edited) - the screens then warn "please restart the app".
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './paths.js';

const STARTED_AT = Date.now();
let cache = { at: 0, value: false };

function newest(dir) {
  let max = 0;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    max = Math.max(max, f.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs);
  }
  return max;
}

export function restartNeeded() {
  if (Date.now() - cache.at < 10_000) return cache.value;
  let value = false;
  try { value = newest(path.join(ROOT_DIR, 'server')) > STARTED_AT + 1000; } catch { /* ignore */ }
  cache = { at: Date.now(), value };
  return value;
}
