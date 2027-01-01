// Week step 3 - Schedule & status: the hang-up sheet, Completed / RS marking, "Edit this week" (last-minute changes).
import React, { useState } from 'react';
import Icon from '../../components/Icon.jsx';
import {
  api, withConfirm, matches, DAYS, SCHOOL_DAYS, OPTIONAL_DAYS, formatTime, shortTime, addDays, dayOf, longDate, STATUS, RS_REASONS, sheetDayShort, todayIso,
} from '../../api.js';
import { useLoad, Modal, ErrorBox, useForm, useSaver, toast } from '../../components/ui.jsx';
import SheetGrid, { groupRows } from '../../components/SheetGrid.jsx';
import { LastMinuteForm, AddGirlForm, AddMeetingForm } from './forms.jsx';

// USER (Dec 2026): no Print button on this step - printing is step 4.
export function ScheduleTab({ data, onMeeting, onChanged, showFilters = true, editInTitle = false, footLeft = null, footRight = null }) {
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
  // USER (Jan 2027): the little circle = one click "it happened"; clicking the girl's name still opens the full window.
  const today = todayIso();
  const markDone = async m => {
    try { await api.post(`/api/meetings/${m.id}/status`, { status: 'completed', actualDate: m.date }); toast(`${m.studentName}: happened`); onChanged(); }
    catch (e) { toast(e.message); }
  };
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
  // USER: every day even if empty, EXCEPT Thursday and Friday (Dec 2026): shown only when they have meetings (or while editing, to add one).
  const days = SCHOOL_DAYS.map((_, d) => ({ d, items: items.filter(x => x.day === d) }))
    .filter(x => !OPTIONAL_DAYS.includes(x.d) || editing || meetings.some(m => dayOf(m.date) === x.d));


  const editBtn = editing
    ? <button className="primary" onClick={() => setEditing(false)}><Icon name="check" size={18} /> Done</button>
    : <button className="primary" onClick={() => setEditing(true)}><Icon name="calendar" size={18} /> Edit this week</button>;
  const btnInTitle = editInTitle && days.length > 0; // Dashboard (USER, Dec 2026): the button sits right of the schedule's title
  return (
    <>
      {(showFilters || !btnInTitle) && <div className="toolbar no-print">
        {showFilters && <>
          <select value={mechFilter} onChange={e => setMechFilter(e.target.value)} aria-label="Filter by Mechaneches">
            <option value="">All Mechanchos</option>{mechNames.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <select value={roomFilter} onChange={e => setRoomFilter(e.target.value)} aria-label="Filter by room">
            <option value="">All rooms</option>{roomNames.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </>}
        {!btnInTitle && editBtn}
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
              onClick: editing && (x.m.slotId || (x.m.status !== 'rs' && x.m.status !== 'rsa')) ? () => setLm(x.m) : () => onMeeting(x.m), // RS in edit mode: free her slot / put another girl
              title: x.m.status === 'rs' || x.m.status === 'rsa' ? `RS – ${RS_REASONS[x.m.rsReason] || ''}${x.m.rsNote ? `: ${x.m.rsNote}` : ''}` : editing ? 'Click to move, swap or take her off this week' : 'Click to mark Completed / Reschedule',
              className: x.m.status === 'rs' || x.m.status === 'rsa' ? 'is-rs' : x.m.status === 'completed' ? 'is-done' : '',
              cells: [
                timeCell(x, `${DAYS[x.day]} – ${x.m.studentName}`),
                <>{x.m.studentName}{x.m.isRequest ? <span className="req-mark" title={`Requested by ${x.m.mechanechesName}`}> *</span> : null}</>,
                x.m.mechanechesName,
                x.m.status === 'completed' ? <span className="st-done" title="Completed">✓</span>
                  : x.m.status !== 'scheduled' ? <span className="st-rs" title={STATUS[x.m.status].label}>{STATUS[x.m.status].label}</span>
                  : !editing && x.m.date <= today
                    ? <button className="st-mark" title="It happened" aria-label={`${x.m.studentName}: it happened`} onClick={e => { e.stopPropagation(); markDone(x.m); }}><span /></button>
                    : <span className="st-none" title="Not marked yet">•</span>,
              ],
            }),
          }))}
        />
      )}
      {(meetings.length > 0 || footLeft || footRight) && (
        <div className="week-foot no-print">
          <span>{footLeft}</span>
          <span className="muted">{meetings.length > 0 && `${meetings.length} meeting${meetings.length === 1 ? '' : 's'}`}</span>
          <span>{footRight}</span>
        </div>
      )}
      {lm && <LastMinuteForm meeting={lm} data={data} students={stData?.students || []} onClose={() => setLm(null)} onSaved={lmDone} onStatus={() => { const m = lm; setLm(null); onMeeting(m); }} />}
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
    const ok = await save(() => edit.slotId
      ? withConfirm(force => api.put(`/api/week-slots/${edit.slotId}/time`, { time, force }), 'Save anyway?')
      : api.put(`/api/meetings/${edit.meetingId}/time`, { time }));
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
    const status = form.status === 'rs' && meeting.status === 'rsa' ? 'rsa' : form.status; // RSA stays RSA
    if (await save(() => api.post(`/api/meetings/${meeting.id}/status`, { ...form, status }))) { toast('Saved'); onSaved(); }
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
          {[['scheduled', 'Scheduled', 'Not happened yet'], ['completed', 'Completed', 'The meeting took place'], ['rs', 'Reschedule', "Didn't happen, needs a new time"]].map(([v, l, h]) => (
            <label key={v} className={`status-opt${form.status === v ? ' on' : ''}`}>
              <input type="radio" name="status" checked={form.status === v} onChange={() => set('status')(v)} />
              <span><strong>{l}</strong><br /><span className="muted small-text">{h}</span></span>
            </label>
          ))}
        </div>
        {form.status === 'completed' && (
          <div className="field" style={{ marginTop: 14 }}><label>Date it actually happened
            <input type="date" value={form.actualDate} max={todayIso()} onChange={set('actualDate')} /></label></div>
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

export function ReasonFields({ form, set, who }) {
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
