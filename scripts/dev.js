// Development mode: API server with auto-restart (port 3000) + Vite hot-reload UI (port 5173).
// Usage: npm run dev   then open http://localhost:5173
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const procs = [
  spawn(process.execPath, ['--watch-path=server', 'server/index.js'], { cwd: ROOT, stdio: 'inherit' }),
  spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')], { cwd: ROOT, stdio: 'inherit' }),
];
console.log('\n  Development mode: open http://localhost:5173  (Ctrl+C to stop)\n');
const stop = () => { for (const p of procs) p.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', code => { if (code) { console.log('A process stopped - shutting down.'); stop(); } });
