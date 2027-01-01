// Notes & reminders: the note window, one note row, and a small reminders box used on the Dashboard / week / booking.
import React, { useState } from 'react';
import { api, shortDate } from '../api.js';
import { useLoad, Modal, ErrorBox, useForm, useSaver, toast } from './ui.jsx';
import Icon from './Icon.jsx';
import { RequestForm } from './Requests.jsx';

export const NOTE_STATUS = {
  pending: 'Pending', ongoing: 'Ongoing', postponed: 'Postponed', completed: 'Completed', irrelevant: 'No longer relevant',
};
const STATUS_CLS = { pending: 'amber', ongoing: 'blue', postponed: '', completed: 'green', irrelevant: '' };

/** Add / edit a note. defaults: { studentId, mechanechesId, date } */
export function NoteForm({ note = {}, defaults = {}, onClose, onSaved }) {
  const isNew = !note.id;
  const { data: st } = useLoad('/api/students');
  const { data: me } = useLoad('/api/mechanchos');
  const [form, set] = useForm({
    text: note.text || '',
    studentId: String(note.studentId ?? defaults.studentId ?? ''),
    mechanechesId: String(note.mechanechesId ?? defaults.mechanechesId ?? ''),
    date: note.date || defaults.date || '',
    ongoing: note.kind === 'ongoing',
    status: note.status || 'pending',
  });
  const { busy, error, save } = useSaver();
  const submit = async () => {
    const body = { text: form.text, studentId: form.studentId || null, mechanechesId: form.mechanechesId || null,
      date: form.date || null, kind: form.ongoing ? 'ongoing' : 'temporary', status: form.status };
    if (await save(() => isNew ? api.post('/api/notes', body) : api.put(`/api/notes/${note.id}`, body))) { toast('Note saved'); onSaved(); }
  };
  const remove = async () => {
    if (!window.confirm('Delete this note?')) return;
    if (await save(() => api.del(`/api/notes/${note.id}`))) { toast('Note deleted'); onSaved(); }
  };
  const students = (st?.students || []).filter(s => s.active || String(s.id) === form.studentId);
  return (
    <Modal title={isNew ? 'New note' : 'Note'} onClose={onClose}
      footer={<>
        {!isNew && <button className="danger-outline" disabled={busy} onClick={remove}>Delete</button>}
        <div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save</button></div>
      </>}>
      <ErrorBox error={error} />
      <div className="field"><label>Note (optional)<textarea value={form.text} onChange={set('text')} placeholder="e.g. Mrs. Levy is away next Tuesday" autoFocus /></label></div>
      <div className="row">
        <div className="field"><label>Girl (optional)
          <select value={form.studentId} onChange={set('studentId')}>
            <option value="">—</option>
            {students.map(s => <option key={s.id} value={String(s.id)}>{s.lastName}, {s.firstName} ({s.className})</option>)}
          </select></label></div>
        <div className="field"><label>Mechaneches (optional)
          <select value={form.mechanechesId} onChange={set('mechanechesId')}>
            <option value="">—</option>
            {(me?.mechanchos || []).filter(m => m.active || String(m.id) === form.mechanechesId).map(m => <option key={m.id} value={String(m.id)}>{m.displayName}</option>)}
          </select></label></div>
      </div>
      <div className="row">
        <div className="field"><label>Date (optional)<input type="date" value={form.date} onChange={set('date')} /></label></div>
        <div className="field"><label>Status
          <select value={form.status} onChange={set('status')}>{Object.entries(NOTE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
      </div>
      <label className="check"><input type="checkbox" checked={form.ongoing} onChange={set('ongoing')} /> Ongoing (keeps showing every week)</label>
    </Modal>
  );
}

/** One note as a row: text, who / when, status. */
export function NoteRow({ note, onEdit, onChanged, compact = false }) {
  const done = async e => {
    e.stopPropagation();
    try { await api.put(`/api/notes/${note.id}`, { status: 'completed' }); toast('Done'); onChanged(); } catch (err) { alert(err.message); }
  };
  const tags = [note.studentName, note.mechanechesName, note.date && shortDate(note.date)].filter(Boolean);
  const remove = async e => {
    e.stopPropagation();
    if (!window.confirm('Delete this note permanently?')) return;
    try { await api.del(`/api/notes/${note.id}`); toast('Note deleted'); onChanged(); } catch (err) { alert(err.message); }
  };
  const open = !['completed', 'irrelevant'].includes(note.status);
  return (
    <div className={`note-row${open ? '' : ' done'}`} onClick={() => onEdit(note)} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onEdit(note); }}>
      {open
        ? <button className="note-check" title="Mark done" aria-label="Mark done" onClick={done}><Icon name="check" size={14} /></button>
        : <span className="note-check is-done"><Icon name="check" size={14} /></span>}
      <div className="note-main">
        <div className="note-text">{note.text || tags.join(' · ')}</div>
        {(tags.length > 0 || !compact) && (
          <div className="note-meta">
            {tags.join(' · ')}
            {!compact && <>{tags.length ? ' · ' : ''}<span className={`badge ${STATUS_CLS[note.status]}`}>{NOTE_STATUS[note.status]}</span>{note.kind === 'ongoing' && note.status !== 'ongoing' ? ' · ongoing' : ''}</>}
          </div>
        )}
      </div>
      <button className="note-delete no-print" title="Delete note" aria-label="Delete note" onClick={remove}><Icon name="trash" size={15} /></button>
    </div>
  );
}

/**
 * Small "Notes" box: open notes matching `filter` (a function on a note), with ✓ to mark done and "+ Note".
 * `url` defaults to all open notes. Shows nothing when empty unless `showEmpty`.
 * `withRequest` (Dashboard, USER Jan 2027): also a "+ Request" button.
 */
export function RemindersBox({ title = 'Notes', filter = () => true, defaults = {}, url = '/api/notes?status=open', showEmpty = false, withRequest = false }) {
  const { data, reload } = useLoad(url);
  const [editing, setEditing] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const notes = (data?.notes || []).filter(filter);
  if (!data || (!notes.length && !showEmpty)) {
    return editing ? <NoteForm note={editing} defaults={defaults} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} /> : null;
  }
  return (
    <div className="reminders no-print">
      <div className="reminders-head">
        <span><Icon name="file" size={16} /> {title}</span>
        <span className="reminders-btns">
          {withRequest && <button className="small" onClick={() => setRequesting(true)}><Icon name="plus" size={14} /> Request</button>}
          <button className="small" onClick={() => setEditing({})}><Icon name="plus" size={14} /> Note</button>
        </span>
      </div>
      {notes.map(n => <NoteRow key={n.id} note={n} compact onEdit={setEditing} onChanged={reload} />)}
      {!notes.length && <div className="muted small-text" style={{ padding: '4px 2px' }}>No notes.</div>}
      {editing && <NoteForm note={editing} defaults={defaults} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {requesting && <RequestForm onClose={() => setRequesting(false)} onSaved={() => setRequesting(false)} />}
    </div>
  );
}
