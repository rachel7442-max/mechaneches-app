import React, { useState } from 'react';
import { api, matches, DAYS, formatTime, shortDate } from '../api.js';
import { useLoad, Modal, ErrorBox, ActiveBadge, Loading, useForm, useSaver, toast, DeleteButton } from '../components/ui.jsx';
import { RequestsBox } from '../components/Requests.jsx';

export default function Mechanchos() {
  const { data, error, reload } = useLoad('/api/mechanchos');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [editing, setEditing] = useState(null);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const list = data.mechanchos.filter(m =>
    (status === 'all' || (status === 'active' ? m.active : !m.active)) &&
    matches(search, m.shortName, m.displayName, m.firstInitial, m.phone, m.email));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mechanchos</h1>
        </div>
        <button className="primary" onClick={() => setEditing({})}>+ Add Mechaneches</button>
      </div>

      <div className="toolbar">
        <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search Mechanchos" />
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
          <option value="all">Active and inactive</option>
        </select>
        <span className="count">{list.length} shown</span>
      </div>

      <div className="card tight">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Title</th><th>First initial</th><th>Last name</th><th>Phone</th><th>Email</th><th>Students</th><th>Weekly slots</th><th>Status</th></tr></thead>
            <tbody>
              {list.map(m => (
                <tr key={m.id} className={`clickable${m.active ? '' : ' inactive'}`} onClick={() => setEditing(m)}>
                  <td>{m.title}</td>
                  <td>{m.firstInitial ? `${m.firstInitial}.` : ''}</td>
                  <td><strong>{m.shortName}</strong></td>
                  <td>{m.phone}</td>
                  <td>{m.email}</td>
                  <td>{m.studentCount}</td>
                  <td>{m.slotCount}</td>
                  <td><ActiveBadge active={m.active} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <div className="empty">{data.mechanchos.length ? 'Nothing matches your search.' : 'No Mechanchos yet.'}</div>}
        </div>
      </div>

      {editing && <MechForm mech={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function MechForm({ mech, onClose, onSaved }) {
  const isNew = !mech.id;
  const [form, set] = useForm({
    title: isNew ? 'Mrs.' : mech.title || '', firstInitial: mech.firstInitial || '', shortName: mech.shortName || '', phone: mech.phone || '',
    email: mech.email || '', notes: mech.notes || '', active: isNew ? true : !!mech.active,
  });
  const { busy, error, save } = useSaver();
  const { data: detail } = useLoad(isNew ? null : `/api/mechanchos/${mech.id}`);

  const submit = async (e, overrides = {}) => {
    e?.preventDefault();
    const body = { ...form, ...overrides };
    const ok = await save(() => isNew ? api.post('/api/mechanchos', body) : api.put(`/api/mechanchos/${mech.id}`, body));
    if (ok) { toast(isNew ? 'Mechaneches added' : 'Changes saved'); onSaved(); }
  };

  const activeStudents = detail?.students.filter(s => s.active) || [];

  return (
    <Modal wide title={isNew ? 'Add a Mechaneches' : mech.displayName} onClose={onClose}
      footer={<>
        {!isNew && <DeleteButton url={`/api/mechanchos/${mech.id}`} what={mech.displayName}
          warning="Her girls will have no Mechaneches until you choose a new one. Past meetings keep her name." onDone={onSaved} />}
        {!isNew && (mech.active
          ? <button type="button" className="danger-outline" disabled={busy} onClick={() => submit(null, { active: false })}>Deactivate</button>
          : <button type="button" disabled={busy} onClick={() => submit(null, { active: true })}>Reactivate</button>)}
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        {!isNew && !mech.active && <div className="warn-box">This Mechaneches is inactive.</div>}
        <div className="row mech-name-row">
          <div className="field"><label>Title<input value={form.title} onChange={set('title')} list="mech-titles" placeholder="Mrs." /></label></div>
          <div className="field"><label>First initial<input value={form.firstInitial} onChange={set('firstInitial')} maxLength={3} placeholder="R" /></label></div>
          <div className="field"><label>Last name<input value={form.shortName} onChange={set('shortName')} placeholder="Levy" required /></label></div>
          <datalist id="mech-titles">{['Mrs.', 'Rebbetzin', 'Morah', 'Ms.', 'Miss', 'Mr.', 'Rabbi', 'Dr.'].map(t => <option key={t} value={t} />)}</datalist>
        </div>
        <div className="row">
          <div className="field"><label>Phone<input value={form.phone} onChange={set('phone')} /></label></div>
          <div className="field"><label>Email<input type="email" value={form.email} onChange={set('email')} /></label></div>
        </div>
        <div className="field"><label>Notes<textarea value={form.notes} onChange={set('notes')} /></label></div>
        <button type="submit" hidden />
      </form>

      {!isNew && detail && (
        <>
          <h3 style={{ marginTop: 10 }}>Assigned students ({activeStudents.length})</h3>
          {activeStudents.length ? (
            <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
              <table>
                <thead><tr><th>Name</th><th>Class</th></tr></thead>
                <tbody>{activeStudents.map(s => <tr key={s.id}><td>{s.firstName} {s.lastName}</td><td>{s.className}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p className="muted">No active students are assigned.</p>}
          <p style={{ marginTop: 8 }}><a href={`#/students?mech=${mech.id}`} onClick={onClose}>Open these girls in the Meeting Tracker →</a></p>

          {detail.others?.length > 0 && (<>
            <h3 style={{ marginTop: 18 }}>Other girls ({detail.others.length})</h3>
            <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
              <table>
                <thead><tr><th>Name</th><th>Class</th><th>Meetings</th></tr></thead>
                <tbody>{detail.others.map(o => <tr key={o.id}><td>{o.name}</td><td>{o.className}</td><td>{o.dates.map(shortDate).join(', ')}</td></tr>)}</tbody>
              </table>
            </div>
          </>)}

          <div style={{ marginTop: 18 }}><RequestsBox mechanechesId={mech.id} /></div>

          <h3 style={{ marginTop: 18 }}>Weekly template slots ({detail.slots.length})</h3>
          {detail.slots.length ? (
            <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 8 }}>
              <table>
                <thead><tr><th>Template</th><th>Day</th><th>Period</th><th>Time</th><th>Room</th></tr></thead>
                <tbody>{detail.slots.map(s => (
                  <tr key={s.id}><td>{s.template}</td><td>{DAYS[s.day]}</td><td>{s.period}</td><td>{formatTime(s.time)}</td><td>{s.room}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="muted">No slots in any weekly template.</p>}
        </>
      )}
    </Modal>
  );
}
