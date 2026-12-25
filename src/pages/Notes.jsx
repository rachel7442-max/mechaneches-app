import React, { useEffect, useState } from 'react';
import { todayIso, matches, longDate } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { NoteForm, NoteRow } from '../components/Notes.jsx';
import { RequestForm, RequestRow } from '../components/Requests.jsx';

const FILTERS = [['open', 'Open'], ['done', 'Done'], ['all', 'All']];

// Print only one side: the other side is hidden while the print window is open.
const printSide = side => {
  document.body.dataset.printSide = side;
  const off = () => { delete document.body.dataset.printSide; window.removeEventListener('afterprint', off); };
  window.addEventListener('afterprint', off);
  window.print();
};

// USER (Dec 2026): the page is split down the middle - Notes on the left, Requests on the right.
export default function Notes() {
  return (
    <div className="notes-split">
      <NotesSide />
      <RequestsSide />
    </div>
  );
}

function Filters({ status, setStatus, search, setSearch, count, label }) {
  return (
    <div className="toolbar no-print">
      <div className="day-chips" style={{ margin: 0 }}>
        {FILTERS.map(([k, l]) => <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>{l}</button>)}
      </div>
      <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label={`Search ${label}`} />
      <span className="count">{count}</span>
    </div>
  );
}

function NotesSide() {
  const [status, setStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const { data, error, reload } = useLoad(`/api/notes?status=${status}`);
  const notes = (data?.notes || []).filter(n => matches(search, n.text, n.studentName, n.mechanechesName));
  return (
    <div className="notes-side side-notes">
      <div className="page-head">
        <div><h1>Notes</h1></div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="no-print" onClick={() => printSide('notes')}><Icon name="print" size={18} /> Print</button>
          <button className="primary no-print" onClick={() => setEditing({})}><Icon name="plus" size={18} /> Note</button>
        </div>
      </div>
      <Filters status={status} setStatus={setStatus} search={search} setSearch={setSearch} count={notes.length} label="notes" />
      <div className="print-only notes-print-title">Notes · {longDate(todayIso())}</div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="card notes-card">
          {notes.map(n => <NoteRow key={n.id} note={n} onEdit={setEditing} onChanged={reload} />)}
          {!notes.length && <div className="empty">No notes.</div>}
        </div>
      )}
      {editing && <NoteForm note={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function RequestsSide() {
  // #/notes?request=ID (the "Note" link on the Booking screen) opens that request
  const [linked] = useState(() => Number(new URLSearchParams(window.location.hash.split('?')[1] || '').get('request')) || null);
  const [status, setStatus] = useState(linked ? 'all' : 'open');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const { data, error, reload } = useLoad(`/api/requests?status=${status}`);
  const requests = (data?.requests || []).filter(q => matches(search, q.studentName, q.mechanechesName, q.className, q.comment));
  useEffect(() => {
    if (!linked || !data) return;
    const q = data.requests.find(x => x.id === linked);
    if (q) { setEditing(e => e || q); document.getElementById(`request-${linked}`)?.scrollIntoView({ block: 'center' }); }
  }, [linked, !!data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="notes-side side-requests">
      <div className="page-head">
        <div><h1>Requests</h1></div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="no-print" onClick={() => printSide('requests')}><Icon name="print" size={18} /> Print</button>
          <button className="primary no-print" onClick={() => setEditing({})}><Icon name="plus" size={18} /> Request</button>
        </div>
      </div>
      <Filters status={status} setStatus={setStatus} search={search} setSearch={setSearch} count={requests.length} label="requests" />
      <div className="print-only notes-print-title">Requests · {longDate(todayIso())}</div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="card notes-card">
          {requests.map(q => <RequestRow key={q.id} request={q} highlight={q.id === linked} onEdit={setEditing} onChanged={reload} />)}
          {!requests.length && <div className="empty">No requests.</div>}
        </div>
      )}
      {editing && <RequestForm request={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}
