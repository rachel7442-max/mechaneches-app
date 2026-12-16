import React, { useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../api.js';
import { ErrorBox, useSaver } from '../components/ui.jsx';

function List({ items, render, label }) {
  if (!items?.length) return null;
  return (
    <details>
      <summary>Show {label || 'the list'} ({items.length})</summary>
      <ul>{items.map((x, i) => <li key={i}>{render(x)}</li>)}</ul>
    </details>
  );
}

export default function ImportPage() {
  const [preview, setPreview] = useState(null); // { token, fileName, sheetsUsed, plan }
  const [options, setOptions] = useState({ markMissingInactive: false, importTemplates: true, importHistory: true, templateNames: {} });
  const [result, setResult] = useState(null);
  const [over, setOver] = useState(false);
  const fileRef = useRef(null);
  const { busy, error, setError, save } = useSaver();

  const upload = async file => {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { setError('Please choose an Excel file ending in .xlsx'); return; }
    setResult(null);
    const res = await save(() => api.upload(`/api/import/preview?name=${encodeURIComponent(file.name)}`, file));
    if (res) { setPreview(res); setOptions({ markMissingInactive: false, importTemplates: true, importHistory: true, templateNames: {} }); }
  };

  const changeOption = async next => {
    setOptions(next);
    const res = await save(() => api.post('/api/import/replan', { token: preview.token, ...next }));
    if (res) setPreview(p => ({ ...p, plan: res.plan }));
  };

  const confirm = async () => {
    const res = await save(() => api.post('/api/import/confirm', { token: preview.token, ...options }));
    if (res) { setResult(res); setPreview(null); }
  };

  const reset = () => { setPreview(null); setResult(null); setError(''); if (fileRef.current) fileRef.current.value = ''; };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import from Excel</h1>
        </div>
      </div>
      <ErrorBox error={error} />

      {result && (
        <div className="card">
          <div className="ok-box"><strong>Import finished.</strong> A backup of the data from before the import was saved ({result.backup}).</div>
          <ul className="summary-list">
            <li><span className="num">{result.result.studentsAdded}</span> students added, <span className="num">{result.result.studentsUpdated}</span> updated
              {result.result.studentsDeactivated > 0 && <>, <span className="num">{result.result.studentsDeactivated}</span> marked inactive</>}</li>
            <li><span className="num">{result.result.mechanchosAdded}</span> Mechanchos added, <span className="num">{result.result.mechanchosUpdated}</span> updated</li>
            <li><span className="num">{result.result.roomsAdded}</span> rooms added, <span className="num">{result.result.roomsUpdated}</span> updated</li>
            <li><span className="num">{result.result.templateSlots}</span> weekly template slots loaded</li>
            {(result.result.historyAdded > 0 || result.result.historyUpdated > 0) && <li><span className="num">{result.result.historyAdded}</span> past meetings loaded{result.result.historyUpdated > 0 && <>, <span className="num">{result.result.historyUpdated}</span> updated</>} (see Weekly Scheduling)</li>}
          </ul>
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            <a className="btn primary" href="#/students">Go to Students</a>
            <a className="btn" href="#/templates">See the weekly template</a>
            <button onClick={reset}>Import another file</button>
          </div>
        </div>
      )}

      {!preview && !result && (
        <div className="card">
          <div className={`dropzone${over ? ' over' : ''}`} role="button" tabIndex={0}
            onClick={() => fileRef.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
            onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files[0]); }}>
            <p style={{ fontSize: '1.2rem', margin: 0 }}>{busy ? 'Reading the file…' : <><Icon name="file" size={36} className="drop-icon" /><br /><strong>Click here to choose an Excel file</strong>, or drag it here</>}</p>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={e => upload(e.target.files[0])} />
          <details style={{ marginTop: 16 }}><summary>Which files can I import?</summary>
          <ul className="muted">
            <li>The original <strong>Master grid</strong> workbook: the <strong>DATA TAB</strong> sheet (students) and the <strong>TEMPLATE</strong> sheet (weekly slots). Other sheets are ignored.</li>
            <li>A <strong>simple student list</strong>: any Excel file whose first row has the titles
              <strong> Name</strong>, <strong>Mechaneches</strong> and <strong>Class</strong> (the name column can also be called
              "Girl's Name" or "Student"). Full names are split into first and last name automatically
              ("Rivka Leah Gold" → first "Rivka Leah", last "Gold").</li>
            <li>Files exported from this system (Export to Excel), including after you edited them in Excel.</li>
            <li>Students are matched by first + last name: existing students are updated, new ones are added.</li>
          </ul>
          </details>
        </div>
      )}

      {preview && <Preview preview={preview} options={options} busy={busy} onChange={changeOption} onConfirm={confirm} onCancel={reset} />}
    </>
  );
}

function Preview({ preview, options, busy, onChange, onConfirm, onCancel }) {
  const { plan } = preview;
  const st = plan.students;
  const nothing = !(st && (st.add.length || st.update.length || (options.markMissingInactive && st.missing.length)))
    && !plan.mechanchos.add.length && !plan.mechanchos.update.length && !plan.rooms.add.length && !plan.rooms.update.length
    && !(options.importTemplates && plan.templates.length)
    && !(options.importHistory && plan.history && (plan.history.add || plan.history.update));

  return (
    <div className="card">
      <h2>Preview: {preview.fileName}</h2>
      <p className="muted">Sheets found: {preview.sheetsUsed.join(', ')}</p>

      {plan.warnings.length > 0 && (
        <div className="warn-box">
          <strong>Please note:</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}

      <h3 style={{ marginTop: 16 }}>This import will:</h3>
      <ul className="summary-list">
        {st && <>
          <li>Add <span className="num">{st.add.length}</span> new student{st.add.length === 1 ? '' : 's'}
            <List items={st.add} render={s => `${s.first} ${s.last} – ${s.className || 'no class'} – ${s.mech || 'no Mechaneches'}`} /></li>
          <li>Update <span className="num">{st.update.length}</span> existing student{st.update.length === 1 ? '' : 's'}
            {st.unchanged > 0 && <span className="muted"> ({st.unchanged} more are already up to date)</span>}
            <List items={st.update} render={u => <><strong>{u.name}</strong>: {u.desc.join('; ')}</>} /></li>
        </>}
        <li>Add <span className="num">{plan.mechanchos.add.length}</span> Mechanchos, update <span className="num">{plan.mechanchos.update.length}</span>
          <List items={plan.mechanchos.add} label="new Mechanchos" render={m => `${m.short} – "${m.display}"`} />
          <List items={plan.mechanchos.update} label="changes" render={u => <><strong>{u.name}</strong>: {u.desc.join('; ')}</>} /></li>
        <li>Add <span className="num">{plan.rooms.add.length}</span> rooms, update <span className="num">{plan.rooms.update.length}</span>
          <List items={plan.rooms.add} label="new rooms" render={r => r.name} /></li>
        {plan.templates.map(t => (
          <li key={t.fileName}>
            <label className="check">
              <input type="checkbox" checked={options.importTemplates} onChange={e => onChange({ ...options, importTemplates: e.target.checked })} />
              <span>Load <span className="num">{t.slots}</span> weekly slots into the template
                {' '}<input style={{ width: 200, display: 'inline-block', padding: '4px 8px' }} value={options.templateNames[t.fileName] ?? t.target}
                  aria-label="Template name"
                  onChange={e => onChange({ ...options, templateNames: { ...options.templateNames, [t.fileName]: e.target.value } })} />
              </span>
            </label>
            <div className="muted small-text" style={{ marginTop: 4, marginLeft: 30 }}>
              {t.byDay.map(d => `${d.day}: ${d.count}`).join(' · ')}
              {t.exists && options.importTemplates && <div className="warn-box" style={{ marginTop: 6 }}>A template called "{t.target}" already exists with {t.existingSlots} slots — they will be <strong>replaced</strong> by the {t.slots} slots from this file.</div>}
            </div>
          </li>
        ))}
        {plan.history && (
          <li>
            <label className="check">
              <input type="checkbox" checked={options.importHistory} onChange={e => onChange({ ...options, importHistory: e.target.checked })} />
              <span>Load <span className="num">{plan.history.add}</span> past meetings from the <strong>Yearly Schedule</strong>
                {plan.history.update > 0 && <>, and update <span className="num">{plan.history.update}</span> that are now marked</>}
                {plan.history.unchanged > 0 && <span className="muted"> ({plan.history.unchanged} are already in the system)</span>}</span>
            </label>
            <div className="muted small-text" style={{ marginTop: 4, marginLeft: 30 }}>
              {plan.history.counts.completed} completed (y), {plan.history.counts.rs + plan.history.counts.rsa} RS, {plan.history.counts.scheduled} not marked yet
              · {plan.history.weeks.length} weeks: {plan.history.weeks.map(w => w.weekStart.slice(5).replace('-', '/')).join(', ')}
              <br />These are used to work out when each girl last met her Mechaneches.
            </div>
          </li>
        )}
      </ul>

      {nothing &&<div className="ok-box">Everything in this file is already in the system — there is nothing to change.</div>}

      <div className="actions">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary big" disabled={busy || nothing} onClick={onConfirm}>{busy ? 'Working…' : 'Confirm import'}</button>
      </div>
    </div>
  );
}
