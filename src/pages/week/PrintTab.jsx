// Week step 4 - Print: notice board, student passes, Mechaneches pages; "Changed since the last print".
import React, { useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { api, DAYS, formatTime, dayOf } from '../../api.js';
import { useLoad, Loading } from '../../components/ui.jsx';

export function PublishTab({ week }) {
  const { data } = useLoad(`/api/weeks/${week.id}/print-data`);
  const [board, setBoard] = useState({ changes: true, status: false });
  const [passes, setPasses] = useState({ days: null, only: 'all', sort: 'class' });
  const [mech, setMech] = useState({ who: '', days: null });
  if (!data) return <Loading />;

  const { changes, meetings } = data;
  const hasChanges = changes?.count > 0;
  const active = meetings.filter(m => m.status !== 'rs' && m.status !== 'rsa');
  const meetingDays = [...new Set(active.map(m => dayOf(m.date)))].sort();
  const passDays = passes.days ?? meetingDays;
  const mechDays = mech.days ?? meetingDays;
  const mechList = [...new Map(active.map(m => [m.mechanechesId, m.mechanechesName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const changedIds = changes ? new Set([...changes.added, ...Object.keys(changes.changed).map(Number)]) : new Set();
  const onlyChanged = passes.only === 'changed' && hasChanges;
  const passCount = active.filter(m => passDays.includes(dayOf(m.date)) && (!onlyChanged || changedIds.has(m.id))).length;
  const link = (doc, params) => `#/print/${week.id}/${doc}?${new URLSearchParams(params)}`;
  const byId = new Map(meetings.map(m => [m.id, m]));

  return (
    <>
      {hasChanges && (
        <div className="warn-box">
          <strong>Changed since the last print ({formatDateTimeLocal(changes.publishedAt)}):</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
            {changes.added.map(id => byId.get(id)).filter(Boolean).map(m => <li key={`a${m.id}`}>New: {m.studentName}, {DAYS[dayOf(m.date)]} {formatTime(m.time)}</li>)}
            {Object.entries(changes.changed).map(([id, old]) => { const m = byId.get(Number(id)); return m && <li key={`c${id}`}>Moved: {m.studentName}, {DAYS[dayOf(old.date)]} {formatTime(old.time)} → {DAYS[dayOf(m.date)]} {formatTime(m.time)}</li>; })}
            {changes.cancelled.map(c => <li key={`x${c.id}`}>Cancelled: {c.studentName}, {DAYS[dayOf(c.date)]} {formatTime(c.time)}</li>)}
          </ul>
        </div>
      )}

      <div className="doc-grid">
        <div className="card doc-card">
          <h3>Notice board</h3>
          {hasChanges && <label className="check"><input type="checkbox" checked={board.changes} onChange={e => setBoard(b => ({ ...b, changes: e.target.checked }))} /> Highlight changes</label>}
          <label className="check"><input type="checkbox" checked={board.status} onChange={e => setBoard(b => ({ ...b, status: e.target.checked }))} /> Show Completed / RS</label>
          <a className="btn primary" href={link('board', { changes: board.changes && hasChanges ? 1 : 0, status: board.status ? 1 : 0 })}><Icon name="print" size={18} /> Print</a>
        </div>

        <div className="card doc-card">
          <h3>Student passes</h3>
          <div className="day-checks">
            {meetingDays.map(d => (
              <label key={d} className="check small-text"><input type="checkbox" checked={passDays.includes(d)}
                onChange={e => setPasses(p => ({ ...p, days: e.target.checked ? [...passDays, d].sort() : passDays.filter(x => x !== d) }))} /> {DAYS[d].slice(0, 3)}</label>
            ))}
          </div>
          {hasChanges && <label className="check"><input type="checkbox" checked={passes.only === 'changed'} onChange={e => setPasses(p => ({ ...p, only: e.target.checked ? 'changed' : 'all' }))} /> Only changed</label>}
          <div className="row" style={{ gap: 10 }}>
            <select value={passes.sort} onChange={e => setPasses(p => ({ ...p, sort: e.target.value }))} aria-label="Order" style={{ flex: 1 }}>
              <option value="class">By class</option><option value="time">By time</option></select>
          </div>
          <a className={`btn primary${passCount ? '' : ' disabled'}`} href={passCount ? link('passes', { days: passDays.join(','), only: onlyChanged ? 'changed' : 'all', sort: passes.sort }) : undefined}>
            <Icon name="print" size={18} /> Print {passCount}</a>
        </div>

        <div className="card doc-card">
          <h3>Mechaneches pages</h3>
          <select value={mech.who} onChange={e => setMech(m => ({ ...m, who: e.target.value }))} aria-label="Which Mechaneches">
            <option value="">All ({mechList.length})</option>
            {mechList.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <div className="day-checks">
            {meetingDays.map(d => (
              <label key={d} className="check small-text"><input type="checkbox" checked={mechDays.includes(d)}
                onChange={e => setMech(m => ({ ...m, days: e.target.checked ? [...mechDays, d].sort() : mechDays.filter(x => x !== d) }))} /> {DAYS[d].slice(0, 3)}</label>
            ))}
          </div>
          <a className={`btn primary${mechDays.length ? '' : ' disabled'}`} href={mechDays.length ? link('mechanchos', { mech: mech.who, days: mechDays.join(',') }) : undefined}><Icon name="print" size={18} /> Print</a>
        </div>
      </div>
    </>
  );
}

/** '2026-11-24 15:52:46' (UTC from SQLite) -> local "Nov 24, 2026, 5:52 PM" */
function formatDateTimeLocal(s) {
  return new Date(s.replace(' ', 'T') + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
