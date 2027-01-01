import React, { useState } from 'react';
import { weekRange, longDate, shortDate, WEEK_STATUS, addDays, dayOf, DAYS } from '../api.js';
import { useLoad, ErrorBox, Loading, Modal } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { ScheduleTab, StatusForm } from './Week.jsx';
import { RemindersBox } from '../components/Notes.jsx';

/** Home page: this week's schedule, ready to mark and edit. */
export default function Dashboard() {
  const { data, error } = useLoad('/api/dashboard');
  const [printing, setPrinting] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const w = data.thisWeek;
  const ready = w && (w.slots > 0 || w.meetings > 0);
  const next = data.nextWeek && (data.nextWeek.slots > 0 || data.nextWeek.meetings > 0) ? data.nextWeek : null;
  // USER (Dec 2026): today's printing on the Dashboard; the whole week's printing stays on each week's Print button.
  const today = data.today >= data.thisWeekStart && data.today <= addDays(data.thisWeekStart, 5) ? dayOf(data.today) : null;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{longDate(data.today)}</div>
          <h1>This week · {weekRange(data.thisWeekStart)}</h1>
        </div>
        <div className="week-status">
          {ready && <span className={`badge big ${WEEK_STATUS[w.status].cls}`}>{WEEK_STATUS[w.status].label}</span>}
          {ready && today !== null && <button onClick={() => setPrinting(true)}><Icon name="print" size={18} /> Print today</button>}
          {next && <a className="btn" href={`#/weeks/${next.id}`}>Next week <Icon name="chevronRight" size={18} /></a>}
        </div>
      </div>

      {printing && (
        <Modal title={`Print today · ${DAYS[today]}`} onClose={() => setPrinting(false)}>
          <div className="print-today">
            <a className="btn" href={`#/print/${w.id}/mechanchos?days=${today}&from=dash`}><Icon name="print" size={18} /> Mechaneches pages</a>
            <a className="btn" href={`#/print/${w.id}/passes?days=${today}&sort=class&from=dash`}><Icon name="print" size={18} /> Student passes</a>
            <a className="btn" href={`#/print/${w.id}/board?changes=1&from=dash`}><Icon name="print" size={18} /> Weekly schedule (latest)</a>
          </div>
        </Modal>
      )}
      {data.keepAwakeLate && <div className="warn-box"><Icon name="alert" size={18} /> The vacation keep-awake hasn't run since {shortDate(data.keepAwakeLate)} – check cron-job.org</div>}
      {data.dataWarning && <a className="data-alert" href="#/data/backups"><Icon name="alert" size={18} /> Data check found a problem: {data.dataWarning} <span className="data-alert-fix">Fix it →</span></a>}
      {data.certEnding && <div className="warn-box"><Icon name="alert" size={18} /> The Supabase certificate ends {shortDate(data.certEnding)}, {data.certEnding.slice(0, 4)} – see "Every few years" on the office sheet</div>}
      {data.activeStudents === 0 && (
        <div className="warn-box"><Icon name="alert" size={18} /> The system is empty. Start by <a href="#/import">importing your Excel workbook</a>.</div>
      )}

      {w && !w.slots && w.meetings > 0 && <div className="warn-box"><Icon name="alert" size={18} /> This week's time slots aren't loaded yet. <a href={`#/weeks/${w.id}`}>Load the template</a></div>}
      <RemindersBox showEmpty withRequest title="Notes" defaults={{}}
        filter={n => !n.date || (n.date >= data.thisWeekStart && n.date <= addDays(data.thisWeekStart, 6))} />

      {ready ? <ThisWeek weekId={w.id} summary={w} /> : (
        <div className="card empty">
          <p style={{ fontSize: '1.1rem' }}>Not prepared yet.</p>
          <a className="btn primary big" href="#/weeks"><Icon name="calendar" size={18} /> Go to Weekly Scheduling</a>
        </div>
      )}
    </>
  );
}

function ThisWeek({ weekId, summary }) {
  const { data, reload } = useLoad(`/api/weeks/${weekId}`);
  const [meeting, setMeeting] = useState(null);
  if (!data) return <Loading />;
  const s = data.week;
  return (
    <>
      <ScheduleTab data={data} onMeeting={setMeeting} onChanged={reload} showFilters={false} editInTitle
        footLeft={data.prevWeek && <a className="btn" href={`#/weeks/${data.prevWeek.id}?tab=schedule`}><Icon name="chevronLeft" size={18} /> Last week</a>}
        footRight={data.nextWeekId && <a className="btn" href={`#/weeks/${data.nextWeekId}?tab=schedule`}>Next week <Icon name="chevronRight" size={18} /></a>} />
      {meeting && <StatusForm meeting={meeting} onClose={() => setMeeting(null)} onSaved={() => { setMeeting(null); reload(); }} />}
    </>
  );
}
