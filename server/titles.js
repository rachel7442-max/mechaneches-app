// Mechaneches titles ("Mrs."): filled from the printed name where missing - after a restore or the first copy of an older
// file to Supabase (they skip the migration that filled them), so saving her record never drops "Mrs." from printouts.
import { all, run } from './db.js';
import { titleOf } from './util.js';

export function fillMissingTitles() {
  let n = 0;
  for (const m of all("SELECT id, short_name, display_name FROM mechanchos WHERE title = '' ORDER BY id")) {
    const t = titleOf(m.display_name, m.short_name);
    if (t) { run('UPDATE mechanchos SET title = ? WHERE id = ?', t, m.id); n++; }
  }
  return n;
}
