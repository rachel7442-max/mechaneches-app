// Week step 1 - Availability: the week's own copy of the template (add / change / remove slots, load a day).
import React, { useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { api, withConfirm, nextSlotFor, DAYS, SCHOOL_DAYS, formatTime, shortTime, addDays, shortDate, weekRange, shortRoom, sheetDayShort } from '../../api.js';
import { Modal, ErrorBox, useForm, usePeriodTime, useSaver, toast } from '../../components/ui.jsx';
import SheetGrid, { groupRows } from '../../components/SheetGrid.jsx';
import { ScheduleTab } from './Schedule.jsx';

export function NotLoaded({ data, templates, defaultId, onLoaded, onMeeting }) {
  const { week } = data;
  const [picked, setTemplateId] = useState('');
  const templateId = picked || String(defaultId || templates[0]?.id || '');
  const { busy, error, save } = useSaver();
  const load = async () => {
    const t = templateId;
    if (await save(() => api.post('/api/weeks', { weekStart: week.weekStart, templateId: Number(t) }))) { toast('Template loaded'); onLoaded(); }
  };
  return (
    <div className="card">
      <h2>This week's time slots are not loaded yet</h2>
      {week.meetings > 0 && <p>It has {week.meetings} meetings from the Excel history. Load the template to see them in the time slots and to book more girls.</p>}
      <ErrorBox error={error} />
      <div className="row">
        <div className="field"><label>Template
          <select value={templateId} onChange={e => setTemplateId(e.target.value)}>
            {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label></div>
        <div className="field" style={{ flex: 0 }}><button className="primary" disabled={busy || !templates.length} onClick={load}>Load template</button></div>
      </div>
      {week.meetings > 0 && <ScheduleTab data={data} onMeeting={onMeeting} onChanged={onLoaded} />}
    </div>
  );
}

// ---------- 1. Availability (sections 7B / 7C) ----------

export function AvailabilityTab({ data, locked, onEdit, onAdd, onLoadDay, onDone, onChanged }) {
  const { week, slots, meetings } = data;
  const bySlot = new Map(meetings.filter(m => m.slotId).map(m => [m.slotId, m]));
  const days = SCHOOL_DAYS.map((name, d) => ({ d, slots: slots.filter(s => s.day === d) })).filter(x => x.slots.length);
  const changes = slots.filter(s => s.isAdded || s.isChanged || s.isRemoved).length;
  // USER (Dec 2026): a trash button on each slot = not available this week (crossed out, click it to restore).
  // A slot that was ADDED this week is deleted for good, so that asks first.
  const removeSlot = async (e, s) => {
    e.stopPropagation();
    if (s.isAdded && !window.confirm(`Delete the ${formatTime(s.time)} slot${s.mechanechesName ? ` of ${s.mechanechesName}` : ''}? It was added this week only.`)) return;
    try { onChanged(await api.del(`/api/week-slots/${s.id}`)); toast(s.isAdded ? 'Slot deleted' : 'Slot removed for this week'); }
    catch (err) { toast(err.message); }
  };

  return (
    <>
      <div className="toolbar no-print">
        {!locked && <button className="primary" onClick={() => onAdd(Math.min(days.length ? days[days.length - 1].d : 0, 4))}>+ Add a slot for this week</button>}
        {!locked && <button onClick={onLoadDay}>Use another template for a day…</button>}
        <span className="count">{changes ? `${changes} change(s) for this week` : 'Same as the template'}</span>
      </div>
      <SheetGrid title="Mechaneches Availability" subtitle={`Week of ${weekRange(week.weekStart)}`}
        columns={locked ? ['Time', 'Mechaneches', 'Room'] : ['Time', 'Mechaneches', 'Room', '']}
        colClasses={['sched-time', '', 'sched-room', 'sched-del']}
        note={<span className="legend-inline"><span className="lg lg-added" /> Added This Week <span className="lg lg-changed" /> Changed This Week <span className="lg lg-removed" /> Not Available This Week (Click To Restore) <span className="booked-dot" /> Booked</span>}
        days={days.map(day => ({
          key: day.d, label: sheetDayShort(addDays(week.weekStart, day.d)),
          actions: !locked && <button className="small icon-only" title="Add a slot on this day" aria-label="Add a slot on this day" onClick={() => onAdd(day.d)}><Icon name="plus" size={14} /></button>,
          footer: `${day.slots.filter(s => !s.isRemoved).length} slots`,
          rows: groupRows(day.slots, s => s.mechanechesId ?? 'none', s => s.time, s => s.mechanechesName || '').flatMap(({ item: s, groupStart }, i, all) => {
            const b = bySlot.get(s.id);
            const groupEnd = !all[i + 1] || all[i + 1].groupStart;
            // USER (Dec 2026): the line under each Mechaneches's slots has a "+": one more slot for her that day, same room,
            // at the next time of the usual pattern.
            const sep = !locked && groupEnd && s.mechanechesId ? [{
              key: `sep${s.id}`, separator: true,
              content: <button className="sep-add" title={`Add a slot for ${s.mechanechesName} on this day`} aria-label={`Add a slot for ${s.mechanechesName} on this day`}
                onClick={() => onAdd(nextSlotFor(slots, s))}><Icon name="plus" size={12} /></button>,
            }] : [];
            return [{
              key: s.id, groupStart, onClick: locked ? undefined : () => onEdit(s),
              className: s.isRemoved ? 'removed' : s.isAdded ? 'added' : s.isChanged ? 'changed' : '',
              title: s.isRemoved ? 'Not available this week - click to restore' : b ? `Booked: ${b.studentName} - click to change this slot` : 'Click to change this slot for this week',
              cells: [
                shortTime(s.time),
                <span title={s.mechanechesDisplayName || ''}>{s.mechanechesName || <span className="badge amber">Not set</span>}{b && <span className="booked-dot" title={`Booked: ${b.studentName}`} />}</span>,
                <span title={s.roomName || ''}>{shortRoom(s.roomName) || '—'}</span>,
                ...(locked ? [] : [s.isRemoved || b ? '' : ( // booked: move or remove her booking first (click the slot)
                  <button className="slot-del" title={s.isAdded ? 'Delete this slot' : 'Not available this week'} aria-label={s.isAdded ? 'Delete this slot' : 'Not available this week'}
                    onClick={e => removeSlot(e, s)}><Icon name="trash" size={14} /></button>)]),
              ],
            }, ...sep];
          }),
        }))}
      />
      {!locked && (
        <div className="actions no-print" style={{ marginTop: 16 }}>
          <button className="primary big" onClick={onDone}>Availability is ready → Book the girls</button>
        </div>
      )}
    </>
  );
}

export function WeekSlotForm({ week, slot, slots = [], booked, mechanchos, rooms, onClose, onSaved, lastMinute = false }) {
  const isNew = !slot.id;
  const [form, set] = useForm({
    day: String(slot.day ?? 0), period: slot.period || '', time: shortTime(slot.time),
    mechanechesId: slot.mechanechesId ? String(slot.mechanechesId) : '', roomId: slot.roomId ? String(slot.roomId) : '',
    applyToTemplate: false,
  });
  const pt = usePeriodTime(form, set, slots, { exceptId: slot.id });
  const { busy, error, save } = useSaver();
  const body = () => ({ ...form, day: Number(form.day), mechanechesId: form.mechanechesId || null, roomId: form.roomId || null, lastMinute, applyToTemplate: lastMinute ? false : form.applyToTemplate });

  const submit = async e => {
    e?.preventDefault();
    const res = await save(() => withConfirm(force => isNew ? api.post(`/api/weeks/${week.id}/slots`, { ...body(), force })
      : api.put(`/api/week-slots/${slot.id}`, { ...body(), force }), 'Save anyway?'));
    if (res) { toast(form.applyToTemplate ? 'Saved for this week and in the template' : 'Saved for this week'); onSaved(res); }
  };
  const remove = async () => {
    const res = await save(() => api.del(`/api/week-slots/${slot.id}${form.applyToTemplate ? '?template=1' : ''}`));
    if (res) { toast(form.applyToTemplate ? 'Removed from this week and from the template' : 'Marked as not available this week'); onSaved(res); }
  };
  const restore = async () => {
    const res = await save(() => withConfirm(force => api.post(`/api/week-slots/${slot.id}/restore`, { force }), 'Make it available anyway?'));
    if (res) { toast('Slot is available again'); onSaved(res); }
  };

  if (slot.isRemoved) {
    return (
      <Modal title="Not available this week" onClose={onClose}
        footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={restore}>Make it available again</button></div>}>
        <ErrorBox error={error} />
        <p><strong>{DAYS[slot.day]} {formatTime(slot.time)}</strong> with <strong>{slot.mechanechesDisplayName}</strong> ({slot.roomName}) is marked as not available this week.</p>
      </Modal>
    );
  }

  return (
    <Modal title={isNew ? 'Add a slot for this week' : `${DAYS[slot.day]} ${formatTime(slot.time)} – change for this week`} onClose={onClose}
      footer={<>
        {!isNew && <button type="button" className="danger-outline" disabled={busy || !!booked} onClick={remove}
          title={booked ? 'Move or remove the booking first' : ''}>{slot.isAdded ? 'Delete this slot' : 'Not available this week'}</button>}
        <div className="right">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={submit}>Save</button>
        </div>
      </>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        {booked && <div className="ok-box">Booked: <strong>{booked.studentName}</strong>. If you change the time or Mechaneches, her booking moves with it.</div>}
        <div className="row">
          <div className="field"><label>Day
            <select value={form.day} onChange={pt.day}>{SCHOOL_DAYS.map((d, i) => <option key={d} value={i}>{d} {shortDate(addDays(week.weekStart, i))}</option>)}</select>
          </label></div>
          <div className="field"><label>Period<input value={form.period} onChange={pt.period} placeholder="e.g. 2" /></label></div>
          <div className="field"><label>Time<input value={form.time} onChange={pt.time} placeholder="e.g. 10:05" required /></label>
            <div className="hint">{pt.auto ? `Usual time for period ${form.period}` : '1:10 means 1:10 PM'}</div></div>
        </div>
        <div className="field"><label>Mechaneches
          <select value={form.mechanechesId} onChange={pt.mech}>
            <option value="">— Choose —</option>
            {mechanchos.filter(m => m.active || String(m.id) === form.mechanechesId).map(m => <option key={m.id} value={String(m.id)}>{m.displayName} ({m.shortName})</option>)}
          </select></label></div>
        <div className="field"><label>Room
          <select value={form.roomId} onChange={set('roomId')}>
            <option value="">— Choose —</option>
            {rooms.filter(r => r.active || String(r.id) === form.roomId).map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
          </select></label></div>
        {week.templateId && !lastMinute && (
          <label className="check sensitive">
            <input type="checkbox" checked={form.applyToTemplate} onChange={set('applyToTemplate')} />
            <span>Also change the regular template "{week.templateName}" from now on<br />
              <span className="muted small-text">Weeks already prepared (including earlier weeks) are not changed.</span></span>
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function LoadDayForm({ week, templates, onClose, onSaved }) {
  const [day, setDay] = useState('0');
  const [templateId, setTemplateId] = useState(String((templates.find(t => t.id !== week.templateId) || templates[0])?.id || ''));
  const [fromDay, setFromDay] = useState('same');
  const { busy, error, save } = useSaver();
  const submit = async () => {
    const res = await save(() => api.post(`/api/weeks/${week.id}/load-day`, {
      day: Number(day), templateId: Number(templateId), fromDay: fromDay === 'same' ? Number(day) : Number(fromDay),
    }));
    if (res) { toast(`${DAYS[Number(day)]} now has ${res.loaded} slot(s)`); onSaved(res); }
  };
  return (
    <Modal title="Use another template for one day" onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Replace the day</button></div>}>
      <ErrorBox error={error} />
      <p className="muted">For example: Tuesday is Rosh Chodesh, so Tuesday should use the "Rosh Chodesh" template. This replaces that day's slots for this week only.</p>
      <div className="row">
        <div className="field"><label>Day of this week
          <select value={day} onChange={e => setDay(e.target.value)}>{SCHOOL_DAYS.map((d, i) => <option key={d} value={i}>{d} {shortDate(addDays(week.weekStart, i))}</option>)}</select></label></div>
        <div className="field"><label>Use template
          <select value={templateId} onChange={e => setTemplateId(e.target.value)}>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>
        <div className="field"><label>Copy that template's
          <select value={fromDay} onChange={e => setFromDay(e.target.value)}>
            <option value="same">same day</option>
            {SCHOOL_DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select></label></div>
      </div>
    </Modal>
  );
}

// ---------- 2. Booking: the two-sided screen (section 5C) ----------
