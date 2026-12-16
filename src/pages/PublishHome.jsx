import React from 'react';
import { addDays, weekRange, WEEK_STATUS } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

/** Sidebar "Print": pick a week, then go to its Print step. */
export default function PublishHome() {
  const { data, error } = useLoad('/api/weeks');
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const weeks = data.weeks.filter(w => w.slots > 0 || w.meetings > 0);
  const isThis = w => w.weekStart <= data.today && data.today <= addDays(w.weekStart, 6);
  const isNext = w => w.weekStart > data.today && w.weekStart <= addDays(data.today, 7);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Print</h1>
        </div>
      </div>
      {!weeks.length && <div className="card empty">No weeks yet. Prepare a week under <a href="#/weeks">Weekly Scheduling</a> first.</div>}
      <div className="publish-weeks">
        {weeks.map(w => (
          <a key={w.id} className={`card publish-week${isThis(w) || isNext(w) ? ' highlight' : ''}`} href={`#/weeks/${w.id}?tab=publish`}>
            <div>
              <div className="eyebrow">{isThis(w) ? 'This week' : isNext(w) ? 'Next week' : ' '}</div>
              <h3>{weekRange(w.weekStart)}</h3>
              <div className="muted small-text">{w.meetings} meetings <span className={`badge ${WEEK_STATUS[w.status].cls}`}>{WEEK_STATUS[w.status].label}</span></div>
            </div>
            <span className="btn primary small"><Icon name="print" size={16} /> Print</span>
          </a>
        ))}
      </div>
    </>
  );
}
