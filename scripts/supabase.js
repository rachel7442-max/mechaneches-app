// Supabase tools, run from the app folder on the office computer:
//   node scripts/supabase.js status                  which database the app uses + how much is in it
//   node scripts/supabase.js backup                  save a full copy of the Supabase data in data/backups now
//   node scripts/supabase.js restore <backup file>   REPLACE everything in Supabase with a backup (asks first)
// A backup file is a normal app database file from data/backups (e.g. mechaneches-2027-01-05_09-00-00-daily.db).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { backend, get, closeDb } from '../server/db.js';
import { TABLES, copySqliteToSupabase } from '../server/supabase.js';
import { makeBackup } from '../server/backup.js';
import { fillMissingTitles } from '../server/titles.js';
import { BACKUP_DIR } from '../server/paths.js';

const [cmd, arg] = process.argv.slice(2);
const done = code => { closeDb(); process.exit(code); };

if (backend !== 'supabase') {
  console.log('The app is using the file on this computer (data/mechaneches.db), not Supabase.');
  console.log('To use Supabase, put its address in data/supabase.txt and start the app.');
  done(cmd === 'status' ? 0 : 1);
}

try {
  if (cmd === 'status' || !cmd) {
    console.log('The app is using Supabase. What is in it:');
    for (const t of TABLES) console.log(`  ${t.padEnd(24)} ${get(`SELECT COUNT(*) AS n FROM ${t}`).n}`);
    if (!cmd) console.log('\nOther commands: backup, restore <backup file>');
  } else if (cmd === 'backup') {
    console.log(`Backup saved: data/backups/${makeBackup('manual')}`);
  } else if (cmd === 'restore') {
    const file = arg && (fs.existsSync(arg) ? arg : path.join(BACKUP_DIR, arg));
    if (!file || !fs.existsSync(file)) { console.error('Please give the backup file, e.g.: node scripts/supabase.js restore mechaneches-2027-01-05_09-00-00-daily.db'); done(1); }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`This REPLACES everything in Supabase (all office computers) with:\n  ${file}\nType YES to go ahead: `);
    rl.close();
    if (answer.trim() !== 'YES') { console.log('Nothing was changed.'); done(0); }
    console.log(`First, a backup of what is in Supabase now: data/backups/${makeBackup('manual')}`);
    const counts = copySqliteToSupabase(file, { replace: true });
    console.log('Restored:', Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', '));
    fillMissingTitles();
    // The running apps forget their remembered answers and refresh their screens (live.js listens on this channel).
    try { get('SELECT pg_notify(?, ?) AS x', 'mech_changes', JSON.stringify({ tab: '', server: 'restore' })); } catch { /* they catch up within minutes */ }
    console.log('Done. Ask everyone to refresh the app in the browser.');
  } else {
    console.error('Unknown command. Use: status, backup, restore <backup file>');
    done(1);
  }
  done(0);
} catch (e) {
  console.error(e.status === 503 ? e.message : `Failed: ${e.message}`);
  done(1);
}
