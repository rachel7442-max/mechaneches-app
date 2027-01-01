import React, { useState } from 'react';
import { todayIso, api, addDays, dayOf, shortDate, formatTime, STATUS, RS_REASONS, DAYS } from '../api.js';
const DAYS_SHORT = DAYS.map(d => d.slice(0, 3));
import { useLoad, ErrorBox, Loading, toast } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import { TrackerDate } from './Students.jsx';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Date presets -> [from, to] */
function presetRange(p, yearStart, withFuture) {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  const sunday = addDays(todayIso(), -dayOf(todayIso()));
  switch (p) {
    case 'week': return [sunday, addDays(sunday, 6)];
    case 'lastweek': return [addDays(sunday, -7), addDays(sunday, -1)];
    case 'month': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
    case 'lastmonth': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    case 'year': return [yearStart, withFuture ? addDays(addDays(yearStart, 365), -1) : todayIso()]; // Administration: also what is booked
    default: return null;
  }
}

export default function Reports() {
  const { data: years } = useLoad('/api/years');
  const { data: mechData } = useLoad('/api/mechanchos');
  const { data: stData } = useLoad('/api/students');
  const [kind, setKind] = useState('payroll');
  // each tab keeps its own dates (Administration starts on the whole school year)
  const [presets, setPresets] = useState({ payroll: 'month', meetings: 'month', admin: 'year' });
  const [customs, setCustoms] = useState({});
  const preset = presets[kind];
  const setPreset = v => setPresets(p => ({ ...p, [kind]: v }));
  const custom = customs[kind] || [addDays(todayIso(), -30), todayIso()];
  const setCustom = v => setCustoms(c => ({ ...c, [kind]: v }));
  const [mech, setMech] = useState('');
  const [student, setStudent] = useState('');
  const [status, setStatus] = useState('all');

  const t = new Date();
  const yearStart = years && years.currentStart !== '0000-01-01' ? years.currentStart : iso(new Date(t.getMonth() >= 7 ? t.getFullYear() : t.getFullYear() - 1, 7, 1));
  const [from, to] = presetRange(preset, yearStart, kind === 'admin') || custom;
  const qs = new URLSearchParams({ from, to, mechanechesId: mech, ...(kind === 'meetings' ? { status, studentId: student } : {}) });
  const url = `/api/reports/${kind}?${qs}`;

  return (
    <>
      <div className="page-head">
        <div><h1>Reports</h1></div>
        <div style={{ display: 'flex', gap: 10 }} className="no-print">
          <a className="btn" href={`/api/reports/${kind}.xlsx?${qs}`} download><Icon name="download" size={18} /> Excel</a>
          <button onClick={() => window.print()}><Icon name="print" size={18} /> Print</button>
        </div>
      </div>

      <div className="tabs no-print">
        <button className={kind === 'payroll' ? 'active' : ''} onClick={() => setKind('payroll')}>Payroll</button>
        <button className={kind === 'meetings' ? 'active' : ''} onClick={() => setKind('meetings')}>Attendance</button>
        <button className={kind === 'admin' ? 'active' : ''} onClick={() => setKind('admin')}>Administration</button>
      </div>

      <div className="toolbar no-print">
        <select value={preset} onChange={e => setPreset(e.target.value)} aria-label="Dates">
          <option value="week">This week</option><option value="lastweek">Last week</option>
          <option value="month">This month</option><option value="lastmonth">Last month</option>
          <option value="year">School year</option><option value="custom">Choose dates…</option>
        </select>
        {preset === 'custom' && <>
          <input type="date" value={custom[0]} onChange={e => setCustom([e.target.value, custom[1]])} style={{ width: 'auto' }} aria-label="From" />
          <input type="date" value={custom[1]} onChange={e => setCustom([custom[0], e.target.value])} style={{ width: 'auto' }} aria-label="To" />
        </>}
        <select value={mech} onChange={e => setMech(e.target.value)} aria-label="Mechaneches">
          <option value="">All Mechanchos</option>
          {(mechData?.mechanchos || []).map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </select>
        {kind === 'meetings' && <>
          <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Status">
            <option value="all">All</option><option value="completed">Completed</option>
            <option value="scheduled">Scheduled</option><option value="rs">RS</option>
          </select>
          <select value={student} onChange={e => setStudent(e.target.value)} aria-label="Student">
            <option value="">All girls</option>
            {(stData?.students || []).map(s => <option key={s.id} value={s.id}>{s.lastName}, {s.firstName}</option>)}
          </select>
        </>}
      </div>

      <div className="report-title">{TITLES[kind]} · {shortDate(from)} – {shortDate(to)}, {to.slice(0, 4)}</div>
      {kind === 'payroll' ? <Payroll url={url} /> : kind === 'admin' ? <Admin url={url} /> : <Meetings url={url} />}
    </>
  );
}

const TITLES = { payroll: 'Payroll', meetings: 'Attendance', admin: 'Administration' };

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// the reschedule breakdown under the number (reasons as counted by the server: { student_absent: n, … })
const WHY = { student_absent: 'girl absent', mechaneches_absent: 'Mechaneches absent', schedule_change: 'schedule change', teacher_overtime: 'teacher overtime', other: 'other' };

/** The counts of one table, big and on top of it (USER, Jan 2027: "important information - bigger, easier to read"). */
function AdminStats({ items }) {
  return (
    <div className="admin-stats">
      {items.filter(Boolean).map(([n, label, sub]) => (
        <div key={label} className="admin-stat"><span className="admin-n">{n}</span><span className="admin-l">{label}</span>{sub && <span className="admin-sub">{sub}</span>}</div>
      ))}
    </div>
  );
}
const rsStat = c => [c.rs, c.rs === 1 ? 'reschedule' : 'reschedules', Object.entries(c.reasons || {}).map(([k, n]) => `${n} ${WHY[k] || k}`).join(' · ')];

/** Administration: per Mechaneches, her girls with all their meetings, then other girls she met; the counts above each table. */
function Admin({ url }) {
  const { data, error } = useLoad(url);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  if (!data.people.length) return <div className="card empty">No Mechanchos.</div>;
  return data.people.map(p => {
    const s = p.ownSummary, o = p.otherSummary;
    return (
      <div className="card tight payroll-card admin-card" key={p.id}>
        <div className="payroll-head">
          <span className="payroll-name">{p.name}</span>
          <span>{plural(p.total.completed, 'meeting')} held{p.total.booked ? ` · ${p.total.booked} booked` : ''}</span>
        </div>
        <AdminStats items={[
          [s.girls, s.girls === 1 ? 'girl' : 'girls'],
          [s.completed, 'meetings held'],
          [s.average, 'average per girl'],
          [s.neverMet, 'never met'],
          s.withOthers > 0 && [s.withOthers, 'with another Mechaneches'],
          s.unmarked > 0 && [s.unmarked, 'not marked'],
          s.booked > 0 && [s.booked, 'booked'],
          rsStat(s),
        ]} />
        <table className="admin-table">
          <thead><tr><th>Her girls</th><th>Class</th><th>Held</th><th>Meetings</th></tr></thead>
          <tbody>{p.girls.map(g => (
            <tr key={g.id} className={g.before ? 'admin-earlier' : ''}>
              <td className="nowrap">{g.name}{g.before && <div className="muted small-text">Earlier semester{g.nowWith ? ` · now ${g.nowWith}` : ''}</div>}</td>
              <td>{g.className}</td><td>{g.completed}</td>
              <td><div className="tr-dates">
                {g.old.map(m => <OldDate key={m.id} m={m} />)}
                {g.old.length > 0 && <span className="old-split" title="Before: earlier semester · after: this Mechaneches" />}
                {g.meetings.map(m => <TrackerDate key={m.id} m={m} today={data.today} />)}
              </div></td></tr>
          ))}</tbody>
        </table>
        {!p.girls.length && <div className="empty">No girls.</div>}
        {p.others.length > 0 && <>
          <AdminStats items={[
            [o.girls, o.girls === 1 ? 'other girl' : 'other girls'],
            [o.completed, 'meetings held'],
            o.requested > 0 && [o.requested, 'requested'],
            o.unmarked > 0 && [o.unmarked, 'not marked'],
            o.booked > 0 && [o.booked, 'booked'],
            rsStat(o),
          ]} />
          <table className="admin-table">
            <thead><tr><th>Other girls</th><th>Class</th><th>Requested</th><th>Meetings</th></tr></thead>
            <tbody>{p.others.map(g => (
              <tr key={g.id ?? g.name}><td className="nowrap">{g.name}</td><td>{g.className}</td>
                <td className="nowrap">{g.requestedBy ? `By ${g.requestedBy}` : <span className="muted">–</span>}</td>
                <td><div className="tr-dates">{g.meetings.map(m => <TrackerDate key={m.id} m={m} today={data.today} />)}</div></td></tr>
            ))}</tbody>
          </table>
        </>}
      </div>
    );
  });
}

/** A meeting from an earlier semester (she belonged to another Mechaneches then): grey, with who met her. */
function OldDate({ m }) {
  const rs = m.status === 'rs' || m.status === 'rsa';
  const what = m.status === 'completed' ? 'happened' : rs ? "didn't happen" : 'not marked';
  return <span className={`td td-old${rs ? ' td-old-rs' : ''}`} title={`Earlier semester · with ${m.otherName || '?'} · ${what}`}>{shortDate(m.date)} <span className="td-who">{m.other}</span></span>;
}

const dur = n => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);

function Payroll({ url }) {
  const { data, error } = useLoad(url);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  if (!data.people.length) return <div className="card empty">No meetings in these dates.</div>;
  return (
    <>
      {data.people.map(p => (
        <div className="card tight payroll-card" key={p.id ?? p.name}>
          <div className="payroll-head">
            <span className="payroll-name">{p.name}</span>
            <span>{dur(p.minutes)} · came {p.daysWorked} day{p.daysWorked === 1 ? '' : 's'}{p.daysAbsent ? <span className="pay-absent"> · didn't come {p.daysAbsent} day{p.daysAbsent === 1 ? '' : 's'}</span> : null}{p.daysNoTimes ? <span className="muted"> · hours unknown {p.daysNoTimes} day{p.daysNoTimes === 1 ? '' : 's'}</span> : null}</span>
          </div>
          <table className="payroll-table">
            <thead><tr><th>Date</th><th>Time</th><th>Total</th><th>Meetings</th></tr></thead>
            <tbody>{p.days.map(d => (
              <tr key={d.date} className={d.absent ? 'pay-absent-row' : ''}>
                <td className="nowrap">{DAYS_SHORT[dayOf(d.date)]} {shortDate(d.date)}</td>
                <td className="nowrap">{d.start ? `${formatTime(d.start)} – ${formatTime(d.end)}` : ''}</td>
                <td className="nowrap">{d.absent ? <span className="pay-absent">Didn't come</span> : d.noTimes ? <span className="muted" title="These meetings have no time (imported from Excel)">Hours unknown</span> : dur(d.minutes)}</td>
                <td>{d.meetings.map(m => <PayMeeting key={`${m.id}:${m.note || ''}`} m={m} />)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
      <div className="report-total payroll-total">Total {dur(data.totalMinutes)}</div>
    </>
  );
}

/** One meeting in a payroll day: time, girl, what happened, and an explanation box (saved when you leave the box). */
function PayMeeting({ m }) {
  const [note, setNote] = useState(m.note || '');
  const [saved, setSaved] = useState(m.note || '');
  const saveNote = async () => {
    if (note.trim() === saved) return;
    try { await api.put(`/api/meetings/${m.id}/payroll-note`, { note }); setSaved(note.trim()); toast('Saved'); }
    catch (e) { alert(e.message); }
  };
  const rs = m.status === 'rs' || m.status === 'rsa';
  return (
    <div className="pay-meeting">
      <span className="pay-time">{formatTime(m.time)}</span>
      <span className="pay-girl">{m.studentName}</span>
      <span className="pay-status">
        {m.herFault ? <span className="pay-absent">Mechaneches absent</span>
          : rs ? <span className="muted">RS – {RS_REASONS[m.rsReason] || 'other'}</span>
          : m.status === 'scheduled' ? <span className="pay-unmarked">not marked</span> : <span className="muted">✓</span>}
      </span>
      <input className="pay-note no-print" value={note} placeholder="Explanation…" onChange={e => setNote(e.target.value)}
        onBlur={saveNote} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }} aria-label={`Explanation for ${m.studentName}`} />
      {saved && <span className="pay-note-print">{saved}</span>}
    </div>
  );
}

function Meetings({ url }) {
  const { data, error } = useLoad(url);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="card tight">
      <div className="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Time</th><th>Period</th><th>Name</th><th>Class</th><th>Status</th></tr></thead>
          <tbody>{data.meetings.map(m => (
            <tr key={m.id}>
              <td>{shortDate(m.date)}</td><td>{formatTime(m.time)}</td><td>{m.period}</td><td>{m.studentName}</td><td>{m.className}</td>
              <td><span className={`badge ${STATUS[m.status]?.cls || ''}`}>{STATUS[m.status]?.label || m.status}</span>
                {(m.status === 'rs' || m.status === 'rsa') && m.rsReason && <span className="muted small-text"> {RS_REASONS[m.rsReason]}</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {!data.meetings.length && <div className="empty">No meetings in these dates.</div>}
      {data.meetings.length > 0 && <div className="muted small-text" style={{ padding: '8px 16px' }}>{data.meetings.length} meetings</div>}
    </div>
  );
}
