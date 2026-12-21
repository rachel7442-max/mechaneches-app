import React, { useState } from 'react';
import { api, DAYS, SCHOOL_DAYS, addDays, dayOf, longDate, weekRange, WEEK_STATUS } from '../api.js';
import { useLoad, Modal, ErrorBox, Loading, useSaver, toast } from '../components/ui.jsx';
import Week from './Week.jsx';
import Icon from '../components/Icon.jsx';

export default function Weeks({ sub }) {
  if (sub) return <Week id={sub} />;
  return <WeekList />;
}

function WeekList() {
  const { data, error } = useLoad('/api/weeks');
  const [opening, setOpening] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Weekly Scheduling</h1>
        </div>
        <button className="primary big" onClick={() => setOpening(true)}>+ Prepare a new week</button>
      </div>


      <div className="card tight">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Week</th><th>Status</th><th>Completed</th><th>RS</th><th>Not marked yet</th><th></th></tr></thead>
            <tbody>
              {[...data.weeks].sort((a, b) => b.weekStart.localeCompare(a.weekStart)).map(w => (
                <tr key={w.id} className="clickable" onClick={() => { window.location.hash = `#/weeks/${w.id}`; }}>
                  <td><strong>{weekRange(w.weekStart)}</strong>
                    {w.weekStart <= data.today && data.today <= addDays(w.weekStart, 6) && <> <span className="badge blue">this week</span></>}
                    {w.source === 'import' && <div className="muted small-text">from the Excel history{w.title ? ` (${w.title})` : ''}</div>}</td>
                  <td><span className={`badge ${WEEK_STATUS[w.status].cls}`}>{WEEK_STATUS[w.status].label}</span></td>
                  <td>{w.completed}</td>
                  <td>{w.rs || ''}</td>
                  <td>{w.scheduled && w.weekStart < data.today ? <span className="badge amber">{w.scheduled}</span> : w.scheduled || ''}</td>
                  <td className="actions-cell">{w.meetings > 0 && <a className="btn small" href={`#/weeks/${w.id}?tab=publish`} onClick={e => e.stopPropagation()}><Icon name="print" size={16} /> Print</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.weeks.length && <div className="empty">No weeks yet. Click "Prepare a new week" to start.</div>}
        </div>
      </div>

      {opening && <OpenWeekForm data={data} onClose={() => setOpening(false)} />}
    </>
  );
}

function OpenWeekForm({ data, onClose }) {
  const regular = data.templates.find(t => t.id === data.defaultTemplateId) || data.templates[0]; // the one in use
  const [weekStart, setWeekStart] = useState(data.suggestedStart);
  const [templateId, setTemplateId] = useState(regular ? String(regular.id) : '');
  const [dayTemplates, setDayTemplates] = useState({});
  const [showDays, setShowDays] = useState(false);
  const { busy, error, setError, save } = useSaver();

  const sunday = weekStart ? addDays(weekStart, -dayOf(weekStart)) : '';
  const existing = data.weeks.find(w => w.weekStart === sunday);

  const submit = async () => {
    if (!sunday) { setError('Please choose the week.'); return; }
    if (!templateId) { setError('Please choose a template.'); return; }
    try {
      const res = await save(async () => {
        try { return await api.post('/api/weeks', { weekStart: sunday, templateId: Number(templateId), dayTemplates }); }
        catch (e) { if (e.data?.weekId) return { weekId: e.data.weekId, alreadyOpen: true }; throw e; }
      });
      if (res) {
        toast(res.alreadyOpen ? 'This week was already open' : 'The week is ready');
        window.location.hash = `#/weeks/${res.weekId}`;
      }
    } catch { /* shown by useSaver */ }
  };

  if (!data.templates.length) {
    return (
      <Modal title="Prepare a new week" onClose={onClose}>
        <p>There is no weekly template yet. Create one on the <a href="#/templates" onClick={onClose}>Weekly Template</a> page, or import your Excel workbook first.</p>
      </Modal>
    );
  }

  return (
    <Modal title="Prepare a new week" onClose={onClose}
      footer={<div className="right">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy} onClick={submit}>{existing?.slots ? 'Go to this week' : 'Prepare the week'}</button>
      </div>}>
      <ErrorBox error={error} />
      <div className="field"><label>Which week? (choose any day in the week)
        <input type="date" value={weekStart} onChange={e => setWeekStart(e.target.value)} />
      </label>
        {sunday && <div className="hint">Week of <strong>{longDate(sunday)}</strong> to {longDate(addDays(sunday, 4))}</div>}
      </div>
      {existing?.slots > 0 && <div className="warn-box">This week is already prepared. Click "Go to this week" to open it.</div>}
      {existing && !existing.slots && existing.meetings > 0 && (
        <div className="warn-box">This week already has {existing.meetings} meetings from the Excel history. The template will be loaded and they will be placed in the matching slots.</div>
      )}
      {!existing?.slots && (
        <>
          <div className="field"><label>Start from template
            <select value={templateId} onChange={e => setTemplateId(e.target.value)}>
              {data.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label></div>
          {data.templates.length > 1 && (
            <>
              <label className="check"><input type="checkbox" checked={showDays} onChange={e => { setShowDays(e.target.checked); if (!e.target.checked) setDayTemplates({}); }} />
                One or more days use a different template (e.g. Rosh Chodesh)</label>
              {showDays && (
                <div className="day-templates">
                  {SCHOOL_DAYS.map((d, i) => (
                    <label key={d}><span>{d} {sunday && <span className="muted small-text">{addDays(sunday, i).slice(5).replace('-', '/')}</span>}</span>
                      <select value={dayTemplates[i] || ''} onChange={e => setDayTemplates(t => ({ ...t, [i]: e.target.value ? Number(e.target.value) : undefined }))}>
                        <option value="">Same as above</option>
                        {data.templates.filter(t => String(t.id) !== templateId).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
