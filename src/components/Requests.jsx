// Requests (USER, Dec 2026): "this girl should meet this Mechaneches". Notes page (right side) + Booking screen.
import React, { useEffect, useRef, useState } from 'react';
import { api, shortDate, matches } from '../api.js';
import { useLoad, Modal, ErrorBox, useForm, useSaver, toast } from './ui.jsx';
import Icon from './Icon.jsx';

/** "Requested by girl" / "Requested by Mechaneches" / "Requested by girl & Mechaneches" (+ " · Important" separately) */
export function requestLabel(q) {
  const who = [q.byGirl && 'girl', q.byMechaneches && 'Mechaneches'].filter(Boolean).join(' & ');
  return who ? `Requested by ${who}` : 'Requested';
}

/** Type to find, then pick from the list under the box. items: [{ value, label, sub }] */
function TypePick({ items, value, onChange, placeholder, autoFocus }) {
  const chosen = items.find(i => String(i.value) === String(value));
  const [q, setQ] = useState(null); // null = not typing (show the chosen one)
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    const off = e => { if (box.current && !box.current.contains(e.target)) { setOpen(false); setQ(null); } };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  const list = items.filter(i => matches(q || '', i.label, i.sub)).slice(0, 40);
  const pick = i => { onChange(String(i.value)); setQ(null); setOpen(false); };
  return (
    <div className="typepick" ref={box}>
      <input value={q ?? (chosen?.label || '')} placeholder={placeholder} autoFocus={autoFocus}
        onFocus={e => { setOpen(true); e.target.select(); }}
        onBlur={() => { setOpen(false); setQ(null); }} // leaving the box (Tab) shows the chosen one again
        onChange={e => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={e => { if (e.key === 'Enter' && open && list[0]) { e.preventDefault(); pick(list[0]); } if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }} />
      {open && (
        <div className="typepick-list">
          {list.map(i => (
            <div key={i.value} className={`typepick-item${String(i.value) === String(value) ? ' on' : ''}`} onMouseDown={e => { e.preventDefault(); pick(i); }}>
              {i.label}{i.sub && <span className="muted"> {i.sub}</span>}
            </div>
          ))}
          {!list.length && <div className="typepick-item muted">No match</div>}
        </div>
      )}
    </div>
  );
}

/** Add / edit a request. defaults: { studentId, mechanechesId } for a new one (from her record / the Mechaneches window). */
export function RequestForm({ request = {}, defaults = {}, onClose, onSaved }) {
  const isNew = !request.id;
  const { data: st } = useLoad('/api/students');
  const { data: me } = useLoad('/api/mechanchos');
  const [form, set, setForm] = useForm({
    studentId: String(request.studentId ?? defaults.studentId ?? ''),
    mechanechesId: String(request.mechanechesId ?? defaults.mechanechesId ?? ''),
    byGirl: isNew ? true : !!request.byGirl,
    byMechaneches: !!request.byMechaneches,
    important: !!request.important,
    comment: request.comment || '',
  });
  const { busy, error, save } = useSaver();
  const submit = async () => {
    if (await save(() => isNew ? api.post('/api/requests', form) : api.put(`/api/requests/${request.id}`, form))) { toast('Request saved'); onSaved(); }
  };
  const remove = async () => {
    if (!window.confirm('Delete this request?')) return;
    if (await save(() => api.del(`/api/requests/${request.id}`))) { toast('Request deleted'); onSaved(); }
  };
  const girls = (st?.students || []).map(s => ({ value: s.id, label: `${s.firstName} ${s.lastName}`, sub: s.className }));
  const mechs = (me?.mechanchos || []).filter(m => m.active || String(m.id) === form.mechanechesId).map(m => ({ value: m.id, label: m.displayName }));
  return (
    <Modal title={isNew ? 'New request' : 'Request'} onClose={onClose}
      footer={<>
        {!isNew && <button className="danger-outline" disabled={busy} onClick={remove}>Delete</button>}
        <div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save</button></div>
      </>}>
      <ErrorBox error={error} />
      <div className="row">
        <div className="field"><label>Girl</label>
          <TypePick items={girls} value={form.studentId} onChange={v => setForm(f => ({ ...f, studentId: v }))} placeholder="Type a name…" autoFocus={isNew && !defaults.studentId} /></div>
        <div className="field"><label>Mechaneches</label>
          <TypePick items={mechs} value={form.mechanechesId} onChange={v => setForm(f => ({ ...f, mechanechesId: v }))} placeholder="Type a name…" /></div>
      </div>
      <label className="check"><input type="checkbox" checked={form.byGirl} onChange={set('byGirl')} /> Requested by girl</label>
      <label className="check"><input type="checkbox" checked={form.byMechaneches} onChange={set('byMechaneches')} /> Requested by Mechaneches</label>
      <label className="check"><input type="checkbox" checked={form.important} onChange={set('important')} /> Important</label>
      <div className="field" style={{ marginTop: 12 }}><label>Comments<textarea value={form.comment} onChange={set('comment')} /></label></div>
      {!isNew && <div className="muted small-text">Made {shortDate(request.date)}{request.createdBy ? ` by ${request.createdBy}` : ''}</div>}
    </Modal>
  );
}

/** One request as a row (like a note row). */
export function RequestRow({ request: q, onEdit, onChanged, highlight = false }) {
  const setDone = async (e, done) => {
    e.stopPropagation();
    try { await api.put(`/api/requests/${q.id}`, { done }); toast(done ? 'Done' : 'Open again'); onChanged(); } catch (err) { alert(err.message); }
  };
  const remove = async e => {
    e.stopPropagation();
    if (!window.confirm('Delete this request permanently?')) return;
    try { await api.del(`/api/requests/${q.id}`); toast('Request deleted'); onChanged(); } catch (err) { alert(err.message); }
  };
  return (
    <div id={`request-${q.id}`} className={`note-row${q.done ? ' done' : ''}${highlight ? ' highlight' : ''}`} onClick={() => onEdit(q)} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onEdit(q); }}>
      {q.done
        ? <button className="note-check is-done" title="Open again" aria-label="Open again" onClick={e => setDone(e, false)}><Icon name="check" size={14} /></button>
        : <button className="note-check" title="Mark done" aria-label="Mark done" onClick={e => setDone(e, true)}><Icon name="check" size={14} /></button>}
      <div className="note-main">
        <div className="note-text">{q.studentName} <span className="muted">{q.className}</span> → {q.mechanechesName}
          {q.important ? <> <span className="badge red">Important</span></> : null}</div>
        <div className="note-meta">{requestLabel(q)} · {shortDate(q.date)}</div>
        {q.comment && <div className="note-comment">{q.comment}</div>}
      </div>
      <button className="note-delete no-print" title="Delete request" aria-label="Delete request" onClick={remove}><Icon name="trash" size={15} /></button>
    </div>
  );
}

/**
 * Open requests of one girl (her record) or one Mechaneches (her window), with "+ Request".
 * USER (Jan 2027): "when I click a girl I see her notes - also her requests; a teacher: requests for her".
 */
export function RequestsBox({ studentId = null, mechanechesId = null }) {
  const q = studentId ? `studentId=${studentId}` : `mechanechesId=${mechanechesId}`;
  const { data, reload } = useLoad(`/api/requests?status=open&${q}`);
  const [editing, setEditing] = useState(null);
  const list = data?.requests || [];
  return (
    <div className="reminders no-print">
      <div className="reminders-head">
        <span><Icon name="students" size={16} /> Requests</span>
        <button className="small" onClick={() => setEditing({})}><Icon name="plus" size={14} /> Request</button>
      </div>
      {list.map(r => <RequestRow key={r.id} request={r} onEdit={setEditing} onChanged={reload} />)}
      {data && !list.length && <div className="muted small-text" style={{ padding: '4px 2px' }}>No open requests.</div>}
      {editing && <RequestForm request={editing} defaults={{ studentId, mechanechesId }} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}
