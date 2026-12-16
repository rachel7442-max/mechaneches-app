// Exit code 1 = the screens need to be (re)built: dist/ is missing, or a file in src/ (or index.html, public/,
// vite.config.js) is newer than the last build. Used by START-APP.bat / INSTALL-AUTOSTART.bat, so that after
// copying a newer version of the folder the app is rebuilt automatically.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(built)) process.exit(1);
const builtAt = fs.statSync(built).mtimeMs;

function newest(p) {
  if (!fs.existsSync(p)) return 0;
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  return Math.max(0, ...fs.readdirSync(p).map(f => newest(path.join(p, f))));
}
const sources = ['src', 'public', 'index.html', 'vite.config.js'].map(f => newest(path.join(ROOT, f)));
process.exit(Math.max(...sources) > builtAt ? 1 : 0);
