import React, { useState } from 'react';
import { matches, longDate } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { NoteForm, NoteRow } from '../components/Notes.jsx';

const FILTERS = [['open', 'Open'], ['done', 'Done'], ['all', 'All']];

export default function Notes() {
  const [status, setStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const { data, error, reload } = useLoad(`/api/notes?status=${status}`);
  if (error) return <ErrorBox error={error} />;
  const notes = (data?.notes || []).filter(n => matches(search, n.text, n.studentName, n.mechanechesName));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <div className="page-head">
        <div><h1>Notes</h1></div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="no-print" onClick={() => window.print()}><Icon name="print" size={18} /> Print</button>
          <button className="primary no-print" onClick={() => setEditing({})}><Icon name="plus" size={18} /> Note</button>
        </div>
      </div>
      <div className="toolbar">
        <div className="day-chips" style={{ margin: 0 }}>
          {FILTERS.map(([k, l]) => <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>{l}</button>)}
        </div>
        <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search notes" />
        <span className="count">{notes.length}</span>
      </div>
      <div className="print-only notes-print-title">Notes · {longDate(today)}</div>
      {!data ? <Loading /> : (
        <div className="card notes-card">
          {notes.map(n => <NoteRow key={n.id} note={n} onEdit={setEditing} onChanged={reload} />)}
          {!notes.length && <div className="empty">No notes.</div>}
        </div>
      )}
      {editing && <NoteForm note={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}
