import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { RemindersBox } from '../components/Notes.jsx';
import { RequestsBox } from '../components/Requests.jsx';
import { PhotoBox } from '../components/Photos.jsx';
import { todayIso, api, matches, formatTime, shortDate, STATUS, RS_REASONS } from '../api.js';
import { setLeaveGuard, okToLeave } from '../leave.js';
import { useLoad, Modal, ErrorBox, Loading, useForm, useSaver, toast } from '../components/ui.jsx';

function hashParam(name) {
  const q = window.location.hash.split('?')[1];
  return q ? new URLSearchParams(q).get(name) : null;
}

export default function Students() {
  const { data, error, reload } = useLoad('/api/students');
  const { data: mechData } = useLoad('/api/mechanchos');
  const { data: tracker } = useLoad('/api/students/tracker');
  const grid = useMemo(() => trackerGrid(tracker), [tracker]);
  const [search, setSearch] = useState('');
  const [cls, setCls] = useState('');
  const [mech, setMech] = useState(hashParam('mech') || '');
  const [editing, setEditing] = useState(null); // student object, or {} for new
  // #/students?edit=ID (from Data -> Backups -> Data check) opens that girl
  const [editId, setEditId] = useState(() => Number(hashParam('edit')) || null);
  useEffect(() => {
    const on = () => { const id = Number(hashParam('edit')); if (id) setEditId(id); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    if (!editId || !data) return;
    const s = data.students.find(x => x.id === editId);
    if (s) setEditing(s);
    setEditId(null);
  }, [editId, data]);
  const [sortBy, setSortBy] = useState('name');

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
    <div className="tracker-page">
      <div className="page-head">
        <div>
          <h1>Meeting Tracker</h1>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="primary" onClick={() => setEditing({})}><Icon name="plus" size={18} /> Add a student</button>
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
      </div>

      <div className="card tight tracker-card">
        <div className="table-wrap tracker-scroll">
          {/* USER (Dec 2026): a neat grid - meeting 1, 2, 3... each in its own column; a new semester starts a new block of
              columns after a line (block width = the girl with the most meetings in that semester). */}
          <table className="students-table tracker-table" style={{ width: 344 + grid.cols * DATE_W }}>
            <colgroup><col style={{ width: 170 }} /><col style={{ width: 56 }} /><col style={{ width: 118 }} />
              {Array.from({ length: grid.cols }, (_, i) => <col key={i} style={{ width: DATE_W }} />)}</colgroup>
            <thead><tr><th className="tr-fix0">Name</th><th className="tr-fix1">Class</th><th className="tr-fix2">Mechaneches</th>
              {grid.blocks.flatMap((n, b) => Array.from({ length: n }, (_, i) => (
                <th key={`${b}-${i}`} className={`tr-num${b && !i ? ' sem-start' : ''}`} title={b && !i ? `New semester from ${shortDate(grid.starts[b - 1])}` : undefined}>{i + 1}</th>)))}
              {!grid.cols && <th />}</tr></thead>
            <tbody>
              {sorted.map(s => {
                const parts = grid.split(tracker?.meetings[s.id] || []);
                return (
                  <tr key={s.id} className="clickable" onClick={() => setEditing(s)}>
                    <td className="tr-name tr-fix0">{s.lastName}, {s.firstName}</td>
                    <td className="tr-fix1">{s.className}</td>
                    <td className="tr-mech tr-fix2">{s.mechanechesName || '—'}</td>
                    {grid.blocks.flatMap((n, b) => Array.from({ length: n }, (_, i) => {
                      const m = parts[b][i];
                      return <td key={`${b}-${i}`} className={`tr-cell${b && !i ? ' sem-start' : ''}`}>{m && <TrackerDate m={m} today={tracker.today} />}</td>;
                    }))}
                    {!grid.cols && <td />}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <div className="empty">{students.length ? 'No students match your search.' : 'No students yet. Add one, or import your Excel workbook.'}</div>}
          <p className="muted small-text tracker-legend"><span className="td-done">Happened</span> <span className="td-other">Another Mechaneches</span> <span className="td-rs">Did Not Happen</span> · <span className="td-q">?</span> Not Marked · <span className="td-booked">Booked</span></p>
          <p className="count students-count">{shown.length} student{shown.length === 1 ? '' : 's'}</p>
        </div>
      </div>

      {editing && (
        <StudentForm student={editing} mechanchos={mechanchos} classes={classes}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </div>
  );
}

/** "12 names were not found  ▸ Show" */
function NameList({ items, text }) {
  if (!items?.length) return null;
  return (
    <div className="warn-box" style={{ marginTop: 12 }}>{items.length} {text}
      <details><summary>Show</summary><ul>{items.map((n, i) => <li key={i}>{n}</li>)}</ul></details></div>
  );
}

/** New semester: upload an Excel with Name + new Class and/or Mechaneches (the school mixes classes), check, fix single
 *  girls, Save. Only her record changes; past meetings keep the class and Mechaneches they had. */
/** Setup -> New semester (USER, Dec 2026: moved here from the Meeting Tracker). */
export function SemesterTab() {
  const { data, error, reload } = useLoad('/api/students');
  const { data: mechData, error: mechError } = useLoad('/api/mechanchos');
  const [round, setRound] = useState(0); // a new, empty form after each save
  if (error || mechError) return <ErrorBox error={error || mechError} />;
  if (!data || !mechData) return <Loading />;
  const students = data.students;
  const classes = [...new Set(students.map(s => s.className).filter(Boolean))].sort();
  return <SemesterForm key={round} inline students={students} classes={classes} mechanchos={mechData.mechanchos}
    onClose={() => setRound(r => r + 1)} onSaved={() => { setRound(r => r + 1); reload(); }} />;
}

function SemesterForm({ students, classes, mechanchos, onClose, onSaved, inline = false }) {
  const [doClass, setDoClass] = useState(true);
  const [doMech, setDoMech] = useState(true);
  const [edits, setEdits] = useState({});       // girl id -> new class
  const [mechEdits, setMechEdits] = useState({}); // girl id -> new Mechaneches id ('' = none)
  const [file, setFile] = useState(null);       // { name, notFound, notInFile, unknownMechs }
  const [search, setSearch] = useState('');
  const fileRef = useRef(null);
  const { busy, error, setError, save } = useSaver();

  const curMech = s => (s.mechanechesId ? String(s.mechanechesId) : '');
  const finalOf = s => (edits[s.id] !== undefined ? edits[s.id] : s.className || '').trim();
  const finalMech = s => (mechEdits[s.id] !== undefined ? mechEdits[s.id] : curMech(s));
  const classChanged = s => doClass && finalOf(s) !== (s.className || '');
  const mechChanged = s => doMech && finalMech(s) !== curMech(s);
  const changes = students.filter(s => classChanged(s) || mechChanged(s)).map(s => ({
    id: s.id,
    ...(classChanged(s) ? { className: finalOf(s) } : {}),
    ...(mechChanged(s) ? { mechanechesId: finalMech(s) || null } : {}),
  }));
  // On its own Setup tab: leaving with unsaved changes asks first (a link in the app, or closing / reloading the page)
  const unsaved = inline && changes.length > 0 && !busy;
  useEffect(() => {
    if (!unsaved) return;
    setLeaveGuard(() => confirm('Leave New semester? Your changes will be lost.')); // the Back arrow asks this too
    const onClick = e => {
      const a = e.target.closest?.('a[href^="#"]');
      if (a && !okToLeave()) { e.preventDefault(); e.stopPropagation(); }
    };
    const onUnload = e => { e.preventDefault(); e.returnValue = ''; };
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => { setLeaveGuard(null); document.removeEventListener('click', onClick, true); window.removeEventListener('beforeunload', onUnload); };
  }, [unsaved]);
  const mechName = id => String(id || '').startsWith('new:') ? String(id).slice(4) : mechanchos.find(m => String(m.id) === String(id))?.shortName || '';
  const girls = [...students].sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
    .filter(s => matches(search, s.firstName, s.lastName, s.className, edits[s.id], s.mechanechesName, mechName(mechEdits[s.id])));
  const mechOptions = mechanchos.filter(m => m.active);

  const upload = async f => {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setError('Please choose an Excel file ending in .xlsx'); return; }
    const res = await save(() => api.upload('/api/students/classes/preview', f));
    if (res) {
      setEdits(res.classes);
      setMechEdits(Object.fromEntries(Object.entries(res.mechs).map(([k, v]) => [k, String(v)])));
      setDoClass(Object.keys(res.classes).length > 0);
      setDoMech(Object.keys(res.mechs).length > 0 || res.unknownMechs.length > 0);
      setFile({ name: f.name, notFound: res.notFound, notInFile: res.notInFile, unknownMechs: res.unknownMechs });
    }
  };
  const submit = async () => {
    const res = await save(() => api.post('/api/students/classes', { changes }));
    if (res) { toast(`${res.changed} girls changed`); onSaved(); }
  };

  return (
    <Frame inline={inline} onClose={onClose}
      footer={<div className="right">
        <span className="muted">{changes.length} girls change</span>
        <button onClick={() => { if (!inline || !changes.length || confirm('Start over? Your changes will be lost.')) onClose(); }} disabled={busy || (inline && !changes.length && !file)}>{inline ? 'Start over' : 'Cancel'}</button>
        <button className="primary" disabled={busy || !changes.length} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
      </div>}>
      <ErrorBox error={error} />
      <datalist id="class-list-all">{classes.map(c => <option key={c} value={c} />)}</datalist>
      <div className="classes-form">
        <div>
          <label className="check"><input type="checkbox" checked={doClass} onChange={e => setDoClass(e.target.checked)} /> Change classes</label>
          <label className="check" style={{ marginBottom: 12 }}><input type="checkbox" checked={doMech} onChange={e => setDoMech(e.target.checked)} /> Change Mechanchos</label>
          <div className="dropzone" role="button" tabIndex={0} onClick={() => fileRef.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter') fileRef.current?.click(); }}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
            <Icon name="file" size={30} className="drop-icon" /><br />
            {busy ? 'Reading…' : file ? file.name : 'Excel with the new list'}
            <div className="muted small-text" style={{ marginTop: 4 }}>Columns: Name, Class and/or Mechaneches</div>
          </div>
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={e => upload(e.target.files[0])} />
          <NameList items={file?.unknownMechs} text="new Mechanchos will be added" />
          <NameList items={file?.notFound} text="names in the file were not found" />
          <NameList items={file?.notInFile} text="girls are not in the file (unchanged)" />
        </div>
        <div>
          <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search girls" style={{ marginBottom: 8 }} />
          <div className="table-wrap" style={{ maxHeight: 440, overflowY: 'auto' }}>
            <table>
              <thead><tr><th>Name</th>
                {doClass && <><th>Class</th><th>New class</th></>}
                {doMech && <><th>Mechaneches</th><th>New Mechaneches</th></>}</tr></thead>
              <tbody>{girls.map(s => (
                <tr key={s.id} className={classChanged(s) || mechChanged(s) ? 'row-changed' : ''}>
                  <td>{s.lastName}, {s.firstName}</td>
                  {doClass && <>
                    <td className="muted">{s.className}</td>
                    <td><input value={edits[s.id] ?? s.className ?? ''} list="class-list-all" style={{ width: 80 }}
                      onChange={e => setEdits({ ...edits, [s.id]: e.target.value })} aria-label={`New class for ${s.firstName} ${s.lastName}`} /></td>
                  </>}
                  {doMech && <>
                    <td className="muted">{s.mechanechesName}</td>
                    <td><select value={finalMech(s)} style={{ width: 140 }}
                      onChange={e => setMechEdits({ ...mechEdits, [s.id]: e.target.value })} aria-label={`New Mechaneches for ${s.firstName} ${s.lastName}`}>
                      <option value="">—</option>
                      {mechOptions.map(m => <option key={m.id} value={String(m.id)}>{m.shortName}</option>)}
                      {(file?.unknownMechs || []).map(n => <option key={n} value={'new:' + n}>{n} (new)</option>)}
                      {s.mechanechesId && !mechOptions.some(m => m.id === s.mechanechesId) && <option value={curMech(s)}>{s.mechanechesName}</option>}
                    </select></td>
                  </>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </div>
    </Frame>
  );
}

const DATE_W = 70; // one meeting column (USER: narrow, so more meetings fit)

/** Meeting columns: one block per semester (USER, Dec 2026), each as wide as the girl with the most meetings in it. */
function trackerGrid(tracker) {
  const starts = tracker?.semesters || [];
  const split = list => {
    const parts = starts.map(() => []).concat([[]]);
    for (const m of list) { let b = 0; while (b < starts.length && m.date >= starts[b]) b++; parts[b].push(m); }
    return parts;
  };
  const blocks = starts.map(() => 0).concat([0]);
  for (const list of Object.values(tracker?.meetings || {})) split(list).forEach((p, b) => { blocks[b] = Math.max(blocks[b], p.length); });
  // an empty block before a line still gets one column, so the line shows where the new semester starts
  for (let b = 0; b < blocks.length - 1; b++) if (!blocks[b]) blocks[b] = 1;
  return { starts, blocks, cols: blocks.reduce((a, n) => a + n, 0), split };
}

/** The New semester form as a window (old) or as a card on its own page (Setup -> New semester). */
function Frame({ inline, onClose, footer, children }) {
  if (!inline) return <Modal wide="xl" title="New semester" onClose={onClose} footer={footer}>{children}</Modal>;
  return <div className="card"><h2>New semester</h2>{children}<div className="card-foot">{footer}</div></div>;
}

/** One date in the tracker row: green = happened, yellow = happened with another Mechaneches (her initials after the date),
 * red RS, grey ? = not marked, blue outline = booked (still to come). */
export function TrackerDate({ m, today }) {
  const d = m.other ? <>{shortDate(m.date)} <span className="td-who">{m.other}</span></> : shortDate(m.date);
  if (m.status === 'completed') return <span className={`td ${m.other ? 'td-other' : 'td-done'}`} title={m.other ? `With ${m.otherName}` : undefined}>{d}</span>;
  if (m.status === 'rs' || m.status === 'rsa') {
    const why = [RS_REASONS[m.rsReason], m.rsNote].filter(Boolean).join(': ');
    return <span className="td td-rs" title={why || 'Did not happen'}>{d}</span>; // USER: red only, no "RS" text
  }
  if (m.date >= today) return <span className="td td-booked" title="Booked">{d}</span>;
  return <span className="td td-q" title="Not marked yet">{d} ?</span>;
}

export function StudentForm({ student, mechanchos, classes, onClose, onSaved }) {
  const isNew = !student.id;
  const [form, set] = useForm({
    firstName: student.firstName || '', lastName: student.lastName || '', className: student.className || '',
    mechanechesId: student.mechanechesId ? String(student.mechanechesId) : '',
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
        {!isNew && <a className="btn" href={`#/print/girls?id=${student.id}`}><Icon name="print" size={18} /> Her page</a>}
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="student-top">
        <div className="student-fields">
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
        </div>
        {!isNew && <PhotoBox studentId={student.id} />}
        </div>
        <button type="submit" hidden />
      </form>
      {!isNew && <RemindersBox showEmpty title="Notes" defaults={{ studentId: student.id }} url={`/api/notes?status=open&studentId=${student.id}`} />}
      {!isNew && <RequestsBox studentId={student.id} />}
      {!isNew && <MeetingHistory studentId={student.id} assignedId={student.mechanechesId} />}
    </Modal>
  );
}

const fullDate = s => `${shortDate(s)}, ${s.slice(0, 4)}`;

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
          <thead><tr><th>Date</th><th>With</th><th>Status</th></tr></thead>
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
