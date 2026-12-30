import React, { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api, addDays, longDate, weekRange, WEEK_STATUS } from '../api.js';
import { useLoad, ErrorBox, Loading, toast } from '../components/ui.jsx';
import { RemindersBox } from '../components/Notes.jsx';
import { NotLoaded, AvailabilityTab, WeekSlotForm, LoadDayForm } from './week/Availability.jsx';
import { BookingTab } from './week/Booking.jsx';
import { ScheduleTab, StatusForm } from './week/Schedule.jsx';
import { PublishTab } from './week/PrintTab.jsx';
import { ChangesModal } from './week/Changes.jsx';
import { RoomClashes } from './Templates.jsx';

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
  // The step is kept in the address, so Refresh and Back return to it.
  const goTab = t => { setTab(t); history.replaceState(history.state, '', `${window.location.hash.split('?')[0]}?tab=${t}`); };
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
    try { await api.del(`/api/weeks/${week.id}`); toast('Week deleted');
      // replace this history entry (Back must not lead to the deleted week) but keep its Back-arrow depth
      history.replaceState({ ...(history.state || {}) }, '', '#/weeks'); window.dispatchEvent(new HashChangeEvent('hashchange')); }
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
            <button className="primary" onClick={() => goTab('publish')}><Icon name="print" size={18} /> Print</button>
          </>}
          {week.status === 'published' && <button onClick={() => setStatus('draft')}>Back to draft</button>}
        </div>
      </div>
      <ErrorBox error={err} />

      <Glance data={data} students={students} onTab={goTab} />
      <RemindersBox title="Notes" defaults={{ date: week.weekStart }}
        filter={n => !n.date || (n.date >= week.weekStart && n.date <= addDays(week.weekStart, 6))} />

      {week.slots === 0 && !data.slots.length ? (
        <NotLoaded data={data} templates={tplData?.templates || []} defaultId={tplData?.defaultTemplateId} onLoaded={refresh}
          onMeeting={m => setModal({ type: 'status', meeting: m })} />
      ) : (
        <>
          <div className="step-tabs no-print" role="tablist">
            {TABS.map(t => (
              <button key={t.key} role="tab" aria-selected={currentTab === t.key} className={currentTab === t.key ? 'active' : ''} onClick={() => goTab(t.key)}>
                <span className="step-label">{t.label}</span>
              </button>
            ))}
          </div>
          {locked && currentTab !== 'schedule' && currentTab !== 'publish' && (
            <div className="warn-box no-print">This week is <strong>{WEEK_STATUS[week.status].label.toLowerCase()}</strong>, so its slots and bookings are locked.
              To change them, click <strong>Back to draft</strong> at the top. (Marking meetings Completed / RS is always possible.)</div>
          )}

          {(currentTab === 'availability' || currentTab === 'booking') && <RoomClashes slots={data.slots} />}
          {currentTab === 'availability' && (
            <AvailabilityTab data={data} locked={locked}
              onEdit={s => setModal({ type: 'slot', slot: s })}
              onAdd={d => setModal({ type: 'slot', slot: typeof d === 'object' ? d : { day: d } })}
              onLoadDay={() => setModal({ type: 'loadDay' })}
              onChanged={res => { setData(res); reloadStudents(); }}
              onDone={() => goTab('booking')} />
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

      <p className="no-print week-links">
        <button className="link" onClick={() => setModal({ type: 'changes' })}>Changes</button>
        {week.status === 'draft' && <button className="link" style={{ color: 'var(--danger)' }} onClick={deleteWeek}>Delete this week</button>}
      </p>
      {modal?.type === 'changes' && <ChangesModal weekId={week.id} onClose={() => setModal(null)} />}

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

export { ScheduleTab, StatusForm }; // used by the Dashboard
