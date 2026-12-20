import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import {
  api, withConfirm, matches, DAYS, SCHOOL_DAYS, formatTime, shortTime, addDays, dayOf, longDate, shortDate, sheetDayLabel, weekRange,
  PRIORITY, STATUS, RS_REASONS, WEEK_STATUS, shortRoom, sheetDayShort,
} from '../api.js';
import { useLoad, Modal, ErrorBox, Loading, useForm, usePeriodTime, useSaver, toast } from '../components/ui.jsx';
import SheetGrid, { groupRows } from '../components/SheetGrid.jsx';
import { PastMeetings } from './Students.jsx';
import { RemindersBox } from '../components/Notes.jsx';

const TABS = [
  { key: 'availability', label: 'Availability', hint: '' },
  { key: 'booking', label: 'Booking', hint: '' },
  { key: 'schedule', label: 'Schedule & status', hint: '' },
  { key: 'publish', label: 'Print', hint: '' },
];

export default function Week({ id }) {
  const { data, error, reload, setData } = useLoad(`/api/weeks/${id}`);
  const { data: stData, reload: reloadStudents } = useLoad(`/api/weeks/${id}/students`);
  const { data: mechData } = useLoad('/api/mechanchos');
  const { data: roomData } = useLoad('/api/rooms');
  const { data: tplData } = useLoad('/api/templates');
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('tab'));
  useEffect(() => { // links like #/weeks/5?tab=publish switch the step even when this week is already open
    const on = () => { const t = new URLSearchParams(window.location.hash.split('?')[1] || '').get('tab'); if (t) setTab(t); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState('');

  if (error) return <><a href="#/weeks">← All weeks</a><ErrorBox error={error} /></>;
  if (!data) return <Loading />;

  const { week } = data;
  const locked = week.status !== 'draft';
  const currentTab = tab || (week.meetings === 0 && !locked ? 'availability' : week.status === 'draft' ? 'booking' : 'schedule');
  const refresh = () => { reload(); reloadStudents(); };
  const students = stData?.students || [];

  const setStatus = async status => {
    setErr('');
    try { setData(await api.put(`/api/weeks/${week.id}`, { status })); reloadStudents(); toast(`Week is now: ${WEEK_STATUS[status].label}`); }
    catch (e) { setErr(e.message); }
  };
  const deleteWeek = async () => {
    if (!window.confirm(`Delete the week of ${weekRange(week.weekStart)} and all its slots and bookings?`)) return;
    try { await api.del(`/api/weeks/${week.id}`); toast('Week deleted'); window.location.hash = '#/weeks'; }
    catch (e) { setErr(e.message); }
  };

  return (
    <>
      <div className="no-print" style={{ marginBottom: 8, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <a href="#/weeks">← All weeks</a>
        {data.nextWeekId && <a href={`#/weeks/${data.nextWeekId}`}>Next week ›</a>}
      </div>
      <div className="page-head">
        <div>
          <h1>Week of {weekRange(week.weekStart)}</h1>
          <p>{longDate(week.weekStart)} – {longDate(addDays(week.weekStart, 4))}{week.templateName && <> · from template <strong>{week.templateName}</strong></>}</p>
        </div>
        <div className="week-status">
          <span className={`badge big ${WEEK_STATUS[week.status].cls}`}>{WEEK_STATUS[week.status].label}</span>
          {week.status === 'draft' && <button className="primary" onClick={() => setStatus('finalized')}>Finalize week</button>}
          {week.status === 'finalized' && <>
            <button onClick={() => setStatus('draft')}>Back to draft</button>
            <button className="primary" onClick={() => setTab('publish')}><Icon name="print" size={18} /> Print</button>
          </>}
          {week.status === 'published' && <button onClick={() => setStatus('draft')}>Back to draft</button>}
        </div>
      </div>
      <ErrorBox error={err} />

      <Glance data={data} students={students} onTab={setTab} />
      <RemindersBox title="Notes" defaults={{ date: week.weekStart }}
        filter={n => !n.date || (n.date >= week.weekStart && n.date <= addDays(week.weekStart, 6))} />

      {week.slots === 0 && !data.slots.length ? (
        <NotLoaded data={data} templates={tplData?.templates || []} onLoaded={refresh}
          onMeeting={m => setModal({ type: 'status', meeting: m })} />
      ) : (
        <>
          <div className="step-tabs no-print" role="tablist">
            {TABS.map(t => (
              <button key={t.key} role="tab" aria-selected={currentTab === t.key} className={currentTab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
                <span className="step-label">{t.label}</span>
              </button>
            ))}
          </div>
          {locked && currentTab !== 'schedule' && currentTab !== 'publish' && (
            <div className="warn-box no-print">This week is <strong>{WEEK_STATUS[week.status].label.toLowerCase()}</strong>, so its slots and bookings are locked.
              To change them, click <strong>Back to draft</strong> at the top. (Marking meetings Completed / RS is always possible.)</div>
          )}

          {currentTab === 'availability' && (
            <AvailabilityTab data={data} locked={locked}
              onEdit={s => setModal({ type: 'slot', slot: s })}
              onAdd={d => setModal({ type: 'slot', slot: { day: d } })}
              onLoadDay={() => setModal({ type: 'loadDay' })}
              onDone={() => setTab('booking')} />
          )}
          {currentTab === 'booking' && (
            <BookingTab data={data} students={students} locked={locked} onChanged={refresh} />
          )}
          {currentTab === 'schedule' && (
            <ScheduleTab data={data} onMeeting={m => setModal({ type: 'status', meeting: m })} onChanged={refresh} />
          )}
          {currentTab === 'publish' && <PublishTab week={week} />}
        </>
      )}

      {week.status === 'draft' && (
        <p className="no-print" style={{ marginTop: 30 }}><button className="link" style={{ color: 'var(--danger)' }} onClick={deleteWeek}>Delete this week</button></p>
      )}

      {modal?.type === 'slot' && (
        <WeekSlotForm week={week} slot={modal.slot} slots={data.slots} booked={data.meetings.find(m => m.slotId === modal.slot.id)}
          mechanchos={mechData?.mechanchos || []} rooms={roomData?.rooms || []}
          onClose={() => setModal(null)} onSaved={res => { setModal(null); if (res) setData(res); reloadStudents(); }} />
      )}
      {modal?.type === 'loadDay' && (
        <LoadDayForm week={week} templates={tplData?.templates || []} onClose={() => setModal(null)}
          onSaved={res => { setModal(null); setData(res); reloadStudents(); }} />
      )}
      {modal?.type === 'status' && (
        <StatusForm meeting={modal.meeting} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />
      )}
    </>
  );
}

// ---------- "at a glance" (section 5A) ----------

function Glance({ data, students, onTab }) {
  // Only reminders that need action (the office did not want the number boxes here).
  const { prevWeek } = data;
  const carry = students.filter(s => s.needsReschedule && !s.thisWeek.length);
  if (!carry.length && !(prevWeek?.unmarked > 0)) return null;
  return (
    <div className="glance no-print">
      {carry.length > 0 && (
        <div className="warn-box glance-box">
          <strong>Reschedule:</strong>{' '}
          {carry.map((s, i) => <span key={s.id}>{i > 0 && ', '}{s.firstName} {s.lastName}</span>)}
        </div>
      )}
      {prevWeek?.unmarked > 0 && (
        <div className="warn-box glance-box">
          Last week: {prevWeek.unmarked} meeting{prevWeek.unmarked === 1 ? '' : 's'} not marked. <a href={`#/weeks/${prevWeek.id}?tab=schedule`}>Mark them</a>
        </div>
      )}
    </div>
  );
}

function NotLoaded({ data, templates, onLoaded, onMeeting }) {
  const { week } = data;
  const [templateId, setTemplateId] = useState('');
  const { busy, error, save } = useSaver();
  const load = async () => {
    const t = templateId || templates[0]?.id;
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

function AvailabilityTab({ data, locked, onEdit, onAdd, onLoadDay, onDone }) {
  const { week, slots, meetings } = data;
  const bySlot = new Map(meetings.filter(m => m.slotId).map(m => [m.slotId, m]));
  const days = SCHOOL_DAYS.map((name, d) => ({ d, slots: slots.filter(s => s.day === d) })).filter(x => x.slots.length);
  const changes = slots.filter(s => s.isAdded || s.isChanged || s.isRemoved).length;

  return (
    <>
      <div className="toolbar no-print">
        {!locked && <button className="primary" onClick={() => onAdd(days.length ? days[days.length - 1].d : 0)}>+ Add a slot for this week</button>}
        {!locked && <button onClick={onLoadDay}>Use another template for a day…</button>}
        <button onClick={() => window.print()}><Icon name="print" size={18} /> Print</button>
        <span className="count">{changes ? `${changes} change(s) for this week` : 'Same as the template'}</span>
      </div>
      <SheetGrid title="Mechaneches Availability" subtitle={`Week of ${weekRange(week.weekStart)}`}
        columns={['Time', 'Mechaneches', 'Room']} colClasses={['sched-time', '', 'sched-room']}
        note={<span className="legend-inline"><span className="lg lg-added" /> added this week <span className="lg lg-changed" /> changed this week <span className="lg lg-removed" /> not available this week (click to restore) <span className="booked-dot" /> booked</span>}
        days={days.map(day => ({
          key: day.d, label: sheetDayShort(addDays(week.weekStart, day.d)),
          actions: !locked && <button className="small icon-only" title="Add a slot on this day" aria-label="Add a slot on this day" onClick={() => onAdd(day.d)}><Icon name="plus" size={14} /></button>,
          footer: `${day.slots.filter(s => !s.isRemoved).length} slots`,
          rows: groupRows(day.slots, s => s.mechanechesId ?? 'none', s => s.time, s => s.mechanechesName || '').map(({ item: s, groupStart }) => {
            const b = bySlot.get(s.id);
            return {
              key: s.id, groupStart, onClick: locked ? undefined : () => onEdit(s),
              className: s.isRemoved ? 'removed' : s.isAdded ? 'added' : s.isChanged ? 'changed' : '',
              title: s.isRemoved ? 'Not available this week - click to restore' : b ? `Booked: ${b.studentName} - click to change this slot` : 'Click to change this slot for this week',
              cells: [
                shortTime(s.time),
                <span title={s.mechanechesDisplayName || ''}>{s.mechanechesName || <span className="badge amber">Not set</span>}{b && <span className="booked-dot" title={`Booked: ${b.studentName}`} />}</span>,
                <span title={s.roomName || ''}>{shortRoom(s.roomName) || '—'}</span>,
              ],
            };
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

function WeekSlotForm({ week, slot, slots = [], booked, mechanchos, rooms, onClose, onSaved, lastMinute = false }) {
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
    const res = await save(() => isNew ? api.post(`/api/weeks/${week.id}/slots`, body()) : api.put(`/api/week-slots/${slot.id}`, body()));
    if (res) { toast(form.applyToTemplate ? 'Saved for this week and in the template' : 'Saved for this week'); onSaved(res); }
  };
  const remove = async () => {
    const res = await save(() => api.del(`/api/week-slots/${slot.id}${form.applyToTemplate ? '?template=1' : ''}`));
    if (res) { toast(form.applyToTemplate ? 'Removed from this week and from the template' : 'Marked as not available this week'); onSaved(res); }
  };
  const restore = async () => {
    const res = await save(() => api.post(`/api/week-slots/${slot.id}/restore`));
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

function LoadDayForm({ week, templates, onClose, onSaved }) {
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

const PRIORITY_ORDER = { high: 0, approaching: 1, low: 2 };
function sortByPriority(a, b) {
  return (b.needsReschedule - a.needsReschedule)
    || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    || (a.weeksSince === null ? -1 : 0) - (b.weeksSince === null ? -1 : 0)
    || (b.weeksSince ?? 999) - (a.weeksSince ?? 999)
    || a.lastName.localeCompare(b.lastName);
}

function BookingTab({ data, students, locked, onChanged }) {
  const { week, slots, meetings } = data;
  const mechs = useMemo(() => {
    const m = new Map();
    for (const s of slots) {
      if (s.isRemoved || !s.mechanechesId) continue;
      if (!m.has(s.mechanechesId)) m.set(s.mechanechesId, { id: s.mechanechesId, name: s.mechanechesName, display: s.mechanechesDisplayName, total: 0, booked: 0 });
      const x = m.get(s.mechanechesId);
      x.total++;
      if (meetings.some(mt => mt.slotId === s.id)) x.booked++;
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [slots, meetings]);

  const [mechId, setMechId] = useState(() => mechs[0]?.id || null);
  const [dayFilter, setDayFilter] = useState('all');
  const [mode, setMode] = useState(null); // {type: 'book'|'move'|'change', studentId?, studentName?, slotId?, slotLabel?, meeting?}
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: noteData } = useLoad('/api/notes?status=open');
  const notesBy = new Map();
  for (const n of noteData?.notes || []) if (n.studentId) notesBy.set(n.studentId, [...(notesBy.get(n.studentId) || []), n]);

  const mech = mechs.find(m => m.id === mechId) || mechs[0];
  const bySlot = new Map(meetings.filter(m => m.slotId).map(m => [m.slotId, m]));
  const herSlots = slots.filter(s => !s.isRemoved && s.mechanechesId === mech?.id);
  const herDays = [...new Set(herSlots.map(s => s.day))].sort();
  const shownSlots = herSlots.filter(s => dayFilter === 'all' || s.day === Number(dayFilter)).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  const herStudents = students.filter(s => s.mechanechesId === mech?.id && matches(search, s.firstName, s.lastName, s.className)).sort(sortByPriority);
  const requestedHere = meetings.filter(m => m.mechanechesId === mech?.id && m.isRequest);

  const slotLabel = s => `${DAYS[s.day]} ${formatTime(s.time)} with ${s.mechanechesDisplayName}`;

  const act = async (fn, msg) => {
    setErr(''); setBusy(true);
    try {
      const res = await fn();
      if (res !== undefined) { toast(msg); setMode(null); onChanged(); }
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const book = (slotId, studentId) => act(() => withConfirm(force => api.post('/api/meetings', { slotId, studentId, force }), 'Book anyway?'), 'Booked');
  const move = (meeting, slotId) => act(() => withConfirm(force => api.put(`/api/meetings/${meeting.id}`, { slotId, force }), 'Move anyway?'), 'Moved');
  const change = (meeting, studentId) => act(() => withConfirm(force => api.put(`/api/meetings/${meeting.id}`, { studentId, force }), 'Change anyway?'), 'Student changed');
  const remove = meeting => {
    if (!window.confirm(`Delete ${meeting.studentName}'s booking (${DAYS[dayOf(meeting.date)]} ${formatTime(meeting.time)})?`)) return;
    act(() => api.del(`/api/meetings/${meeting.id}`), 'Booking deleted');
  };

  const clickStudent = s => {
    if (locked || busy) return;
    if (mode?.type === 'book' && mode.slotId) book(mode.slotId, s.id);
    else if (mode?.type === 'change') change(mode.meeting, s.id);
    else setMode({ type: 'book', studentId: s.id, studentName: `${s.firstName} ${s.lastName}` });
  };
  const clickOpenSlot = s => {
    if (locked || busy) return;
    if (mode?.type === 'book' && mode.studentId) book(s.id, mode.studentId);
    else if (mode?.type === 'move') move(mode.meeting, s.id);
    else setMode({ type: 'book', slotId: s.id, slotLabel: slotLabel(s) });
  };

  if (!mechs.length) return <div className="card empty">There are no available time slots this week. Add some on the Availability step.</div>;

  const modeText = !mode ? null
    : mode.type === 'book' && mode.studentId ? <>Booking <strong>{mode.studentName}</strong> — click an open slot on the left (you can switch Mechaneches first).</>
      : mode.type === 'book' ? <>Booking <strong>{mode.slotLabel}</strong> — click a girl on the right, or "All students…".</>
        : mode.type === 'move' ? <>Moving <strong>{mode.meeting.studentName}</strong> — click an open slot (you can switch Mechaneches first).</>
          : <>Choose the girl who should have <strong>{DAYS[dayOf(mode.meeting.date)]} {formatTime(mode.meeting.time)}</strong> instead of {mode.meeting.studentName}.</>;

  return (
    <>
      <div className="mech-chips no-print">
        {mechs.map(m => (
          <button key={m.id} className={m.id === mech.id ? 'active' : ''} onClick={() => { setMechId(m.id); setDayFilter('all'); setSearch(''); }}>
            {m.name} <span className={`chip-count${m.booked === m.total ? ' full' : ''}`}>{m.booked}/{m.total}</span>
          </button>
        ))}
      </div>
      {modeText && <div className="mode-bar">{modeText} <button className="small" onClick={() => setMode(null)}>Cancel</button></div>}
      <ErrorBox error={err} />

      <div className="two-sides">
        {/* ---- Left: her time slots ---- */}
        <div className="card side">
          <h2>{mech.display}'s time slots</h2>
          <RemindersBox key={mech.id} title="Notes" defaults={{ mechanechesId: mech.id, date: week.weekStart }}
            filter={n => n.mechanechesId === mech.id && (!n.date || (n.date >= week.weekStart && n.date <= addDays(week.weekStart, 6)) || n.kind === 'ongoing')} />
          <div className="day-chips">
            <button className={dayFilter === 'all' ? 'active' : ''} onClick={() => setDayFilter('all')}>All days</button>
            {herDays.map(d => <button key={d} className={dayFilter === String(d) ? 'active' : ''} onClick={() => setDayFilter(String(d))}>{DAYS[d]}</button>)}
          </div>
          {shownSlots.map((s, i) => {
            const m = bySlot.get(s.id);
            const newDay = i === 0 || shownSlots[i - 1].day !== s.day;
            const isTarget = !m && mode && (mode.studentId || mode.type === 'move');
            return (
              <React.Fragment key={s.id}>
                {newDay && <div className="slot-day">{DAYS[s.day]} <span className="muted">{shortDate(addDays(week.weekStart, s.day))}</span></div>}
                <div className={`slot-row${m ? ' booked' : ' open'}${isTarget ? ' target' : ''}${mode?.slotId === s.id ? ' selected' : ''}`}
                  onClick={!m && !locked ? () => clickOpenSlot(s) : undefined}>
                  <div className="slot-time">{shortTime(s.time)}</div>
                  <div className="slot-main">
                    {m ? <>
                      <strong>{m.studentName}</strong> <span className="muted">{m.className}</span>
                      {m.isRequest ? <> <span className="badge blue" title={`Mechaneches: ${m.assignedMechanechesDisplayName || 'not set'}`}>Requested</span></> : null}
                      {m.status !== 'scheduled' && <> <span className={`badge ${STATUS[m.status].cls}`}>{STATUS[m.status].label}</span></>}
                    </> : <span className="open-label">Open</span>}
                    <div className="muted small-text">{shortRoom(s.roomName)}</div>
                  </div>
                  <div className="slot-actions" onClick={e => e.stopPropagation()}>
                    {m && !locked && <button className="small danger-outline" onClick={() => remove(m)}>Delete</button>}
                    {!m && !locked && (isTarget
                      ? <button className="small primary" onClick={() => clickOpenSlot(s)}>{mode.type === 'move' ? 'Move here' : 'Book here'}</button>
                      : <button className="small" onClick={() => clickOpenSlot(s)}>Choose girl</button>)}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* ---- Right: her students ---- */}
        <div className="card side">
          <h2>{mech.display}'s students <span className="muted small-text">({students.filter(s => s.mechanechesId === mech.id).length})</span></h2>
          <div className="toolbar" style={{ marginBottom: 8 }}>
            <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search her students" />
            {!locked && <button onClick={() => setPicking(true)}>All students…</button>}
          </div>
          <div className="legend small-text muted"><span className="badge red">High</span> <span className="badge amber">Approaching</span> <span className="badge green">Recently met</span></div>
          {herStudents.map(s => <StudentRow key={s.id} s={s} notes={notesBy.get(s.id)} mechId={mech.id} selected={mode?.studentId === s.id} onClick={() => clickStudent(s)} />)}
          {!herStudents.length && <div className="empty">{search ? 'No match.' : 'No active students are assigned to her.'}</div>}
          {requestedHere.length > 0 && (
            <>
              <h3 style={{ marginTop: 16 }}>Other girls booked with her this week</h3>
              {requestedHere.map(m => (
                <div key={m.id} className="stu-row booked">
                  <div><strong>{m.studentName}</strong> <span className="muted">{m.className}</span> <span className="badge blue">Requested by {mech.display}</span></div>
                  <div className="small-text muted">{DAYS[dayOf(m.date)]} {formatTime(m.time)} · her Mechaneches: {m.assignedMechanechesDisplayName || 'none'}</div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {picking && (
        <OtherStudentPicker students={students} mech={mech}
          onClose={() => setPicking(false)}
          onPick={s => { setPicking(false); clickStudent(s); }} />
      )}
    </>
  );
}

function StudentRow({ s, notes = [], mechId, selected, onClick }) {
  const booked = s.thisWeek.filter(x => x.status !== 'rs' && x.status !== 'rsa');
  return (
    <div className={`stu-row${selected ? ' selected' : ''}${booked.length ? ' booked' : ''}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onClick(); }}>
      <div className="stu-line">
        <strong>{s.firstName} {s.lastName}</strong> <span className="muted">{s.className}</span>
        <span className={`badge ${PRIORITY[s.priority].cls}`}>{PRIORITY[s.priority].label}</span>
      </div>
      <div className="small-text muted">
        {s.lastCompleted ? `Last met ${shortDate(s.lastCompleted)}` : 'Never met'}
        {s.nextBooking && <> · next booked {shortDate(s.nextBooking)}</>}
        {' · '}<MeetingsToggle studentId={s.id} />
      </div>
      {notes.map(n => <div key={n.id} className="small-text note-inline"><Icon name="file" size={13} /> {n.text}</div>)}
      {s.needsReschedule && <div className="small-text flag-red">Needs reschedule (RS {shortDate(s.rsDate)})</div>}
      {booked.map(x => (
        <div key={x.id} className="small-text flag-green">
          ✓ Booked {DAYS[x.day]} {formatTime(x.time)}{x.mech !== s.mechanechesDisplayName ? <> with {x.mech} <span className="badge blue">Requested</span></> : ''}
        </div>
      ))}
    </div>
  );
}

function OtherStudentPicker({ students, mech, onClose, onPick }) {
  const [q, setQ] = useState('');
  const list = students.filter(s => matches(q, s.firstName, s.lastName, s.className, s.mechanechesName)).sort(sortByPriority);
  return (
    <Modal wide title={`All students – book with ${mech.display}`} onClose={onClose}>
      <input type="search" placeholder="Type a name or class…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
      <div style={{ maxHeight: 420, overflowY: 'auto', marginTop: 10 }}>
        {list.map(s => (
          <div key={s.id} className="stu-row" role="button" tabIndex={0} onClick={() => onPick(s)} onKeyDown={e => { if (e.key === 'Enter') onPick(s); }}>
            <div className="stu-line"><strong>{s.firstName} {s.lastName}</strong> <span className="muted">{s.className}</span>
              <span className="muted"> · {s.mechanechesDisplayName || 'no Mechaneches'}</span>
              <span className={`badge ${PRIORITY[s.priority].cls}`}>{PRIORITY[s.priority].label}</span></div>
            <div className="small-text muted">{s.needsReschedule ? <span className="flag-red">Needs reschedule</span> : s.lastCompleted ? `Last met ${shortDate(s.lastCompleted)}` : 'Never met'}
              {' · '}<MeetingsToggle studentId={s.id} /></div>
            {s.thisWeek.length > 0 && <div className="small-text flag-green">Already booked this week</div>}
          </div>
        ))}
        {!list.length && <div className="empty">No match.</div>}
      </div>
    </Modal>
  );
}

// ---------- 3. Schedule & status (sections 5E, 6B) ----------

export function ScheduleTab({ data, onMeeting, onChanged, showPublishLink = true, showFilters = true, editInTitle = false, footLeft = null, footRight = null }) {
  const { week, slots, meetings } = data;
  const [mechFilter, setMechFilter] = useState('');
  const [roomFilter, setRoomFilter] = useState('');
  const [showOpen, setShowOpen] = useState(false);
  // Last-minute changes (also on finalized / published weeks)
  const [editing, setEditing] = useState(false);
  const [lm, setLm] = useState(null);           // meeting being changed
  const [addSlot, setAddSlot] = useState(null); // open slot to put a girl in
  const { data: stData, reload: reloadSt } = useLoad(editing ? `/api/weeks/${week.id}/students` : null);
  const lmDone = msg => { setLm(null); setAddSlot(null); if (msg) toast(msg); onChanged(); reloadSt(); };
  const [newDay, setNewDay] = useState(null); // day for "+ add a meeting" (edit mode)
  const [timeEdit, setTimeEdit] = useState(null); // { slotId?, meetingId?, time, label } - click on a time in edit mode
  const timeCell = (x, label) => editing && !(x.m && (x.m.status === 'rs' || x.m.status === 'rsa'))
    ? <button className="time-edit" title="Change the time" onClick={e => { e.stopPropagation(); setTimeEdit({ slotId: x.slot?.id || x.m?.slotId, meetingId: x.m?.id, time: x.time, label }); }}>{shortTime(x.time)}</button>
    : shortTime(x.time);
  const { data: mechData } = useLoad(editing ? '/api/mechanchos' : null);
  const { data: roomData } = useLoad(editing ? '/api/rooms' : null);

  const mechNames = [...new Set(meetings.map(m => m.mechanechesName).concat(slots.map(s => s.mechanechesDisplayName)).filter(Boolean))].sort();
  const roomNames = [...new Set(meetings.map(m => m.roomName).concat(slots.map(s => s.roomName)).filter(Boolean))].sort();
  const booked = new Set(meetings.map(m => m.slotId).filter(Boolean));

  const items = [
    ...meetings.map(m => ({ kind: 'meeting', key: `m${m.id}`, day: dayOf(m.date), time: m.time, mech: m.mechanechesName, room: m.roomName, m })),
    ...((showOpen || editing) ? slots.filter(s => !s.isRemoved && !booked.has(s.id)).map(s => ({
      kind: 'open', key: `s${s.id}`, day: s.day, time: s.time, mech: s.mechanechesDisplayName || '', room: s.roomName || '', slot: s,
    })) : []),
  ].filter(x => (!mechFilter || x.mech === mechFilter) && (!roomFilter || x.room === roomFilter));

  // In edit mode show every day Sunday-Friday, so a meeting can be added on any day.
  // USER: every day even if empty, EXCEPT Thursday (Dec 2026): shown only when it has meetings (or while editing, to add one).
  const thursday = editing || meetings.some(m => dayOf(m.date) === 4);
  const days = SCHOOL_DAYS.map((_, d) => ({ d, items: items.filter(x => x.day === d) })).filter(x => x.d !== 4 || thursday);


  const editBtn = editing
    ? <button className="primary" onClick={() => setEditing(false)}><Icon name="check" size={18} /> Done</button>
    : <button className="primary" onClick={() => setEditing(true)}><Icon name="calendar" size={18} /> Edit this week</button>;
  const btnInTitle = editInTitle && days.length > 0; // Dashboard (USER, Dec 2026): the button sits right of the schedule's title
  return (
    <>
      {(showFilters || !btnInTitle || showPublishLink) && <div className="toolbar no-print">
        {showFilters && <>
          <select value={mechFilter} onChange={e => setMechFilter(e.target.value)} aria-label="Filter by Mechaneches">
            <option value="">All Mechanchos</option>{mechNames.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <select value={roomFilter} onChange={e => setRoomFilter(e.target.value)} aria-label="Filter by room">
            <option value="">All rooms</option>{roomNames.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </>}
        {!btnInTitle && editBtn}
        {showPublishLink && <a className="btn" href={`#/weeks/${week.id}?tab=publish`}><Icon name="print" size={18} /> Print</a>}
      </div>}
      {!days.length ? <div className="card empty">{meetings.length ? 'Nothing matches the filters.' : 'No meetings booked yet. Go to step 2, Booking.'}</div> : (
        <SheetGrid emptyText="No meetings today" title="Mechaneches Meetings Schedule" titleAction={btnInTitle ? editBtn : null} subtitle={mechFilter || roomFilter ? [mechFilter, roomFilter].filter(Boolean).join(' · ') : null}
          columns={['Time', 'Student', 'Teacher', '✓']} colClasses={['sched-time', '', '', 'sched-status no-print']}
          days={days.map(day => ({
            key: day.d, label: sheetDayShort(addDays(week.weekStart, day.d)),
            // USER (Dec 2026): no "All done" button - each meeting is marked one by one
            actions: editing
              ? <button className="small primary" title="Add a meeting on this day" onClick={() => setNewDay(day.d)}><Icon name="plus" size={14} /> Add</button>
              : null,
            rows: groupRows(day.items, x => x.mech, x => x.time, x => x.mech).map(({ item: x, groupStart }) => x.kind === 'open' ? {
              key: x.key, groupStart, className: editing ? 'open-slot lm-add' : 'open-slot',
              onClick: editing ? () => setAddSlot(x.slot) : undefined, title: editing ? 'Put a girl in this open slot' : undefined,
              cells: [timeCell(x, `${DAYS[x.day]} – ${x.mech || 'open slot'}`), editing ? <span className="lm-add-text">+ add</span> : <span className="muted">— open —</span>, x.mech, ''],
            } : {
              key: x.key, groupStart,
              onClick: editing && x.m.status !== 'rs' && x.m.status !== 'rsa' ? () => setLm(x.m) : () => onMeeting(x.m),
              title: x.m.status === 'rs' || x.m.status === 'rsa' ? `RS – ${RS_REASONS[x.m.rsReason] || ''}${x.m.rsNote ? `: ${x.m.rsNote}` : ''}` : editing ? 'Click to move, swap or take her off this week' : 'Click to mark Completed / RS',
              className: x.m.status === 'rs' || x.m.status === 'rsa' ? 'is-rs' : x.m.status === 'completed' ? 'is-done' : '',
              cells: [
                timeCell(x, `${DAYS[x.day]} – ${x.m.studentName}`),
                <>{x.m.studentName}{x.m.isRequest ? <span className="req-mark" title={`Requested by ${x.m.mechanechesName}`}> *</span> : null}</>,
                x.m.mechanechesName,
                x.m.status === 'completed' ? <span className="st-done" title="Completed">✓</span> : x.m.status === 'scheduled' ? <span className="st-none" title="Not marked yet">•</span> : <span className="st-rs" title={STATUS[x.m.status].label}>{STATUS[x.m.status].label}</span>,
              ],
            }),
          }))}
        />
      )}
      {(meetings.length > 0 || footLeft || footRight) && (
        <div className="week-foot no-print">
          <span>{footLeft}</span>
          <span className="muted">{meetings.length > 0 && `${meetings.length} meetings`}</span>
          <span>{footRight}</span>
        </div>
      )}
      {lm && <LastMinuteForm meeting={lm} data={data} students={stData?.students || []} onClose={() => setLm(null)} onSaved={lmDone} />}
      {newDay !== null && <AddMeetingForm week={week} day={newDay} slots={data.slots} mechanchos={mechData?.mechanchos || []} rooms={roomData?.rooms || []}
        students={stData?.students || []} onClose={() => setNewDay(null)} onSaved={() => { setNewDay(null); lmDone('Meeting added'); }} />}
      {timeEdit && <TimeForm edit={timeEdit} onClose={() => setTimeEdit(null)} onSaved={() => { setTimeEdit(null); lmDone('Time changed'); }} />}
      {addSlot && <AddGirlForm slot={addSlot} week={week} students={stData?.students || []} onClose={() => setAddSlot(null)} onSaved={lmDone} />}
    </>
  );
}

/** Edit this week: change only the time of a row; the schedule re-sorts itself after saving. */
function TimeForm({ edit, onClose, onSaved }) {
  const [time, setTime] = useState(shortTime(edit.time));
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    const ok = await save(() => edit.slotId ? api.put(`/api/week-slots/${edit.slotId}/time`, { time }) : api.put(`/api/meetings/${edit.meetingId}/time`, { time }));
    if (ok) onSaved();
  };
  return (
    <Modal title="Change the time" onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save</button></div>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <p className="muted" style={{ marginTop: 0 }}>{edit.label}</p>
        <div className="field"><label>Time<input value={time} onChange={e => setTime(e.target.value)} placeholder="e.g. 10:05" required /></label>
          <div className="hint">1:10 means 1:10 PM</div></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export function StatusForm({ meeting, onClose, onSaved }) {
  const [form, set] = useForm({
    status: meeting.status === 'rsa' ? 'rs' : meeting.status,
    actualDate: meeting.actualDate || meeting.date,
    rsReason: meeting.rsReason || '', rsNote: meeting.rsNote || '',
  });
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    if (await save(() => api.post(`/api/meetings/${meeting.id}/status`, form))) { toast('Saved'); onSaved(); }
  };
  return (
    <Modal title={meeting.studentName} onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save</button></div>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <p>
          <strong>{longDate(meeting.date)}</strong> at <strong>{formatTime(meeting.time)}</strong><br />
          with <strong>{meeting.mechanechesName}</strong>{meeting.roomName && <> in {meeting.roomName}</>} · class {meeting.className}
          {meeting.isRequest ? <><br /><span className="badge blue">Requested by {meeting.mechanechesName}</span> <span className="muted small-text">(her Mechaneches: {meeting.assignedMechanechesDisplayName || 'none'})</span></> : null}
        </p>
        <div className="status-choice">
          {[['scheduled', 'Scheduled', 'Not happened yet'], ['completed', 'Completed', 'The meeting took place'], ['rs', 'RS – Reschedule', "Didn't happen, needs a new time"]].map(([v, l, h]) => (
            <label key={v} className={`status-opt${form.status === v ? ' on' : ''}`}>
              <input type="radio" name="status" checked={form.status === v} onChange={() => set('status')(v)} />
              <span><strong>{l}</strong><br /><span className="muted small-text">{h}</span></span>
            </label>
          ))}
        </div>
        {form.status === 'completed' && (
          <div className="field" style={{ marginTop: 14 }}><label>Date it actually happened
            <input type="date" value={form.actualDate} onChange={set('actualDate')} /></label></div>
        )}
        {form.status === 'rs' && (
          <div style={{ marginTop: 14 }}>
            <div className="field"><label>Reason</label>
              {Object.entries(RS_REASONS).map(([v, l]) => (
                <label key={v} className="check" style={{ marginBottom: 6 }}><input type="radio" name="rsr" checked={form.rsReason === v} onChange={() => set('rsReason')(v)} /> {l}</label>
              ))}
            </div>
            <div className="field"><label>Note {form.rsReason === 'other' ? '(required)' : '(optional)'}
              <input value={form.rsNote} onChange={set('rsNote')} /></label></div>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- last-minute changes ----------

function ReasonFields({ form, set, who }) {
  return (
    <div className="lm-reason">
      <div className="field" style={{ marginBottom: 8 }}><label>What happened{who ? ` to ${who}` : ''}?</label></div>
      {Object.entries(RS_REASONS).map(([v, l]) => (
        <label key={v} className="check" style={{ marginBottom: 6 }}>
          <input type="radio" name="lm-reason" checked={form.rsReason === v} onChange={() => set('rsReason')(v)} /> {l}
        </label>
      ))}
      <div className="field" style={{ marginTop: 8, marginBottom: 0 }}><label>Note {form.rsReason === 'other' ? '(required)' : '(optional)'}
        <input value={form.rsNote} onChange={set('rsNote')} placeholder="e.g. she had a test, Mrs. Levy was sick…" /></label></div>
    </div>
  );
}

const isBooked = s => s.thisWeek.some(x => x.status !== 'rs' && x.status !== 'rsa');

/** "All meetings" link under a girl: opens every meeting she ever had (all years). */
function MeetingsToggle({ studentId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="link small-text history-link" onClick={e => { e.stopPropagation(); setOpen(o => !o); }}>
        {open ? 'Hide meetings' : 'All meetings'}
      </button>
      {open && <div className="history-inline" onClick={e => e.stopPropagation()}><PastMeetings studentId={studentId} /></div>}
    </>
  );
}

/**
 * Pick a girl. With a Mechaneches chosen: her girls first and only, plus "+ Other girls" to show the rest of the school.
 * Without a Mechaneches: everyone. Sorted by who most needs a meeting; girls already booked this week go last.
 */
function StudentPicker({ students, mechanechesId, selected, onSelect, excludeId }) {
  const [q, setQ] = useState('');
  const [others, setOthers] = useState(false);
  const hers = s => mechanechesId && s.mechanechesId === mechanechesId;
  const searching = q.trim().length > 0;
  const list = students
    .filter(s => s.id !== excludeId && matches(q, s.firstName, s.lastName, s.className, s.mechanechesName))
    .filter(s => !mechanechesId || others || searching || hers(s))
    .sort((a, b) => hers(b) - hers(a) || isBooked(a) - isBooked(b) || sortByPriority(a, b));
  const otherCount = mechanechesId ? students.filter(s => !hers(s) && s.id !== excludeId).length : 0;
  return (
    <div>
      <div className="picker-search">
        <input type="search" placeholder="Type a name or class…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search girls" />
        {mechanechesId && !searching && (
          <button type="button" className={others ? 'primary' : ''} onClick={() => setOthers(o => !o)}>
            {others ? 'Only her girls' : `+ Other girls (${otherCount})`}
          </button>
        )}
      </div>
      <div className="picker-list">
        {!students.length && <div className="muted small-text" style={{ padding: 8 }}>Loading the list…</div>}
        {students.length > 0 && !list.length && <div className="muted small-text" style={{ padding: 8 }}>No girls.</div>}
        {list.map(s => {
          const booked = s.thisWeek.filter(x => x.status !== 'rs' && x.status !== 'rsa');
          return (
            <div key={s.id} className={`stu-row${selected === s.id ? ' selected' : ''}${booked.length ? ' booked' : ''}`} role="button" tabIndex={0}
              onClick={() => onSelect(s.id)} onKeyDown={e => { if (e.key === 'Enter') onSelect(s.id); }}>
              <div className="stu-line"><strong>{s.firstName} {s.lastName}</strong> <span className="muted">{s.className}</span>
                {mechanechesId && !hers(s) && <span className="muted small-text"> · {s.mechanechesName || 'no Mechaneches'}</span>}
                <span className={`badge ${PRIORITY[s.priority].cls}`}>{PRIORITY[s.priority].label}</span></div>
              <div className="small-text muted">{s.needsReschedule ? <span className="flag-red">Needs reschedule</span> : s.lastCompleted ? `Last met ${shortDate(s.lastCompleted)}` : 'Never met'}
                {' · '}<MeetingsToggle studentId={s.id} /></div>
              {booked.length > 0 && <div className="small-text flag-green">Already booked this week ({DAYS[booked[0].day]} {formatTime(booked[0].time)})</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LastMinuteForm({ meeting: m, data, students, onClose, onSaved }) {
  const [action, setAction] = useState(m.slotId ? 'move' : 'remove');
  const [slotId, setSlotId] = useState('');
  const [studentId, setStudentId] = useState(null);
  const [form, set] = useForm({ rsReason: '', rsNote: '' });
  const { busy, error, setError, save } = useSaver();
  const booked = new Set(data.meetings.map(x => x.slotId).filter(Boolean));
  const openSlots = data.slots.filter(s => !s.isRemoved && !booked.has(s.id)).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  const when = `${DAYS[dayOf(m.date)]} ${formatTime(m.time)}`;

  const submit = async () => {
    setError('');
    let res;
    if (action === 'move') {
      if (!slotId) { setError('Please choose the new time.'); return; }
      res = await save(() => withConfirm(force => api.put(`/api/meetings/${m.id}`, { slotId: Number(slotId), force, lastMinute: true }), 'Move anyway?'));
      if (res) onSaved(`${m.studentName} moved`);
    } else if (action === 'replace') {
      if (!studentId) { setError('Please choose the girl who gets this slot.'); return; }
      if (!form.rsReason) { setError(`Please choose what happened to ${m.studentName}.`); return; }
      res = await save(() => withConfirm(force => api.post(`/api/meetings/${m.id}/replace`, { studentId, ...form, force }), 'Book anyway?'));
      if (res) onSaved(`${m.studentName} taken off; new girl booked`);
    } else {
      if (!form.rsReason) { setError('Please choose what happened.'); return; }
      res = await save(() => api.post(`/api/meetings/${m.id}/bump`, form));
      if (res) onSaved(`${m.studentName} taken off this week`);
    }
  };

  const options = [
    m.slotId && ['move', 'Move her to another time', 'She still meets this week, at a different time'],
    m.slotId && ['replace', 'Put a different girl in this slot', `${m.studentName} is taken off this week`],
    ['remove', 'Take her off this week', 'The slot becomes open'],
  ].filter(Boolean);

  return (
    <Modal wide title={`${m.studentName} — ${when} with ${m.mechanechesName}`} onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save change</button></div>}>
      <ErrorBox error={error} />
      <div className="status-choice" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
        {options.map(([v, l, h]) => (
          <label key={v} className={`status-opt${action === v ? ' on' : ''}`}>
            <input type="radio" name="lm-action" checked={action === v} onChange={() => setAction(v)} />
            <span><strong>{l}</strong><br /><span className="muted small-text">{h}</span></span>
          </label>
        ))}
      </div>
      <div style={{ marginTop: 16 }}>
        {action === 'move' && (
          <div className="field"><label>New time
            <select value={slotId} onChange={e => setSlotId(e.target.value)}>
              <option value="">— Choose an open slot —</option>
              {openSlots.map(s => <option key={s.id} value={s.id}>{DAYS[s.day]} {formatTime(s.time)} – {s.mechanechesDisplayName}{s.roomName ? ` (${s.roomName})` : ''}</option>)}
            </select></label>
            {!openSlots.length && <div className="hint">There are no open slots this week.</div>}
          </div>
        )}
        {action === 'replace' && (
          <div className="lm-two">
            <div><h3>Who gets this slot?</h3>
              <StudentPicker students={students} mechanechesId={m.mechanechesId} selected={studentId} onSelect={setStudentId} excludeId={m.studentId} /></div>
            <ReasonFields form={form} set={set} who={m.studentName} />
          </div>
        )}
        {action === 'remove' && <ReasonFields form={form} set={set} who={m.studentName} />}
      </div>
    </Modal>
  );
}

function AddGirlForm({ slot, week, students, onClose, onSaved }) {
  const [studentId, setStudentId] = useState(null);
  const { busy, error, setError, save } = useSaver();
  const submit = async () => {
    if (!studentId) { setError('Please choose a girl.'); return; }
    const res = await save(() => withConfirm(force => api.post('/api/meetings', { slotId: slot.id, studentId, force, lastMinute: true }), 'Book anyway?'));
    if (res) onSaved('Girl added');
  };
  return (
    <Modal title={`Add a girl — ${DAYS[slot.day]} ${formatTime(slot.time)} with ${slot.mechanechesDisplayName || '?'}`} onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Book her</button></div>}>
      <ErrorBox error={error} />
      <p className="muted small-text">{longDate(addDays(week.weekStart, slot.day))}{slot.roomName ? ` · ${slot.roomName}` : ''}. Her own girls are listed first, most in need of a meeting at the top.</p>
      <StudentPicker students={students} mechanechesId={slot.mechanechesId} selected={studentId} onSelect={setStudentId} />
    </Modal>
  );
}

// ---------- 4. Print (stage 4). Printing the notice board remembers what was printed (snapshot), so later changes
// can be highlighted on the next print. ----------

function PublishTab({ week }) {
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

/** Edit this week: add a meeting on a day - time, Mechaneches, room and girl in one window (creates the slot and books her). */
function AddMeetingForm({ week, day, slots = [], mechanechesId: m0, mechanchos, rooms, students, onClose, onSaved }) {
  const active = mechanchos.filter(m => m.active);
  const [form, set] = useForm({ period: '', time: '', mechanechesId: m0 ? String(m0) : '', roomId: '' });
  const pt = usePeriodTime(form, set, slots, { day });
  const [studentId, setStudentId] = useState(null);
  const { busy, error, setError, save } = useSaver();
  const submit = async () => {
    if (!form.time.trim()) { setError('Please enter the time.'); return; }
    if (!form.mechanechesId) { setError('Please choose the Mechaneches.'); return; }
    if (!studentId) { setError('Please choose the girl.'); return; }
    const res = await save(() => withConfirm(force => api.post(`/api/weeks/${week.id}/slots`, {
      day, period: form.period, time: form.time, mechanechesId: Number(form.mechanechesId), roomId: form.roomId ? Number(form.roomId) : null,
      studentId, lastMinute: true, force,
    }), 'Book anyway?'));
    if (res) onSaved();
  };
  return (
    <Modal wide title={`Add a meeting – ${DAYS[day]} ${shortDate(addDays(week.weekStart, day))}`} onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Book</button></div>}>
      <ErrorBox error={error} />
      <RemindersBox title="Notes for this day" defaults={{ date: addDays(week.weekStart, day) }} filter={n => n.date === addDays(week.weekStart, day)} />
      <div className="row">
        <div className="field" style={{ maxWidth: 90 }}><label>Period<input value={form.period} onChange={pt.period} placeholder="2" /></label></div>
        <div className="field" style={{ maxWidth: 140 }}><label>Time<input value={form.time} onChange={pt.time} placeholder="10:05" /></label>
          {pt.auto && <div className="hint">Usual time for period {form.period}</div>}</div>
        <div className="field"><label>Mechaneches
          <select value={form.mechanechesId} onChange={pt.mech}>
            <option value="">— Choose —</option>
            {active.map(m => <option key={m.id} value={String(m.id)}>{m.displayName}</option>)}
          </select></label></div>
        <div className="field"><label>Room
          <select value={form.roomId} onChange={set('roomId')}>
            <option value="">— Choose —</option>
            {rooms.filter(r => r.active).map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
          </select></label></div>
      </div>
      <label className="field-title">Girl</label>
      <StudentPicker students={students} mechanechesId={form.mechanechesId ? Number(form.mechanechesId) : null} selected={studentId} onSelect={setStudentId} />
    </Modal>
  );
}
