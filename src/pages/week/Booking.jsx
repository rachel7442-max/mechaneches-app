// Week step 2 - Booking: girls by priority on one side, the chosen Mechaneches's slots on the other.
import React, { useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import {
  api, withConfirm, matches, DAYS, formatTime, shortTime, addDays, dayOf, shortDate, PRIORITY, STATUS, shortRoom,
} from '../../api.js';
import { useLoad, Modal, ErrorBox, toast } from '../../components/ui.jsx';
import { RemindersBox } from '../../components/Notes.jsx';
import { MeetingsToggle } from './forms.jsx';
import { requestLabel } from '../../components/Requests.jsx';

const PRIORITY_ORDER = { high: 0, approaching: 1, low: 2 };

export function sortByPriority(a, b) {
  return (b.needsReschedule - a.needsReschedule)
    || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    || (a.weeksSince === null ? -1 : 0) - (b.weeksSince === null ? -1 : 0)
    || (b.weeksSince ?? 999) - (a.weeksSince ?? 999)
    || a.lastName.localeCompare(b.lastName);
}

export function BookingTab({ data, students, locked, onChanged }) {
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
  const { data: reqData } = useLoad('/api/requests?status=open');

  const mech = mechs.find(m => m.id === mechId) || mechs[0];
  const bySlot = new Map(meetings.filter(m => m.slotId).map(m => [m.slotId, m]));
  const herSlots = slots.filter(s => !s.isRemoved && s.mechanechesId === mech?.id);
  const herDays = [...new Set(herSlots.map(s => s.day))].sort();
  const shownSlots = herSlots.filter(s => dayFilter === 'all' || s.day === Number(dayFilter)).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  // USER (Dec 2026): girls with an open REQUEST for this Mechaneches are on her list too (even if she isn't their own), at the top
  const reqBy = new Map();
  for (const q of reqData?.requests || []) if (q.mechanechesId === mech?.id && !reqBy.has(q.studentId)) reqBy.set(q.studentId, q); // important first
  const reqOrder = q => (q ? (q.important ? 0 : 1) : 2);
  const herStudents = students.filter(s => (s.mechanechesId === mech?.id || reqBy.has(s.id)) && matches(search, s.firstName, s.lastName, s.className))
    .sort((a, b) => reqOrder(reqBy.get(a.id)) - reqOrder(reqBy.get(b.id)) || sortByPriority(a, b));
  const requestedHere = meetings.filter(m => m.mechanechesId === mech?.id && m.isRequest && !reqBy.has(m.studentId));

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
          {herStudents.map(s => <StudentRow key={s.id} s={s} notes={notesBy.get(s.id)} request={reqBy.get(s.id)} mechId={mech.id} selected={mode?.studentId === s.id} onClick={() => clickStudent(s)} />)}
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

function StudentRow({ s, notes = [], request, mechId, selected, onClick }) {
  const booked = s.thisWeek.filter(x => x.status !== 'rs' && x.status !== 'rsa');
  return (
    <div className={`stu-row${selected ? ' selected' : ''}${booked.length ? ' booked' : ''}${request ? ' requested' : ''}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter') onClick(); }}>
      <div className="stu-line">
        <strong>{s.firstName} {s.lastName}</strong> <span className="muted">{s.className}</span>
        {request
          ? <><span className="badge blue">{requestLabel(request)}</span>{request.important ? <span className="badge red">Important</span> : null}</>
          : <span className={`badge ${PRIORITY[s.priority].cls}`}>{PRIORITY[s.priority].label}</span>}
      </div>
      <div className="small-text muted">
        {s.lastCompleted ? `Last met ${shortDate(s.lastCompleted)}` : 'Never met'}
        {s.nextBooking && <> · next booked {shortDate(s.nextBooking)}</>}
        {' · '}<MeetingsToggle studentId={s.id} />
        {request?.comment && <a className="req-note-link" href={`#/notes?request=${request.id}`} onClick={e => e.stopPropagation()} title={request.comment}>Note</a>}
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
