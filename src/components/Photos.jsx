// Girls' photos: upload the picture page (Word), and one girl's photo on her record.
// Photos are made small here in the browser (JPEG, max 360 x 450) before they are saved.
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { api } from '../api.js';
import { useLoad, Modal, ErrorBox, useSaver, toast, ConfirmDialog } from './ui.jsx';

/** Load a picture (URL or File) and return a small JPEG data URL. */
export function shrinkImage(src, maxW = 360, maxH = 450) {
  return new Promise((resolve, reject) => {
    const url = src instanceof Blob ? URL.createObjectURL(src) : src;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      if (src instanceof Blob) URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('This picture could not be read.'));
    img.src = url;
  });
}

/** Her photo on her record: add / change / remove. */
export function PhotoBox({ studentId }) {
  const { data, reload } = useLoad(`/api/students/${studentId}/photo`);
  const { busy, error, save } = useSaver();
  const fileRef = useRef(null);
  const [asking, setAsking] = useState(false);
  const pick = async f => {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    const ok = await save(async () => api.put(`/api/students/${studentId}/photo`, { photo: await shrinkImage(f) }));
    if (ok) { toast('Photo saved'); reload(); }
  };
  const remove = async () => {
    setAsking(false);
    if (await save(() => api.del(`/api/students/${studentId}/photo`))) { toast('Photo removed'); reload(); }
  };
  const photo = data?.photo;
  return (
    <div className="photo-box">
      <ErrorBox error={error} />
      <div className="photo-frame">{photo ? <img src={photo} alt="" /> : <Icon name="students" size={34} />}</div>
      <div className="photo-actions">
        <button type="button" className="small" disabled={busy} onClick={() => fileRef.current?.click()}>{photo ? 'Change photo' : 'Add photo'}</button>
        {photo && <button type="button" className="small link" disabled={busy} onClick={() => setAsking(true)}>Remove</button>}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => pick(e.target.files[0])} />
      {asking && <ConfirmDialog text="Remove her photo?" okLabel="Remove" onOk={remove} onCancel={() => setAsking(false)} />}
    </div>
  );
}

/** One picture with its girl. memo: with ~180 pictures x ~180 girls, only the card that changed is drawn again. */
const PhotoCard = memo(function PhotoCard({ x, token, value, dup, options, onPick }) {
  return (
    <div className={`photo-card${!value ? ' skip' : ''}${dup ? ' dup' : ''}`}>
      {x.ok ? <img src={`/api/photos/preview/${token}/${x.i}`} alt="" loading="lazy" /> : <div className="photo-bad">Can't show this picture</div>}
      {x.text && <div className="small-text muted photo-text" title={x.text}>{x.text}</div>}
      <select value={value} disabled={!x.ok} onChange={e => onPick(x.i, e.target.value)} aria-label="Which girl">
        <option value="">— Skip —</option>
        {options}
      </select>
    </div>
  );
});

/** Upload the picture page (Word): every picture with the girl it was matched to; change any, then save. */
export function PhotosForm({ onClose, onSaved }) {
  const [res, setRes] = useState(null);       // { token, items, girls }
  const [choice, setChoice] = useState({});   // picture index -> student id ('' = skip)
  const [fileName, setFileName] = useState('');
  const [progress, setProgress] = useState('');
  const { busy, error, setError, save } = useSaver();
  const fileRef = useRef(null);

  const upload = async f => {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    if (!/\.docx$/i.test(f.name)) { setError('Please choose a Word file ending in .docx (in Word: File → Save As → Word Document).'); return; }
    const r = await save(() => api.upload(`/api/photos/preview?name=${encodeURIComponent(f.name)}`, f));
    if (r) { setRes(r); setFileName(f.name); setChoice(Object.fromEntries(r.items.map(x => [x.i, x.studentId ? String(x.studentId) : '']))); }
  };

  const onPick = useCallback((i, v) => setChoice(c => ({ ...c, [i]: v })), []);
  const options = useMemo(() => (res?.girls || []).map(g =>
    <option key={g.id} value={String(g.id)}>{g.name}{g.className ? ` (${g.className})` : ''}</option>), [res]);
  const cards = useMemo(() => (res ? [...res.items].sort((a, b) => (!!a.studentId - !!b.studentId) || a.i - b.i) : []), [res]);
  const chosen = res ? res.items.filter(x => x.ok && choice[x.i]) : [];
  const ids = chosen.map(x => choice[x.i]);
  const twice = new Set(ids.filter((id, k) => ids.indexOf(id) !== k));
  const without = res ? res.girls.filter(g => !g.hasPhoto && !ids.includes(String(g.id))) : [];

  const submit = async () => {
    if (twice.size) { setError('The same girl is chosen for two pictures. Please fix the red ones.'); return; }
    const ok = await save(async () => {
      const N = 10;   // ~20-30 KB each after shrinking -> well under the 1 MB request limit (30 could go over)
      for (let k = 0; k < chosen.length; k += N) {
        setProgress(`${Math.min(k + N, chosen.length)} / ${chosen.length}`);
        const photos = await Promise.all(chosen.slice(k, k + N).map(async x =>
          ({ studentId: Number(choice[x.i]), photo: await shrinkImage(`/api/photos/preview/${res.token}/${x.i}`) })));
        await api.post('/api/photos/save', { photos });
      }
      await api.post('/api/photos/keep', { token: res.token });   // returns at once; the Word file is saved in the background
      return true;
    });
    setProgress('');
    if (ok) { toast(`${chosen.length} photos saved`); (onSaved || onClose)(); }
  };

  return (
    <Modal wide title="Picture page" onClose={onClose}
      footer={res ? <div className="right">
        <span className="muted">{chosen.length} photos</span>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !chosen.length} onClick={submit}>{busy ? (progress ? `Saving ${progress}…` : 'Working…') : 'Save'}</button>
      </div> : null}>
      <ErrorBox error={error} />
      {!res && <>
        <div className="dropzone" role="button" tabIndex={0} onClick={() => fileRef.current?.click()}
          onKeyDown={e => { if (e.key === 'Enter') fileRef.current?.click(); }}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
          <Icon name="file" size={30} className="drop-icon" /><br />
          {busy ? 'Reading…' : 'Picture page (Word)'}
          <div className="muted small-text" style={{ marginTop: 4 }}>Each photo with the girl's name under it</div>
        </div>
        <input ref={fileRef} type="file" accept=".docx" hidden onChange={e => upload(e.target.files[0])} />
      </>}
      {res && <>
        <p className="muted" style={{ marginTop: 0 }}>{fileName} · {res.items.length} pictures · {res.items.filter(x => x.studentId).length} matched</p>
        {without.length > 0 && (
          <div className="warn-box" style={{ marginBottom: 12 }}>{without.length} girls have no photo
            <details><summary>Show</summary><ul>{without.map(g => <li key={g.id}>{g.name}</li>)}</ul></details></div>
        )}
        <div className="photo-grid">
          {cards.map(x => <PhotoCard key={x.i} x={x} token={res.token} value={choice[x.i] || ''}
            dup={twice.has(choice[x.i])} options={options} onPick={onPick} />)}
        </div>
      </>}
    </Modal>
  );
}
