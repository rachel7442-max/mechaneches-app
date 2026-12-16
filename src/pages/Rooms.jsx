import React, { useState } from 'react';
import { api } from '../api.js';
import { useLoad, Modal, ErrorBox, ActiveBadge, Loading, useForm, useSaver, toast, DeleteButton } from '../components/ui.jsx';

export default function Rooms() {
  const { data, error, reload } = useLoad('/api/rooms');
  const [editing, setEditing] = useState(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rooms</h1>
        </div>
        <button className="primary" onClick={() => setEditing({})}>+ Add room</button>
      </div>
      <div className="card tight">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Room</th><th>Scheduling restrictions</th><th>Weekly slots</th><th>Status</th></tr></thead>
            <tbody>
              {data.rooms.map(r => (
                <tr key={r.id} className={`clickable${r.active ? '' : ' inactive'}`} onClick={() => setEditing(r)}>
                  <td><strong>{r.name}</strong></td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{r.restrictions || <span className="muted">—</span>}</td>
                  <td>{r.slotCount}</td>
                  <td><ActiveBadge active={r.active} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rooms.length && <div className="empty">No rooms yet.</div>}
        </div>
      </div>
      {editing && <RoomForm room={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function RoomForm({ room, onClose, onSaved }) {
  const isNew = !room.id;
  const [form, set] = useForm({ name: room.name || '', restrictions: room.restrictions || '', active: isNew ? true : !!room.active });
  const { busy, error, save } = useSaver();
  const submit = async (e, overrides = {}) => {
    e?.preventDefault();
    const body = { ...form, ...overrides };
    const ok = await save(() => isNew ? api.post('/api/rooms', body) : api.put(`/api/rooms/${room.id}`, body));
    if (ok) { toast(isNew ? 'Room added' : 'Changes saved'); onSaved(); }
  };
  return (
    <Modal title={isNew ? 'Add a room' : room.name} onClose={onClose}
      footer={<>
        {!isNew && <DeleteButton url={`/api/rooms/${room.id}`} what={room.name}
          warning="Time slots in this room will have no room. Past meetings keep the room name." onDone={onSaved} />}
        {!isNew && (room.active
          ? <button type="button" className="danger-outline" disabled={busy} onClick={() => submit(null, { active: false })}>Deactivate</button>
          : <button type="button" disabled={busy} onClick={() => submit(null, { active: true })}>Reactivate</button>)}
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="field"><label>Room name or number<input value={form.name} onChange={set('name')} required /></label></div>
        <div className="field"><label>Scheduling restrictions
          <textarea value={form.restrictions} onChange={set('restrictions')} placeholder="e.g. Not available Tuesdays after 12:00" />
        </label></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Settings card: the rooms list (click to edit) and "+ Add room". */
export function RoomsCard() {
  const { data, error, reload } = useLoad('/api/rooms');
  const [editing, setEditing] = useState(null);
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <div><h2 style={{ margin: 0 }}>Rooms</h2></div>
        <button className="primary" onClick={() => setEditing({})}>+ Add room</button>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
          <table>
            <thead><tr><th>Room</th><th>Restrictions</th><th>Status</th></tr></thead>
            <tbody>
              {data.rooms.map(r => (
                <tr key={r.id} className={`clickable${r.active ? '' : ' inactive'}`} onClick={() => setEditing(r)}>
                  <td>{r.name}</td>
                  <td className="muted">{r.restrictions || '—'}</td>
                  <td><ActiveBadge active={r.active} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rooms.length && <div className="empty">No rooms yet.</div>}
        </div>
      )}
      {editing && <RoomForm room={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}
