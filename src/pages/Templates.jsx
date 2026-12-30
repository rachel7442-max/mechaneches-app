import React, { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api, withConfirm, DAYS, SCHOOL_DAYS, formatTime, shortTime, shortRoom, roomClashes } from '../api.js';
import { useLoad, Modal, ErrorBox, Loading, useForm, usePeriodTime, useSaver, toast } from '../components/ui.jsx';

/** Same rule as the server: "1:10" without AM/PM means 1:10 PM (hours 1-6 are afternoon). */
function previewTime(s) {
  const m = String(s).trim().toLowerCase().replace(/\./g, '').match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m || (!m[2] && !m[3])) return null;
  let h = +m[1]; const min = m[2] ? +m[2] : 0; const ap = m[3]?.[0];
  if (ap === 'p' && h < 12) h += 12; else if (ap === 'a' && h === 12) h = 0; else if (!ap && h >= 1 && h <= 6) h += 12;
  if (h > 23 || min > 59) return null;
  return formatTime(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
}

export default function Templates() {
  const { data: list, error, reload: reloadList } = useLoad('/api/templates');
  const [currentId, setCurrentId] = useState(null);
  const [modal, setModal] = useState(null); // {type: 'slot'|'newTemplate'|'rename'|'copyDay'|'delete', ...}

  const templates = list?.templates || [];
  const justMade = useRef(null); // a new / duplicated template: stay on it while the list reloads (not back to the first one)
  useEffect(() => {
    if (justMade.current && templates.some(t => t.id === justMade.current)) justMade.current = null;
    if (templates.length && !templates.some(t => t.id === currentId) && (justMade.current === null || currentId !== justMade.current)) setCurrentId(templates[0].id);
  }, [templates, currentId]);

  const { data: detail, reload: reloadDetail } = useLoad(currentId ? `/api/templates/${currentId}` : null);
  const { data: mechData } = useLoad('/api/mechanchos');
  const { data: roomData } = useLoad('/api/rooms');
  const refresh = () => { reloadList(); reloadDetail(); };

  if (error) return <ErrorBox error={error} />;
  if (!list) return <Loading />;

  const slots = detail?.template.id === currentId ? detail.slots : [];
  const current = templates.find(t => t.id === currentId);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Weekly availability template</h1>
        </div>
        <button className="primary" onClick={() => setModal({ type: 'newTemplate' })}>+ New template</button>
      </div>

      {!templates.length ? (
        <div className="card empty">
          <p>There are no templates yet.</p>
          <p>Import your Excel workbook (the TEMPLATE sheet becomes the "Regular" template), or create one.</p>
          <button className="primary" onClick={() => setModal({ type: 'newTemplate' })}>Create a template</button>
        </div>
      ) : (
        <>
          <div className="tabs" role="tablist">
            {templates.map(t => (
              <button key={t.id} role="tab" aria-selected={t.id === currentId} className={t.id === currentId ? 'active' : ''} onClick={() => setCurrentId(t.id)}>
                {t.name} <span className="small-text" style={{ opacity: .75 }}>({t.slotCount})</span>
              </button>
            ))}
          </div>

          {current && (
            <div className="toolbar">
              {current.description && <span className="muted">{current.description}</span>}
              <button className="primary" onClick={() => setModal({ type: 'slot', slot: { day: firstEmptyOrSunday(slots) } })}>+ Add slot</button>
              <button onClick={() => window.print()}><Icon name="print" size={18} /> Print</button>
              <button onClick={() => setModal({ type: 'rename', template: current })}>Rename</button>
              <button onClick={() => setModal({ type: 'newTemplate', copyFrom: current })}>Duplicate Template</button>
              <button className="danger-outline" onClick={() => setModal({ type: 'delete', template: current })}>Delete template</button>
            </div>
          )}

          {current && <RoomClashes slots={slots} />}
          {current && <WeekGrid template={current} slots={slots}
            onEdit={s => setModal({ type: 'slot', slot: s })}
            onAdd={d => setModal({ type: 'slot', slot: { day: d } })}
            onCopyDay={d => setModal({ type: 'copyDay', fromDay: d })} />}
        </>
      )}

      {modal?.type === 'slot' && (
        <SlotForm slot={modal.slot} slots={slots} templateId={currentId} mechanchos={mechData?.mechanchos || []} rooms={roomData?.rooms || []}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />
      )}
      {modal?.type === 'newTemplate' && (
        <TemplateForm copyFrom={modal.copyFrom} onClose={() => setModal(null)}
          onSaved={t => { setModal(null); justMade.current = t.id; setCurrentId(t.id); reloadList(); }} />
      )}
      {modal?.type === 'rename' && (
        <TemplateForm template={modal.template} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />
      )}
      {modal?.type === 'copyDay' && (
        <CopyDayForm templateId={currentId} fromDay={modal.fromDay} slots={slots}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />
      )}
      {modal?.type === 'delete' && (
        <DeleteTemplate template={modal.template} onClose={() => setModal(null)} onSaved={() => { setModal(null); setCurrentId(null); refresh(); }} />
      )}
    </>
  );
}

/** Yellow line when two slots use the same room at the same day + time (also shown on the week page). */
export function RoomClashes({ slots }) {
  const list = roomClashes(slots);
  if (!list.length) return null;
  return (
    <div className="warn-box no-print room-clashes">
      Same room at the same time:{' '}
      {list.map((c, i) => <span key={i}>{i > 0 && ' · '}{DAYS[c.day].slice(0, 3)} {shortRoom(c.room)} ({c.names.join(', ')}) {c.times.map(formatTime).join(', ')}</span>)}
    </div>
  );
}

/** Day to suggest for "+ Add slot": Sunday, or the first day after the last day that has slots. */
function firstEmptyOrSunday(slots) {
  if (!slots.length) return 0;
  const last = Math.max(...slots.map(s => s.day));
  return last < 4 ? last + 1 : 0; // never suggests Friday (rare: chosen by hand)
}

/** Slots of one day grouped by Mechaneches (like the hang-up sheet): groups ordered by their first time. */
function groupDay(daySlots) {
  const groups = new Map();
  for (const s of daySlots) {
    const k = s.mechanechesId ?? 'none';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  return [...groups.values()]
    .map(g => g.sort((a, b) => a.time.localeCompare(b.time)))
    .sort((a, b) => a[0].time.localeCompare(b[0].time) || (a[0].mechanechesName || '').localeCompare(b[0].mechanechesName || ''));
}

/** The week laid out like the "Student Schedule - Hang up" sheet: days side by side, Time | Mechaneches | Room. */
function WeekGrid({ template, slots, onEdit, onAdd, onCopyDay }) {
  const days = SCHOOL_DAYS.map((name, d) => ({ name, d, slots: slots.filter(s => s.day === d) })).filter(x => x.slots.length);
  if (!days.length) {
    return (
      <div className="card empty">
        <p>This template has no slots yet.</p>
        <button className="primary" onClick={() => onAdd(0)}>+ Add the first slot</button>
      </div>
    );
  }
  return (
    <div className="sched-sheet">
      <div className="sched-title">Mechaneches Meetings Schedule</div>
      <div className="sched-subtitle">Weekly template: {template.name}</div>
      <div className="sched-scroll">
        <div className="sched-grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, minWidth: days.length * 190 }}>
          {days.map(day => (
            <div key={day.d} className="sched-day">
              <div className="sched-dayname">
                {day.name}
                <span className="sched-day-actions">
                  <button className="small icon-only" title={`Add a slot on ${day.name}`} aria-label={`Add a slot on ${day.name}`} onClick={() => onAdd(day.d)}><Icon name="plus" size={14} /></button>
                  <button className="small" title={`Copy ${day.name}'s slots to another day`} onClick={() => onCopyDay(day.d)}>Copy</button>
                </span>
              </div>
              <table className="sched-table">
                <thead><tr><th>Time</th><th>Mechaneches</th><th>Room</th></tr></thead>
                <tbody>
                  {groupDay(day.slots).map(group => group.map((s, i) => (
                    <tr key={s.id} className={`clickable${i === 0 ? ' group-start' : ''}`} onClick={() => onEdit(s)}
                      title="Click to edit or delete this slot">
                      <td className="sched-time">{shortTime(s.time)}</td>
                      <td title={s.mechanechesDisplayName || ''}>{s.mechanechesName || <span className="badge amber">Not set</span>}
                        {s.mechanechesName && s.mechanechesActive === 0 && <> <span className="badge red">inactive</span></>}</td>
                      <td className="sched-room" title={s.roomName || ''}>{shortRoom(s.roomName) || '—'}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
              <div className="sched-count">{day.slots.length} slot{day.slots.length === 1 ? '' : 's'}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SlotForm({ slot, slots = [], templateId, mechanchos, rooms, onClose, onSaved }) {
  const isNew = !slot.id;
  const [form, set] = useForm({
    day: String(slot.day ?? 0), period: slot.period || '', time: shortTime(slot.time),
    mechanechesId: slot.mechanechesId ? String(slot.mechanechesId) : '', roomId: slot.roomId ? String(slot.roomId) : '',
  });
  const pt = usePeriodTime(form, set, slots, { exceptId: slot.id });
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    const body = { ...form, day: Number(form.day), mechanechesId: form.mechanechesId || null, roomId: form.roomId || null };
    const ok = await save(() => withConfirm(force => isNew ? api.post(`/api/templates/${templateId}/slots`, { ...body, force }) : api.put(`/api/slots/${slot.id}`, { ...body, force }), 'Save anyway?'));
    if (ok) { toast(isNew ? 'Slot added' : 'Slot saved'); onSaved(); }
  };
  const preview = form.time ? previewTime(form.time) : null;
  const remove = async () => {
    if (!window.confirm(`Delete this ${DAYS[slot.day]} ${formatTime(slot.time)} slot (${slot.mechanechesDisplayName || 'no Mechaneches'})?`)) return;
    if (await save(() => api.del(`/api/slots/${slot.id}`))) { toast('Slot deleted'); onSaved(); }
  };
  return (
    <Modal title={isNew ? 'Add a slot' : 'Edit slot'} onClose={onClose}
      footer={<>
        {!isNew && <button type="button" className="danger-outline" disabled={busy} onClick={remove}>Delete slot</button>}
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="row">
          <div className="field"><label>Day
            <select value={form.day} onChange={pt.day}>{SCHOOL_DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
          </label></div>
          <div className="field"><label>Period<input value={form.period} onChange={pt.period} placeholder="e.g. 2" /></label></div>
          <div className="field"><label>Time<input value={form.time} onChange={pt.time} placeholder="e.g. 10:05" required /></label>
            <div className="hint">{pt.auto ? `Usual time for period ${form.period}` : form.time ? (preview ? `= ${preview}` : 'Not a valid time yet') : '1:10 means 1:10 PM'}</div></div>
        </div>
        <div className="field"><label>Mechaneches
          <select value={form.mechanechesId} onChange={pt.mech}>
            <option value="">— Choose —</option>
            {mechanchos.filter(m => m.active || String(m.id) === form.mechanechesId).map(m => <option key={m.id} value={String(m.id)}>{m.displayName} ({m.shortName})</option>)}
          </select>
        </label></div>
        <div className="field"><label>Room
          <select value={form.roomId} onChange={set('roomId')}>
            <option value="">— Choose —</option>
            {rooms.filter(r => r.active || String(r.id) === form.roomId).map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
          </select>
        </label></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function TemplateForm({ template, copyFrom, onClose, onSaved }) {
  const isRename = !!template;
  const [form, set] = useForm({
    name: template?.name || (copyFrom ? `${copyFrom.name} (copy)` : ''),
    description: template?.description || '',
    start: copyFrom ? 'copy' : 'empty',
  });
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    const res = await save(() => isRename
      ? api.put(`/api/templates/${template.id}`, form)
      : api.post('/api/templates', { ...form, copyFromId: form.start === 'copy' && copyFrom ? copyFrom.id : null }));
    if (res) { toast(isRename ? 'Template saved' : 'Template created'); onSaved(res.template); }
  };
  return (
    <Modal title={isRename ? 'Rename template' : copyFrom ? `Duplicate "${copyFrom.name}"` : 'New template'} onClose={onClose}
      footer={<div className="right">
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : isRename ? 'Save' : 'Create'}</button>
      </div>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="field"><label>Template name<input value={form.name} onChange={set('name')} placeholder='e.g. "Rosh Chodesh"' required /></label></div>
        <div className="field"><label>Description (optional)<input value={form.description} onChange={set('description')} /></label></div>
        {copyFrom && !isRename && <p className="muted">All {copyFrom.slotCount} slots of "{copyFrom.name}" will be copied. You can then change the copy without affecting the original.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function CopyDayForm({ templateId, fromDay, slots, onClose, onSaved }) {
  const [toDay, setToDay] = useState(String(fromDay === 0 ? 1 : 0));
  const [replace, setReplace] = useState(false);
  const { busy, error, save } = useSaver();
  const count = slots.filter(s => s.day === fromDay).length;
  const existing = slots.filter(s => s.day === Number(toDay)).length;
  const submit = async () => {
    const res = await save(() => api.post(`/api/templates/${templateId}/copy-day`, { fromDay, toDay: Number(toDay), replace }));
    if (res) { toast(`${res.copied} slot(s) copied to ${DAYS[Number(toDay)]}`); onSaved(); }
  };
  return (
    <Modal title={`Copy ${DAYS[fromDay]}'s slots`} onClose={onClose}
      footer={<div className="right">
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy} onClick={submit}>Copy {count} slot{count === 1 ? '' : 's'}</button>
      </div>}>
      <ErrorBox error={error} />
      <div className="field"><label>Copy to
        <select value={toDay} onChange={e => setToDay(e.target.value)}>
          {SCHOOL_DAYS.map((d, i) => i !== fromDay && <option key={d} value={i}>{d}</option>)}
        </select>
      </label></div>
      {existing > 0 && (
        <div className="field">
          <p>{DAYS[Number(toDay)]} already has {existing} slot{existing === 1 ? '' : 's'}.</p>
          <label className="check"><input type="radio" checked={!replace} onChange={() => setReplace(false)} /> Keep them and add the copied slots</label>
          <label className="check" style={{ marginTop: 8 }}><input type="radio" checked={replace} onChange={() => setReplace(true)} /> Replace them with the copied slots</label>
        </div>
      )}
    </Modal>
  );
}

function DeleteTemplate({ template, onClose, onSaved }) {
  const { busy, error, save } = useSaver();
  const submit = async () => {
    const res = await save(() => api.del(`/api/templates/${template.id}`));
    if (res) { toast('Template deleted'); onSaved(); }
  };
  return (
    <Modal title="Delete template?" onClose={onClose}
      footer={<div className="right">
        <button onClick={onClose}>Cancel</button>
        <button className="danger" disabled={busy} onClick={submit}>Yes, delete "{template.name}"</button>
      </div>}>
      <ErrorBox error={error} />
      <p>This deletes the template <strong>{template.name}</strong> and its {template.slotCount} slots.</p>
    </Modal>
  );
}
