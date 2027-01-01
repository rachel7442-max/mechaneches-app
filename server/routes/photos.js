// Girls' photos and the "girls' pages" printout (one page per girl: name, class, Mechaneches, photo, meeting table).
// Photos come from the picture page (Word .docx, read by server/docx.js) or are uploaded on a girl's record.
// The browser makes each photo small (JPEG) before saving, so the database stays small.
import crypto from 'node:crypto';
import { all, get, run, transaction } from '../db.js';
import { bad, notFound, readBody, HttpError } from '../http.js';
import { readPicturePage, matchGirl } from '../docx.js';
import { keepFile, getFile, FILE_KINDS, isSaving, isComplete } from '../files.js';
import { sendFile, XLSX, DOCX } from '../http.js';
import { currentYearStart } from '../years.js';

const pending = new Map(); // token -> { pictures, at }
const MAX_PHOTO = 400 * 1024; // a resized photo is ~30-80 KB

function cleanPending() {
  for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60 * 1000) pending.delete(k);
}

function checkPhoto(photo) {
  const p = String(photo || '');
  if (!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(p)) throw bad('This is not a picture.');
  if (p.length > MAX_PHOTO) throw bad('This picture is too large.');
  return p;
}

function savePhoto(studentId, photo) {
  run('DELETE FROM student_photos WHERE student_id = ?', studentId);
  run('INSERT INTO student_photos (student_id, photo) VALUES (?, ?)', studentId, photo);
}

// '' = colour (login page), print = black and white (printouts), light = white on transparent (sidebar)
const LOGO_KEYS = { '': 'school_logo', print: 'school_logo_print', light: 'school_logo_light' };

const logos = new Map(); // logo kind -> { type, buf }

export default function register(r) {
  // The school logo (app + every printout). Kept with the data (not in the program files: the GitHub page is public).
  // The logos never change in the app (USER: no change option), so they are read once and the browser keeps them a day.
  r.get('/api/logo', ({ res, query }) => {
    const key = LOGO_KEYS[query.get('kind') || ''] || LOGO_KEYS[''];
    let logo = logos.get(key);
    if (!logo) {
      const v = get(`SELECT value FROM app_settings WHERE key IN (?, 'school_logo') ORDER BY key = 'school_logo', key LIMIT 1`, key)?.value;
      const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(v || '');
      if (!m) throw notFound('No logo.');
      logo = { type: m[1], buf: Buffer.from(m[2], 'base64') };
      logos.set(key, logo);
    }
    res.writeHead(200, { 'Content-Type': logo.type, 'Content-Length': logo.buf.length, 'Cache-Control': 'public, max-age=86400' });
    res.end(logo.buf);
  }, { public: true });

  // Step 1: upload the picture page -> every picture with the girl it belongs to (or none). Nothing is saved yet.
  r.post('/api/photos/preview', async ({ req, query }) => {
    cleanPending();
    const buffer = await readBody(req, 60 * 1024 * 1024);
    if (!buffer.length) throw bad('The file is empty.');
    let pictures;
    try { pictures = readPicturePage(buffer); } catch (e) { throw bad(e.message); }
    if (!pictures.length) throw bad('No pictures were found in this file.');
    const girls = all('SELECT id, first_name, last_name, class_name FROM students ORDER BY last_name, first_name, id');
    const used = new Set();
    const items = pictures.map((p, i) => {
      const g = matchGirl(p.texts, girls.filter(x => !used.has(x.id)));
      if (g) used.add(g.id);
      return { i, ok: !!p.mime, text: p.texts[0] || '', studentId: g?.id || null };
    });
    const token = crypto.randomBytes(16).toString('hex');
    pending.set(token, { pictures, at: Date.now(), buffer, fileName: String(query.get('name') || 'pictures.docx') });
    const have = new Set(all('SELECT student_id FROM student_photos').map(x => x.student_id));
    return {
      token, items,
      girls: girls.map(g => ({ id: g.id, name: `${g.last_name}, ${g.first_name}`, className: g.class_name, hasPhoto: have.has(g.id) })),
    };
  }, { rawBody: true });

  // A picture from the uploaded file (shown in the preview, then made small by the browser).
  r.get('/api/photos/preview/:token/:i', ({ params, res }) => {
    const p = pending.get(params.token)?.pictures[Number(params.i)];
    if (!p || !p.mime) throw new HttpError(410, 'This picture is no longer available. Please choose the file again.');
    res.writeHead(200, { 'Content-Type': p.mime, 'Content-Length': p.data.length, 'Cache-Control': 'no-store' });
    res.end(p.data);
  });

  // Step 2: save the chosen photos: { photos: [{ studentId, photo }] } (sent in small batches).
  r.post('/api/photos/save', ({ body }) => {
    const list = (Array.isArray(body.photos) ? body.photos : []).slice(0, 60)
      .map(x => ({ id: Number(x.studentId), photo: checkPhoto(x.photo) })).filter(x => Number.isInteger(x.id));
    if (!list.length) return { saved: 0 };
    // Few queries per batch (each one is a trip to the online database).
    const marks = list.map(() => '?').join(', ');
    const exist = new Set(all(`SELECT id FROM students WHERE id IN (${marks})`, ...list.map(x => x.id)).map(x => x.id));
    const rows = [...new Map(list.filter(x => exist.has(x.id)).map(x => [x.id, x])).values()];
    if (!rows.length) return { saved: 0 };
    transaction(() => {
      run(`DELETE FROM student_photos WHERE student_id IN (${rows.map(() => '?').join(', ')})`, ...rows.map(x => x.id));
      run(`INSERT INTO student_photos (student_id, photo) VALUES ${rows.map(() => '(?, ?)').join(', ')}`, ...rows.flatMap(x => [x.id, x.photo]));
    });
    return { saved: rows.length };
  });

  // After the photos are saved: keep the picture page itself (Data page).
  r.post('/api/photos/keep', ({ body, user }) => {
    const p = pending.get(String(body.token || ''));
    if (p) { keepFile('pictures', p.fileName, p.buffer, user); pending.delete(String(body.token)); }   // saved in the background
    return { ok: true };
  });

  // Data page: the last uploaded files, and downloading them again.
  r.get('/api/files', () => {
    // octet_length, not LENGTH: the stored size without reading the whole file (LENGTH read 18 MB = 2.5 s on Supabase).
    // The two counts ride along on every row (one trip to Supabase instead of three).
    const all3 = all(`SELECT kind, name, size, uploaded_at AS uploadedAt, uploaded_by AS uploadedBy, octet_length(data) AS stored,
      (SELECT COUNT(*) FROM student_photos) AS photos, (SELECT COUNT(*) FROM students) AS girls FROM uploaded_files`);
    const rows = all3.filter(r => isComplete(r.stored, r.size)).map(({ stored, photos, girls, ...r }) => r);
    for (const kind of Object.keys(FILE_KINDS)) if (isSaving(kind)) rows.push({ kind, name: '', saving: true });
    const counts = all3[0] || get('SELECT (SELECT COUNT(*) FROM student_photos) AS photos, (SELECT COUNT(*) FROM students) AS girls');
    const { photos, girls } = counts;
    return { files: Object.fromEntries(rows.map(r => [r.kind, r])), photos, girls };
  });
  r.get('/api/files/:kind', ({ params, res }) => {
    if (!FILE_KINDS[params.kind]) throw notFound();
    const f = getFile(params.kind);
    if (!f) throw notFound('This file was not uploaded yet.');
    if (isSaving(params.kind)) throw bad('This file is still being saved. Please try again in a few minutes.');
    if (!isComplete(f.data.length, f.size)) throw notFound('This file was not saved completely. Please upload it again.');
    sendFile(res, Buffer.from(f.data, 'base64'), f.name, /\.docx$/i.test(f.name) ? DOCX : XLSX);
  });

  // One girl's photo (her record).
  r.get('/api/students/:id/photo', ({ params }) => ({ photo: get('SELECT photo FROM student_photos WHERE student_id = ?', Number(params.id))?.photo || null }));
  r.put('/api/students/:id/photo', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM students WHERE id = ?', id)) throw notFound('Student not found.');
    transaction(() => savePhoto(id, checkPhoto(body.photo)));
    return { ok: true };
  });
  r.delete('/api/students/:id/photo', ({ params }) => {
    run('DELETE FROM student_photos WHERE student_id = ?', Number(params.id));
    return { ok: true };
  });

  // Everything for the girls' pages printout, in one query.
  // ?id= = one girl only (the "Her page" button on her record).
  r.get('/api/photos/sheets', ({ query }) => {
    const id = Number(query.get('id')) || 0;
    return {
      girls: all(`SELECT s.id, s.first_name AS firstName, s.last_name AS lastName, s.class_name AS className,
          s.mechaneches_id AS mechanechesId, m.display_name AS mechanechesName, p.photo
        FROM students s LEFT JOIN mechanchos m ON m.id = s.mechaneches_id LEFT JOIN student_photos p ON p.student_id = s.id
        ${id ? 'WHERE s.id = ?' : ''}
        ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, s.id`, ...(id ? [id] : [])),
    };
  });

  // Exports -> Mechaneches Booklet (USER, Jan 2027): cover page + log (her girls, 6 empty "Meeting" boxes) per Mechaneches,
  // always from the CURRENT lists (a girl moved to another Mechaneches is on the new one's log). The school's name (covers,
  // log headings) is kept with the data, not in the program files (the GitHub page is public).
  r.get('/api/booklet', () => ({
    schoolName: get("SELECT value FROM app_settings WHERE key = 'school_name'")?.value || '',
    yearStart: currentYearStart(),
    mechanchos: all(`SELECT id, display_name AS name, short_name AS lastName FROM mechanchos
      WHERE active = 1 OR EXISTS (SELECT 1 FROM students s WHERE s.mechaneches_id = mechanchos.id)
      ORDER BY short_name COLLATE NOCASE, id`),
    girls: all(`SELECT id, first_name AS firstName, last_name AS lastName, class_name AS className, mechaneches_id AS mechanechesId
      FROM students ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE, id`),
  }));

  r.put('/api/booklet/school-name', ({ body }) => {
    const name = String(body.name ?? '').trim().slice(0, 120);
    if (get("SELECT key FROM app_settings WHERE key = 'school_name'")) run("UPDATE app_settings SET value = ? WHERE key = 'school_name'", name);
    else run("INSERT INTO app_settings (key, value) VALUES ('school_name', ?)", name);
    return { schoolName: name };
  });
}
