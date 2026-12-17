// Read the girls' picture page (a Word .docx file): every picture with the text written next to it (her name).
// No packages: a .docx is a ZIP file; node:zlib unpacks it. Pictures are matched to names by their place in the
// document: same table cell, the cell below / above, otherwise the text just after the picture.
import zlib from 'node:zlib';

/** Minimal ZIP reader: { 'word/document.xml': Buffer, ... } */
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(start, start + size);
    if (method === 0) files[name] = raw;
    else if (method === 8) files[name] = zlib.inflateRawSync(raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp' };
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** All pictures in the document, each with the texts that are "next to it", best first. */
export function readPicturePage(buffer) {
  let files;
  try { files = unzip(buffer); } catch { throw new Error('This is not a Word (.docx) file. In Word, use File → Save As → Word Document (.docx).'); }
  const doc = files['word/document.xml'];
  if (!doc) throw new Error('This is not a Word (.docx) file. In Word, use File → Save As → Word Document (.docx).');
  const rels = {};
  for (const m of (files['word/_rels/document.xml.rels'] || Buffer.alloc(0)).toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1], target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) rels[id] = target.replace(/^\.?\//, '').replace(/^word\//, '');
  }

  const xml = doc.toString('utf8');
  const items = [];            // in document order: { kind: 'img'|'text', ...}
  const tables = [];           // stack of { id, row, col }
  let tableCount = 0;
  const paras = [];            // stack of paragraph texts (text boxes put paragraphs inside paragraphs)
  let inText = false, fallback = 0, anchor = null, posAxis = null, inPos = false;
  const where = () => { const t = tables[tables.length - 1]; return t ? { t: t.id, r: t.row, c: t.col } : null; };

  const re = /<(\/?)([\w:]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const [, close, tag, attrs, selfClose, text] = m;
    if (text !== undefined) {
      if (fallback) continue;
      if (inText && paras.length) paras[paras.length - 1] += decode(text);
      else if (inPos && anchor && posAxis) anchor[posAxis] = Number(text);
      continue;
    }
    if (tag === 'mc:Fallback') { fallback += close ? -1 : (selfClose ? 0 : 1); continue; } // same picture twice (old Word format)
    if (fallback) continue;
    switch (tag) {
      case 'w:tbl': if (close) tables.pop(); else tables.push({ id: tableCount++, row: -1, col: -1 }); break;
      case 'w:tr': if (!close && tables.length) { tables[tables.length - 1].row++; tables[tables.length - 1].col = -1; } break;
      case 'w:tc': if (!close && tables.length) tables[tables.length - 1].col++; break;
      case 'w:p':
        if (selfClose) break;
        if (!close) paras.push('');
        else {
          const t = (paras.pop() || '').replace(/\s+/g, ' ').trim();
          if (t) items.push({ kind: 'text', text: t, where: where(), pos: anchor && anchor.box ? { x: anchor.x, y: anchor.y } : null });
        }
        break;
      case 'w:t': inText = !close && !selfClose; break;
      case 'w:tab': case 'w:br': if (paras.length) paras[paras.length - 1] += ' '; break;
      case 'wp:anchor': anchor = close ? null : { x: 0, y: 0, box: false }; break;
      case 'wp:positionH': posAxis = close ? null : 'x'; break;
      case 'wp:positionV': posAxis = close ? null : 'y'; break;
      case 'wp:posOffset': inPos = !close && !selfClose; break;
      case 'w:txbxContent': if (anchor) anchor.box = !close; break;
      case 'a:blip': case 'v:imagedata': {
        if (close) break;
        const rid = /r:(?:embed|id)="([^"]+)"/.exec(attrs)?.[1];
        if (rid && rels[rid]) items.push({ kind: 'img', file: rels[rid], where: where(), pos: anchor ? { x: anchor.x, y: anchor.y } : null });
        break;
      }
      default: break;
    }
  }

  // Same picture used twice in the document = once.
  const seen = new Set();
  const imgs = items.filter(x => x.kind === 'img' && !seen.has(x.file) && seen.add(x.file));
  const texts = items.filter(x => x.kind === 'text');
  const cellTexts = (w, dr) => texts.filter(t => t.where && t.where.t === w.t && t.where.r === w.r + dr && t.where.c === w.c).map(t => t.text);

  return imgs.map(img => {
    let near = [];
    if (img.where) {
      // picture in a table: its own cell, then the cell(s) below, then above
      near = [...cellTexts(img.where, 0), ...cellTexts(img.where, 1), ...cellTexts(img.where, 2), ...cellTexts(img.where, -1)];
    }
    if (!near.length && img.pos) {
      // floating picture: the floating text boxes closest below it
      near = texts.filter(t => t.pos && t.pos.y >= img.pos.y)
        .sort((a, b) => (Math.abs(a.pos.x - img.pos.x) + (a.pos.y - img.pos.y) / 3) - (Math.abs(b.pos.x - img.pos.x) + (b.pos.y - img.pos.y) / 3))
        .slice(0, 3).map(t => t.text);
    }
    if (!near.length) {
      // otherwise: the text written after the picture (until the next picture), then before it
      const i = items.indexOf(img);
      for (let j = i + 1; j < items.length && items[j].kind !== 'img'; j++) near.push(items[j].text);
      for (let j = i - 1; j >= 0 && items[j].kind !== 'img' && near.length < 6; j--) near.push(items[j].text);
    }
    const ext = img.file.split('.').pop().toLowerCase();
    return { data: files['word/' + img.file] || null, mime: MIME[ext] || null, texts: near.slice(0, 6) };
  }).filter(p => p.data);
}

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** Which girl does this text name? Full name (either order) beats last name + first 3 letters ("Rivky" = "Rivka"). */
export function matchGirl(texts, girls) {
  for (const text of texts) {
    const t = ` ${norm(text)} `;
    let best = null, bestScore = 0, tie = false;
    for (const g of girls) {
      const f = norm(g.first_name), l = norm(g.last_name);
      if (!f || !l) continue;
      let score = 0;
      if (t.includes(` ${f} ${l} `) || t.includes(` ${l} ${f} `)) score = 3;
      else if (t.includes(` ${l} `) && t.split(' ').some(w => w.length >= 3 && f.split(' ').some(fw => fw.slice(0, 3) === w.slice(0, 3)))) score = 2;
      if (score > bestScore) { best = g; bestScore = score; tie = false; } else if (score && score === bestScore) tie = true;
    }
    if (best && !tie) return best;
  }
  return null;
}
