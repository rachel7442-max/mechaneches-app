import React, { useState } from 'react';
import { weekRange, longDate, shortDate, WEEK_STATUS, addDays } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { ScheduleTab, StatusForm } from './Week.jsx';
import { RemindersBox } from '../components/Notes.jsx';

/** Home page: this week's schedule, ready to mark and edit. */
export default function Dashboard() {
  const { data, error } = useLoad('/api/dashboard');
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const w = data.thisWeek;
  const ready = w && (w.slots > 0 || w.meetings > 0);
  const next = data.nextWeek && (data.nextWeek.slots > 0 || data.nextWeek.meetings > 0) ? data.nextWeek : null;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{longDate(data.today)}</div>
          <h1>This week · {weekRange(data.thisWeekStart)}</h1>
        </div>
        <div className="week-status">
          {ready && <span className={`badge big ${WEEK_STATUS[w.status].cls}`}>{WEEK_STATUS[w.status].label}</span>}
          {ready && <a className="btn" href={`#/weeks/${w.id}?tab=publish`}><Icon name="print" size={18} /> Print</a>}
          {next
            ? <a className="btn" href={`#/weeks/${next.id}`}>Next week <Icon name="chevronRight" size={18} /></a>
            : <a className="btn" href="#/weeks">Prepare next week <Icon name="chevronRight" size={18} /></a>}
        </div>
      </div>

      {data.keepAwakeLate && <div className="warn-box"><Icon name="alert" size={18} /> The vacation keep-awake hasn't run since {shortDate(data.keepAwakeLate)} – check cron-job.org</div>}
      {data.activeStudents === 0 && (
        <div className="warn-box"><Icon name="alert" size={18} /> The system is empty. Start by <a href="#/import">importing your Excel workbook</a>.</div>
      )}

      <RemindersBox showEmpty title="Notes" defaults={{}}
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
      <ScheduleTab data={data} onMeeting={setMeeting} onChanged={reload} showPublishLink={false} showFilters={false} />
      {meeting && <StatusForm meeting={meeting} onClose={() => setMeeting(null)} onSaved={() => { setMeeting(null); reload(); }} />}
    </>
  );
}
