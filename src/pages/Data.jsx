// Exports page (#/exports/<tab>). USER (Jan 2027): two tabs -
//   Main: the Excel downloads (were Setup -> Excel) + the girls list uploaded at the start of the year.
//   Mechaneches Booklet: cover pages, Mechaneches logs, girls' pages (print; always from the current lists).
// The picture page upload moved to Setup -> School year (PicturePageCard below).
import React, { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api, formatDateTime } from '../api.js';
import { useLoad, ErrorBox, Loading, toast } from '../components/ui.jsx';
import { PhotosForm } from '../components/Photos.jsx';

const kb = n => n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

function FileLine({ f }) {
  if (!f) return <p className="muted">Not uploaded yet</p>;
  if (f.saving) return <p className="muted">Saving…</p>;
  return <p>{f.name}<br /><span className="muted small-text">{formatDateTime(f.uploadedAt)}{f.uploadedBy ? ` · ${f.uploadedBy}` : ''} · {kb(f.size)}</span></p>;
}

/** The uploaded files (/api/files); looks again every 5 seconds while a big file is still going online. */
function useFiles() {
  const load = useLoad('/api/files');
  const saving = Object.values(load.data?.files || {}).some(f => f.saving);
  useEffect(() => {
    if (!saving) return undefined;
    const t = setInterval(load.reload, 5000);
    return () => clearInterval(t);
  }, [saving, load.reload]);
  return load;
}

const TABS = [
  { key: 'main', label: 'Main' },
  { key: 'booklet', label: 'Mechaneches Booklet' },
];

export default function Exports({ sub }) {
  const tab = TABS.some(t => t.key === sub) ? sub : 'main';
  return (
    <>
      <div className="page-head"><div><h1>Exports</h1></div></div>
      <div className="tabs settings-tabs" role="tablist">
        {TABS.map(t => (
          <a key={t.key} role="tab" aria-selected={tab === t.key} className={`tab-link${tab === t.key ? ' active' : ''}`} href={`#/exports/${t.key}`}>{t.label}</a>
        ))}
      </div>
      <div className="settings-pane">
        {tab === 'main' ? <MainTab /> : <BookletTab />}
      </div>
    </>
  );
}

const EXCEL = [
  { what: 'all', title: 'Mechaneches Meeting System – all data', primary: true },
  { what: 'meetings', title: 'Meeting tracker' },
  { what: 'students', title: 'Students' },
  { what: 'mechanchos', title: 'Mechanchos' },
  { what: 'rooms', title: 'Rooms' },
  { what: 'templates', title: 'Weekly templates' },
];

function MainTab() {
  const { data, error } = useFiles();
  return (
    <div className="doc-grid">
      {EXCEL.map(e => (
        <div key={e.what} className="card doc-card">
          <h3>{e.title}</h3>
          <p className="muted">Excel</p>
          <a className={`btn${e.primary ? ' primary' : ''}`} href={`/api/export/${e.what}`} download><Icon name="download" size={18} /> Download</a>
        </div>
      ))}
      <div className="card doc-card">
        <h3>Girls list</h3>
        <ErrorBox error={error} />
        {data ? <FileLine f={data.files.students} /> : <Loading />}
        {data?.files.students && !data.files.students.saving && <a className="btn" href="/api/files/students" download><Icon name="download" size={18} /> Download</a>}
      </div>
    </div>
  );
}

/** Mechaneches Booklet: which Mechaneches + the order of the girls' pages, then one Print per part (or all of it). */
function BookletTab() {
  const { data, error, setData } = useLoad('/api/booklet');
  const [mech, setMech] = useState('');
  const [sort, setSort] = useState('mech');
  const [name, setName] = useState(null); // school name being typed
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const saveName = async () => {
    if (name === null || name.trim() === data.schoolName) { setName(null); return; }
    try { const r = await api.put('/api/booklet/school-name', { name }); setData({ ...data, schoolName: r.schoolName }); setName(null); toast('Saved'); }
    catch (e) { toast(e.message); }
  };
  const mechs = data.mechanchos.filter(m => data.girls.some(g => g.mechanechesId === m.id));
  const href = parts => `#/print/booklet?parts=${parts}${mech ? `&mech=${mech}` : ''}${sort === 'name' && parts.includes('girls') ? '&sort=name' : ''}`;
  const count = mech ? 1 : mechs.length;
  const girls = data.girls.filter(g => (mech ? String(g.mechanechesId) === mech : true)).length;
  return (
    <>
      <div className="toolbar">
        <select value={mech} onChange={e => setMech(e.target.value)} aria-label="Mechaneches">
          <option value="">All Mechanchos</option>
          {mechs.map(m => <option key={m.id} value={String(m.id)}>{m.name}</option>)}
        </select>
        <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Order of the girls' pages">
          <option value="mech">By Mechaneches</option><option value="name">By girl</option>
        </select>
      </div>
      <div className="doc-grid">
        <div className="card doc-card">
          <h3>Cover pages</h3>
          <p className="muted">{count} Mechanchos</p>
          <label className="small-text muted">School name
            <input value={name ?? data.schoolName} onChange={e => setName(e.target.value)} onBlur={saveName}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} placeholder="On the covers and logs" /></label>
          <a className="btn" href={href('cover')}><Icon name="print" size={18} /> Print</a>
        </div>
        <div className="card doc-card">
          <h3>Mechaneches logs</h3>
          <p className="muted">{count} Mechanchos · {girls} girls</p>
          <a className="btn" href={href('log')}><Icon name="print" size={18} /> Print</a>
        </div>
        <div className="card doc-card">
          <h3>Girls' pages</h3>
          <p className="muted">{girls} girls</p>
          <a className="btn" href={href('girls')}><Icon name="print" size={18} /> Print</a>
        </div>
        <div className="card doc-card">
          <h3>Whole booklet</h3>
          <p className="muted">Cover, log, girls' pages</p>
          <a className="btn primary" href={href('cover,log,girls')}><Icon name="print" size={18} /> Print</a>
        </div>
      </div>
    </>
  );
}

/** Setup -> School year: the picture page (Word) with the girls' photos - upload / download. */
export function PicturePageCard() {
  const { data, error, reload } = useFiles();
  const [open, setOpen] = useState(false);
  const f = data?.files.pictures;
  return (
    <div className="card">
      <h2>Picture page</h2>
      <ErrorBox error={error} />
      {data ? <FileLine f={f} /> : <Loading />}
      {data && <p className="muted small-text">{data.photos} photos · {data.girls} girls</p>}
      <div className="doc-actions">
        <button className="primary" onClick={() => setOpen(true)}><Icon name="import" size={18} /> Upload</button>
        {f && !f.saving && <a className="btn" href="/api/files/pictures" download><Icon name="download" size={18} /> Download</a>}
      </div>
      {open && <PhotosForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); reload(); }} />}
    </div>
  );
}
