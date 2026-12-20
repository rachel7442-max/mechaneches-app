import React, { useRef, useState } from 'react';
import { api, longDate, shortDate, addDays, dayOf, formatDateTime } from '../api.js';
import { useLoad, Modal, ErrorBox, Loading, useSaver, toast } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

/** "2027-2028" for a date in that school year (a year runs roughly August to July). */
const yearLabel = iso => { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return m >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`; };
const range = (a, b) => (a ? `${shortDate(a)}, ${a.slice(0, 4)} – ${shortDate(b)}, ${b.slice(0, 4)}` : '');

/** Settings card: start a new school year. */
export function NewYearCard() {
  const [open, setOpen] = useState(false);
  return (
    <div className="card">
      <h2>New school year</h2>
      <button className="primary" onClick={() => setOpen(true)}><Icon name="calendar" size={18} /> Start a new school year…</button>
      {open && <NewYearWizard onClose={() => setOpen(false)} />}
    </div>
  );
}

function NewYearWizard({ onClose }) {
  const { data: info } = useLoad('/api/years');
  const [start, setStart] = useState('');
  const [name, setName] = useState('');
  const [preview, setPreview] = useState(null);
  const [agree, setAgree] = useState(false);
  const [done, setDone] = useState(null);
  const [downloaded, setDownloaded] = useState(false);
  const fileRef = useRef(null);
  const { busy, error, setError, save } = useSaver();

  const startDate = start || info?.suggestedStart || '';
  const sunday = startDate ? addDays(startDate, -dayOf(startDate)) : '';
  const yearName = name || (sunday ? yearLabel(sunday) : '');

  const upload = async file => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { setError('Please choose an Excel file ending in .xlsx'); return; }
    const res = await save(() => api.upload(`/api/years/preview?start=${sunday}&name=${encodeURIComponent(file.name)}`, file));
    if (res) { setPreview(res); setAgree(false); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const confirm = async () => {
    const res = await save(() => api.post('/api/years/confirm', { token: preview.token, name: yearName }));
    if (res) { setDone(res); toast(`School year ${res.name} started`); }
  };

  if (!info) return <Modal title="Start a new school year" onClose={onClose}><Loading /></Modal>;

  if (done) {
    const r = done.result;
    return (
      <Modal wide title={`School year ${done.name} has started`} onClose={() => { onClose(); window.location.reload(); }}
        footer={<div className="right"><a className="btn primary" href="#/weeks" onClick={() => setTimeout(() => window.location.reload(), 50)}>Go to Weekly Scheduling</a></div>}>
        <div className="ok-box">Done. A backup of everything from before was saved first ({done.backup}).</div>
        <ul className="summary-list">
          <li><span className="num">{r.studentsAdded}</span> new girls added, <span className="num">{r.studentsUpdated}</span> returning girls updated</li>
          <li><span className="num">{r.studentsDeleted}</span> girls who are not on the new list were removed</li>
          <li><span className="num">{r.meetingsDeleted}</span> meetings and <span className="num">{r.notesDeleted}</span> notes from last year deleted</li>
          <li>Last year is saved as <strong>Mechaneches All Data {r.archived}</strong>: Settings → School year → Past school years</li>
          <li>Weekly templates, rooms, Mechanchos and office accounts were kept</li>
        </ul>
      </Modal>
    );
  }

  const p = preview;
  const st = p?.plan.students;
  return (
    <Modal wide title="Start a new school year" onClose={onClose}
      footer={p ? <>
        <button onClick={() => setPreview(null)}>Choose a different file</button>
        <div className="right">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || (p.toDelete.length > 0 && !agree) || !downloaded} onClick={confirm}>
            {busy ? 'Working…' : `Start school year ${yearName}`}</button>
        </div>
      </> : null}>
      <ErrorBox error={error} />

      <div className={`step-download ${downloaded ? 'ok-box' : 'warn-box'}`}>
        <strong>1. Download this year's data</strong>
        <div style={{ marginTop: 8 }}>
          <a className="btn" href="/api/export/archive" download onClick={() => setDownloaded(true)}><Icon name="download" size={18} /> This year's data (Excel)</a>
          {downloaded && <span style={{ marginLeft: 10 }}>✓ Downloaded</span>}
        </div>
      </div>

      {!p && <>
        <h3 style={{ margin: '18px 0 8px', fontWeight: 500 }}>2. New list of girls</h3>
        <div className="row">
          <div className="field"><label>First day of the new school year
            <input type="date" value={startDate} onChange={e => setStart(e.target.value)} /></label>
            {sunday && <div className="hint">Starts the week of {longDate(sunday)}. Meetings before that are deleted.</div>}
          </div>
          <div className="field"><label>Name of the new year
            <input value={yearName} onChange={e => setName(e.target.value)} placeholder="e.g. 2027-2028" /></label></div>
        </div>
        <div className="dropzone" role="button" tabIndex={0} onClick={() => fileRef.current?.click()}
          onKeyDown={e => { if (e.key === 'Enter') fileRef.current?.click(); }}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
          <Icon name="file" size={34} className="drop-icon" /><br />
          <strong>{busy ? 'Reading the file…' : 'Choose the Excel file with the new list of girls'}</strong>
          <p className="muted" style={{ margin: '6px 0 0' }}>Columns: Name, Mechaneches, Class (or a "DATA TAB" sheet). You will see a preview first.</p>
        </div>
        <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={e => upload(e.target.files[0])} />
      </>}

      {p && <>
        <p className="muted">File: <strong>{p.fileName}</strong> · new year <strong>{yearName}</strong> starts {longDate(p.start)}</p>
        {p.plan.warnings.length > 0 && (
          <div className="warn-box"><strong>Please note:</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>{p.plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
        )}
        <ul className="summary-list">
          <li><Icon name="trash" size={18} /> <strong>Delete</strong> <span className="num">{p.archive.meetings}</span> meetings
            {p.archive.meetings > 0 && <> ({range(p.archive.f, p.archive.l)})</>}
            {' '}and all notes
            {!downloaded && <div className="small-text" style={{ color: 'var(--danger, #b42318)' }}>Download this year's data first (step 1).</div>}
            <div className="muted small-text">Saved first as "Mechaneches All Data {info.years[0]?.name}" (Settings → School year → Past school years).</div></li>
          <li><Icon name="plus" size={18} /> <strong>Add</strong> <span className="num">{st.add.length}</span> new girls
            {st.add.length > 0 && <details><summary>Show</summary><ul>{st.add.map((s, i) => <li key={i}>{s.first} {s.last} – {s.className || 'no class'} – {s.mech || 'no Mechaneches'}</li>)}</ul></details>}</li>
          <li><Icon name="students" size={18} /> <strong>Keep</strong> <span className="num">{st.update.length + st.unchanged}</span> returning girls (matched by name)
            {st.update.length > 0 && <> — <span className="num">{st.update.length}</span> get a new class or Mechaneches
              <details><summary>Show changes</summary><ul>{st.update.map((u, i) => <li key={i}><strong>{u.name}</strong>: {u.desc.join('; ')}</li>)}</ul></details></>}
            <div className="muted small-text">Their meeting count starts again from zero for the new year.</div></li>
        </ul>
        {p.toDelete.length > 0 && (
          <div className="error-box">
            <strong><span className="num" style={{ color: 'inherit' }}>{p.toDelete.length}</span> girls are not on the new list and will be removed</strong> (graduated / left).
            Their archived meetings keep their names.
            <details><summary>Show the list</summary><ul>{p.toDelete.map((s, i) => <li key={i}>{s.name} {s.className && `(${s.className})`}</li>)}</ul></details>
            <label className="check" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
              I checked the list — remove these {p.toDelete.length} girls
            </label>
          </div>
        )}
        <div className="ok-box">
          <strong>Kept as they are:</strong> {p.keep.templates} weekly template(s) with {p.keep.templateSlots} slots,
          {' '}{p.keep.rooms} rooms, {p.keep.mechanchos} Mechanchos{p.plan.mechanchos.add.length > 0 && <> (+{p.plan.mechanchos.add.length} new from the file)</>},
          {' '}{p.keep.users} office account(s). A backup is made before anything changes.
        </div>
      </>}
    </Modal>
  );
}

/** Finished school years: the "All Data" Excel saved when the next year started (Settings → School year). */
export function PastYearsCard() {
  const { data, error } = useLoad('/api/year-archives');
  return (
    <div className="card">
      <h2>Past school years</h2>
      <ErrorBox error={error} />
      {!data ? <Loading /> : !data.archives.length ? <p className="muted">None yet. Saved here when a new school year is started.</p> : (
        <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
          <table>
            <tbody>{data.archives.map(a => (
              <tr key={a.id}>
                <td><strong>{a.name}</strong><div className="muted small-text">{a.fileName}</div></td>
                <td className="muted small-text">Saved {formatDateTime(a.createdAt)}{a.createdBy ? ` · ${a.createdBy}` : ''}</td>
                <td className="actions-cell"><a className="btn small" href={`/api/year-archives/${a.id}`} download><Icon name="download" size={16} /> Download</a></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
