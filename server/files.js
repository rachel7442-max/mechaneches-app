// The last uploaded original files (girls list Excel, picture page Word), kept for the Data page.
// With Supabase a big file (the picture page can be 20 MB) is sent on its OWN connection, in the background: the
// normal queries wait for each other (pg-worker), so one long upload there would freeze the app for everybody.
import pg from 'pg';
import { backend, supabaseUrl, pgSsl, get, run, transaction } from './db.js';

export const FILE_KINDS = { students: 'Girls list', pictures: 'Picture page' };
const savingNow = new Set();   // kinds being sent right now (this computer)
let queue = Promise.resolve();

export const isSaving = kind => savingNow.has(kind);
/** Complete = the stored base64 is as long as the file needs (an upload that stopped half-way doesn't count). */
export const isComplete = (stored, size) => stored >= 4 * Math.ceil(size / 3);

export function keepFile(kind, name, buffer, user) {
  if (!FILE_KINDS[kind] || !buffer?.length) return;
  const args = [kind, String(name || `${kind}.bin`).slice(0, 200), buffer.toString('base64'), buffer.length,
    user?.displayName || user?.username || ''];
  const INSERT = 'INSERT INTO uploaded_files (kind, name, data, size, uploaded_by) VALUES ';
  if (backend !== 'supabase') {
    transaction(() => { run('DELETE FROM uploaded_files WHERE kind = ?', kind); run(INSERT + '(?, ?, ?, ?, ?)', ...args); });
    return;
  }
  savingNow.add(kind);
  queue = queue.then(async () => {
    const c = new pg.Client({ connectionString: supabaseUrl(), ssl: pgSsl(), connectionTimeoutMillis: 15000 });
    try {
      await c.connect();
      await c.query('BEGIN');
      await c.query('DELETE FROM uploaded_files WHERE kind = $1', [kind]);
      await c.query(INSERT + '($1, $2, $3, $4, $5)', args);
      await c.query('COMMIT');
      savingNow.delete(kind);
      // Let the space of the replaced file be used again (otherwise every upload of the ~18 MB picture page
      // adds to the 500 MB of the free plan). Plain VACUUM doesn't lock the table, so the app keeps working.
      await c.query('VACUUM uploaded_files').catch(e => console.error(`Tidying after the upload failed: ${e.message}`));
    } catch (e) {
      console.error(`Could not keep the uploaded ${FILE_KINDS[kind]}: ${e.message}`);
      try { await c.query('ROLLBACK'); } catch { /* connection gone */ }
    } finally {
      savingNow.delete(kind);
      c.end().catch(() => {});
    }
  });
}

export function getFile(kind) {
  return get('SELECT kind, name, data, size, uploaded_at AS uploadedAt FROM uploaded_files WHERE kind = ?', kind);
}
