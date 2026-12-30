// Windows shared by the week steps and the Dashboard: girl picker, last-minute change, add a girl, add a meeting.
import React, { useState } from 'react';
import { api, withConfirm, matches, DAYS, formatTime, addDays, dayOf, longDate, shortDate, PRIORITY } from '../../api.js';
import { useLoad, Modal, ErrorBox, Loading, useForm, usePeriodTime, useSaver } from '../../components/ui.jsx';
import { PastMeetings } from '../Students.jsx';
import { RemindersBox } from '../../components/Notes.jsx';
import { sortByPriority } from './Booking.jsx';
import { ReasonFields } from './Schedule.jsx';

const isBooked = s => s.thisWeek.some(x => x.status !== 'rs' && x.status !== 'rsa');

/** "All meetings" link under a girl: opens every meeting she ever had (all years). */
export function MeetingsToggle({ studentId }) {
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

export function LastMinuteForm({ meeting: m, data, students, onClose, onSaved, onStatus }) {
  // A girl marked Reschedule still holds her slot: here it can be freed or given to another girl (she stays Reschedule).
  const isRs = m.status === 'rs' || m.status === 'rsa';
  const [action, setAction] = useState(isRs ? 'replace' : m.slotId ? 'move' : 'teacher');
  const [slotId, setSlotId] = useState('');
  const [mechId, setMechId] = useState('');
  const { data: mechData } = useLoad('/api/mechanchos');
  const [studentId, setStudentId] = useState(null);
  const [form, set] = useForm({ rsReason: isRs ? m.rsReason || '' : '', rsNote: isRs ? m.rsNote || '' : '' });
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
    } else if (action === 'teacher') {
      if (!mechId) { setError('Please choose the Mechaneches.'); return; }
      res = await save(() => withConfirm(force => api.put(`/api/meetings/${m.id}/mechaneches`, { mechanechesId: Number(mechId), force }), 'Change anyway?'));
      if (res) onSaved('Mechaneches changed');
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

  const options = isRs ? [
    ['replace', 'Put a different girl in this slot', `${m.studentName} stays Reschedule`],
    ['remove', 'Free the slot', `${m.studentName} stays Reschedule`],
  ] : [
    m.slotId && ['move', 'Move her to another time', 'She still meets this week, at a different time'],
    m.slotId && ['replace', 'Put a different girl in this slot', `${m.studentName} is taken off this week`],
    ['teacher', 'Change the Mechaneches', 'Same time, with someone else'],
    ['remove', 'Take her off this week', 'The slot becomes open'],
  ].filter(Boolean);

  return (
    <Modal wide title={`${m.studentName} — ${when} with ${m.mechanechesName}`} onClose={onClose}
      footer={<>{isRs && onStatus && <button onClick={onStatus}>Change the status</button>}<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Save change</button></div></>}>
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
        {action === 'teacher' && (
          <div className="field"><label>Mechaneches
            <select value={mechId} onChange={e => setMechId(e.target.value)}>
              <option value="">— Choose —</option>
              {(mechData?.mechanchos || []).filter(x => x.active && x.id !== m.mechanechesId).map(x => <option key={x.id} value={x.id}>{x.displayName || x.shortName}</option>)}
            </select></label></div>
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

export function AddGirlForm({ slot, week, students, onClose, onSaved }) {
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

/** Edit this week: add a meeting on a day - time, Mechaneches, room and girl in one window (creates the slot and books her). */
export function AddMeetingForm({ week, day, slots = [], mechanechesId: m0, mechanchos, rooms, students, onClose, onSaved }) {
  const active = mechanchos.filter(m => m.active);
  const [form, set] = useForm({ period: '', time: '', mechanechesId: m0 ? String(m0) : '', roomId: '' });
  // A week whose template isn't loaded has no slots to learn the period times from: use the template's (the biggest one).
  const { data: tl } = useLoad(slots.length ? null : '/api/templates');
  const tid = week.templateId || [...(tl?.templates || [])].sort((a, b) => (b.slotCount || 0) - (a.slotCount || 0))[0]?.id;
  const { data: td } = useLoad(!slots.length && tid ? `/api/templates/${tid}` : null);
  const pt = usePeriodTime(form, set, slots.length ? slots : td?.slots || [], { day });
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
