import React, { useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { RemindersBox } from '../components/Notes.jsx';
import { api, matches, formatTime, shortDate, STATUS, RS_REASONS } from '../api.js';
import { useLoad, Modal, ErrorBox, Loading, useForm, useSaver, toast } from '../components/ui.jsx';

function hashParam(name) {
  const q = window.location.hash.split('?')[1];
  return q ? new URLSearchParams(q).get(name) : null;
}

export default function Students() {
  const { data, error, reload } = useLoad('/api/students');
  const { data: mechData } = useLoad('/api/mechanchos');
  const { data: tracker } = useLoad('/api/students/tracker');
  const [search, setSearch] = useState('');
  const [cls, setCls] = useState('');
  const [mech, setMech] = useState(hashParam('mech') || '');
  const [editing, setEditing] = useState(null); // student object, or {} for new
  const [sortBy, setSortBy] = useState('name');
  const [classesOpen, setClassesOpen] = useState(false);

  const students = data?.students || [];
  const mechanchos = mechData?.mechanchos || [];
  const classes = useMemo(() => [...new Set(students.map(s => s.className).filter(Boolean))].sort(), [students]);

  const shown = students.filter(s =>
    (!cls || s.className === cls) &&
    (!mech || (mech === 'none' ? !s.mechanechesId : String(s.mechanechesId) === mech)) &&
    matches(search, s.firstName, s.lastName, s.className, s.mechanechesName));

  const sorted = sortBy === 'name' ? shown : [...shown].sort((a, b) =>
    sortBy === 'longest' ? (a.lastCompleted || '').localeCompare(b.lastCompleted || '') || a.lastName.localeCompare(b.lastName)
      : sortBy === 'rs' ? b.rsCount - a.rsCount || a.lastName.localeCompare(b.lastName)
        : sortBy === 'mech' ? (a.mechanechesName || '~').localeCompare(b.mechanechesName || '~') || a.lastName.localeCompare(b.lastName)
        : (a.className || '').localeCompare(b.className || '') || a.lastName.localeCompare(b.lastName));

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Students</h1>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="primary" onClick={() => setEditing({})}><Icon name="plus" size={18} /> Add a student</button>
          <button onClick={() => setClassesOpen(true)}>Change classes</button>
          <a className="btn" href="/api/export/meetings" download><Icon name="download" size={18} /> Meeting tracker (Excel)</a>
        </div>
      </div>

      <div className="toolbar">
        <input type="search" placeholder="Search by name…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search students" />
        <select value={cls} onChange={e => setCls(e.target.value)} aria-label="Filter by class">
          <option value="">All classes</option>
          {classes.map(c => <option key={c} value={c}>Class {c}</option>)}
        </select>
        <select value={mech} onChange={e => setMech(e.target.value)} aria-label="Filter by Mechaneches">
          <option value="">All Mechanchos</option>
          <option value="none">— No Mechaneches —</option>
          {mechanchos.map(m => <option key={m.id} value={String(m.id)}>{m.shortName}</option>)}
        </select>
        <select value={sortBy} onChange={e => setSortBy(e.target.value)} aria-label="Sort">
          <option value="name">Sort: name</option>
          <option value="longest">Sort: longest since met</option>
          <option value="rs">Sort: most RS</option>
          <option value="mech">Sort: Mechaneches</option>
          <option value="class">Sort: class</option>
        </select>
        <span className="count">{shown.length} student{shown.length === 1 ? '' : 's'}</span>
      </div>

      <div className="card tight">
        <div className="table-wrap">
          <table className="students-table tracker-table">
            <colgroup><col style={{ width: 170 }} /><col style={{ width: 56 }} /><col style={{ width: 118 }} /><col /></colgroup>
            <thead><tr><th>Name</th><th>Class</th><th>Mechaneches</th><th>Meetings</th></tr></thead>
            <tbody>
              {sorted.map(s => (
                <tr key={s.id} className="clickable" onClick={() => setEditing(s)}>
                  <td className="tr-name">{s.firstName} {s.lastName}
                    {s.additionalInfo ? <> <span className="badge blue" title="Has additional information"><Icon name="lock" size={12} /></span></> : null}</td>
                  <td>{s.className}</td>
                  <td className="tr-mech">{s.mechanechesName || '—'}</td>
                  <td><div className="tr-dates">{(tracker?.meetings[s.id] || []).map(m => <TrackerDate key={m.id} m={m} today={tracker.today} />)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small-text tracker-legend"><span className="td-done">happened</span> <span className="td-rs">RS</span> did not happen · <span className="td-q">?</span> not marked · <span className="td-booked">booked</span></p>
          {!shown.length && <div className="empty">{students.length ? 'No students match your search.' : 'No students yet. Add one, or import your Excel workbook.'}</div>}
        </div>
      </div>

      {editing && (
        <StudentForm student={editing} mechanchos={mechanchos} classes={classes}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      {classesOpen && <ClassesForm students={students} classes={classes}
        onClose={() => setClassesOpen(false)} onSaved={() => { setClassesOpen(false); reload(); }} />}
    </>
  );
}

/** End of semester: upload an Excel with Name + new Class (the school mixes the classes), check, fix single girls, Save. */
function ClassesForm({ students, classes, onClose, onSaved }) {
  const [edits, setEdits] = useState({});       // girl id -> new class
  const [file, setFile] = useState(null);       // { name, notFound, notInFile }
  const [search, setSearch] = useState('');
  const fileRef = useRef(null);
  const { busy, error, setError, save } = useSaver();

  const finalOf = s => (edits[s.id] !== undefined ? edits[s.id] : s.className || '').trim();
  const changes = students.filter(s => finalOf(s) !== (s.className || '')).map(s => ({ id: s.id, className: finalOf(s) }));
  const girls = [...students].sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
    .filter(s => matches(search, s.firstName, s.lastName, s.className, edits[s.id]));

  const upload = async f => {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setError('Please choose an Excel file ending in .xlsx'); return; }
    const res = await save(() => api.upload('/api/students/classes/preview', f));
    if (res) { setEdits(res.classes); setFile({ name: f.name, notFound: res.notFound, notInFile: res.notInFile }); }
  };
  const submit = async () => {
    const res = await save(() => api.post('/api/students/classes', { changes }));
    if (res) { toast(`${res.changed} girls changed class`); onSaved(); }
  };

  return (
    <Modal wide title="Change classes" onClose={onClose}
      footer={<div className="right">
        <span className="muted">{changes.length} girls change</span>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !changes.length} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
      </div>}>
      <ErrorBox error={error} />
      <datalist id="class-list-all">{classes.map(c => <option key={c} value={c} />)}</datalist>
      <div className="classes-form">
        <div>
          <div className="dropzone" role="button" tabIndex={0} onClick={() => fileRef.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter') fileRef.current?.click(); }}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
            <Icon name="file" size={30} className="drop-icon" /><br />
            {busy ? 'Reading…' : file ? file.name : 'Excel with the new classes'}
            <div className="muted small-text" style={{ marginTop: 4 }}>Columns: Name, Class</div>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={e => upload(e.target.files[0])} />
          {file?.notFound.length > 0 && (
            <div className="warn-box" style={{ marginTop: 12 }}>{file.notFound.length} names in the file were not found
              <details><summary>Show</summary><ul>{file.notFound.map((n, i) => <li key={i}>{n}</li>)}</ul></details></div>
          )}
          {file?.notInFile.length > 0 && (
            <div className="warn-box" style={{ marginTop: 12 }}>{file.notInFile.length} girls are not in the file (class unchanged)
              <details><summary>Show</summary><ul>{file.notInFile.map((n, i) => <li key={i}>{n}</li>)}</ul></details></div>
          )}
        </div>
        <div>
          <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search girls" style={{ marginBottom: 8 }} />
          <div className="table-wrap" style={{ maxHeight: 440, overflowY: 'auto' }}>
            <table>
              <thead><tr><th>Name</th><th>Class</th><th>New class</th></tr></thead>
              <tbody>{girls.map(s => {
                const f = finalOf(s), changed = f !== (s.className || '');
                return (
                  <tr key={s.id} className={changed ? 'row-changed' : ''}>
                    <td>{s.lastName}, {s.firstName}</td>
                    <td className="muted">{s.className}</td>
                    <td><input value={edits[s.id] ?? s.className ?? ''} list="class-list-all" style={{ width: 110 }}
                      onChange={e => setEdits({ ...edits, [s.id]: e.target.value })} aria-label={`New class for ${s.firstName} ${s.lastName}`} /></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** One date in the tracker row: plain = happened, red RS, orange ? = not marked, blue outline = booked (still to come). */
function TrackerDate({ m, today }) {
  const d = shortDate(m.date);
  if (m.status === 'completed') return <span className="td td-done">{d}</span>;
  if (m.status === 'rs' || m.status === 'rsa') {
    const why = [RS_REASONS[m.rsReason], m.rsNote].filter(Boolean).join(': ');
    return <span className="td td-rs" title={why || 'Did not happen'}>{d} RS</span>;
  }
  if (m.date >= today) return <span className="td td-booked" title="Booked">{d}</span>;
  return <span className="td td-q" title="Not marked yet">{d} ?</span>;
}

export function StudentForm({ student, mechanchos, classes, onClose, onSaved }) {
  const isNew = !student.id;
  const [form, set] = useForm({
    firstName: student.firstName || '', lastName: student.lastName || '', className: student.className || '',
    mechanechesId: student.mechanechesId ? String(student.mechanechesId) : '', additionalInfo: student.additionalInfo || '',
    active: isNew ? true : !!student.active,
  });
  const { busy, error, save } = useSaver();

  const submit = async (e, overrides = {}) => {
    e?.preventDefault();
    const body = { ...form, ...overrides, mechanechesId: form.mechanechesId || null };
    const ok = await save(() => isNew ? api.post('/api/students', body) : api.put(`/api/students/${student.id}`, body));
    if (ok) { toast(isNew ? 'Student added' : 'Changes saved'); onSaved(); }
  };

  // Show active Mechanchos, plus the current one even if she was deactivated.
  const options = mechanchos.filter(m => m.active || String(m.id) === form.mechanechesId);

  return (
    <Modal wide title={isNew ? 'Add a student' : `${student.firstName} ${student.lastName}`} onClose={onClose}
      footer={<>
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="row">
          <div className="field"><label>First name<input value={form.firstName} onChange={set('firstName')} required /></label></div>
          <div className="field"><label>Last name<input value={form.lastName} onChange={set('lastName')} required /></label></div>
        </div>
        <div className="row">
          <div className="field"><label>Class
            <input value={form.className} onChange={set('className')} list="class-list" placeholder="e.g. 101" />
            <datalist id="class-list">{classes.map(c => <option key={c} value={c} />)}</datalist>
          </label></div>
          <div className="field"><label>Assigned Mechaneches
            <select value={form.mechanechesId} onChange={set('mechanechesId')}>
              <option value="">— None —</option>
              {options.map(m => <option key={m.id} value={String(m.id)}>{m.displayName} ({m.shortName}){m.active ? '' : ' – inactive'}</option>)}
            </select>
          </label></div>
        </div>
        <div className="field sensitive">
          <label><Icon name="lock" size={16} /> Additional information (office only)
            <textarea value={form.additionalInfo} onChange={set('additionalInfo')} placeholder="e.g. family situation or other relevant background" />
          </label>
          <div className="hint">Sensitive. Only visible to logged-in office staff, never on printouts.</div>
        </div>
        <button type="submit" hidden />
      </form>
      {!isNew && <RemindersBox showEmpty title="Notes" defaults={{ studentId: student.id }} url={`/api/notes?status=open&studentId=${student.id}`} />}
      {!isNew && <MeetingHistory studentId={student.id} assignedId={student.mechanechesId} />}
    </Modal>
  );
}

const fullDate = s => `${shortDate(s)}, ${s.slice(0, 4)}`;
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Her meetings up to today (newest first) - used in the table row and in her record. */
export function PastMeetings({ studentId }) {
  const { data } = useLoad(`/api/students/${studentId}/meetings`);
  if (!data) return <div className="muted small-text" style={{ padding: 8 }}>Loading…</div>;
  const today = todayIso();
  const past = data.meetings.filter(m => m.date <= today || m.status !== 'scheduled'); // marked meetings count as past
  const upcoming = data.meetings.filter(m => m.date > today && m.status === 'scheduled');
  if (!data.meetings.length) return <p className="muted" style={{ margin: 8 }}>No meetings yet.</p>;
  return (
    <div className="past-meetings">
      {upcoming.length > 0 && <p className="small-text" style={{ margin: '0 0 8px' }}><strong>Booked:</strong> {upcoming.map(m => `${shortDate(m.date)} with ${m.mechanechesName}`).join(' · ')}</p>}
      {past.length ? (
        <table className="mini-table">
          <thead><tr><th>Date</th><th>With</th><th>Happened?</th></tr></thead>
          <tbody>{past.map(m => (
            <tr key={m.id} className={m.status === 'rs' || m.status === 'rsa' ? 'is-rs' : ''}>
              <td><a href={`#/weeks/${m.weekId}`} onClick={e => e.stopPropagation()}>{fullDate(m.status === 'completed' ? m.actualDate || m.date : m.date)}</a></td>
              <td>{m.mechanechesName}</td>
              <td>
                {m.status === 'scheduled'
                  ? <span className="badge amber">Not marked yet</span>
                  : m.status === 'completed' ? <span className="badge green">Yes</span>
                    : <span className="badge red">No ({STATUS[m.status].label})</span>}
                {(m.status === 'rs' || m.status === 'rsa') && m.rsReason && <span className="small-text muted"> {RS_REASONS[m.rsReason]}{m.rsNote ? `: ${m.rsNote}` : ''}</span>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="muted small-text">No past meetings yet.</p>}
    </div>
  );
}

function MeetingHistory({ studentId }) {
  return (
    <>
      <h3 style={{ marginTop: 18 }}>Meetings</h3>
      <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10, padding: 10 }}>
        <PastMeetings studentId={studentId} />
      </div>
    </>
  );
}
