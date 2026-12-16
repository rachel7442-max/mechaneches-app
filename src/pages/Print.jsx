// Stage 4: printable documents (own page, no sidebar). Route: #/print/<weekId>/<board|passes|mechanchos>?options
import React, { useLayoutEffect, useRef, useState } from 'react';
import { api, DAYS, SCHOOL_DAYS, addDays, dayOf, shortTime, formatTime, weekRange, longDate, sheetDayLabel, formatDateTime, RS_REASONS } from '../api.js';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import SheetGrid, { groupRows } from '../components/SheetGrid.jsx';
import Icon from '../components/Icon.jsx';

const PAPER = { A4: { w: 210, h: 297 }, Letter: { w: 215.9, h: 279.4 } };
const ACTIVE = m => m.status !== 'rs' && m.status !== 'rsa';
const MON = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
/** '2026-11-15' -> 'Nov. 15' (as on the Word passes) */
const passDate = s => `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}`;

function hashOptions() {
  return new URLSearchParams(window.location.hash.split('?')[1] || '');
}

const TITLES = { board: 'Notice board', passes: 'Student passes', mechanchos: 'Mechaneches pages' };

export default function PrintPage({ weekId, doc }) {
  const { data, error } = useLoad(`/api/weeks/${weekId}/print-data`);
  const opts = hashOptions();
  const [paper, setPaper] = useState(() => { try { return localStorage.getItem('paper') || 'A4'; } catch { return 'A4'; } });
  const choosePaper = p => { setPaper(p); try { localStorage.setItem('paper', p); } catch { /* ignore */ } };

  if (error) return <div className="print-shell"><ErrorBox error={error} /></div>;
  if (!data) return <div className="print-shell"><Loading /></div>;

  const landscape = doc === 'board';
  const margins = doc === 'passes' ? '0' : doc === 'board' ? '8mm' : '10mm';
  return (
    <div className="print-shell">
      <style>{`@page { size: ${paper === 'A4' ? 'A4' : 'letter'} ${landscape ? 'landscape' : 'portrait'}; margin: ${margins}; }`}</style>
      <div className="print-toolbar no-print">
        <a className="btn" href={`#/weeks/${weekId}?tab=publish`}><Icon name="arrowLeft" size={18} /> Back</a>
        <div className="print-title">
          <strong>{TITLES[doc]}</strong>
          <span className="muted"> · week of {weekRange(data.week.weekStart)}</span>
        </div>
        <label className="check small-text">Paper:
          <select value={paper} onChange={e => choosePaper(e.target.value)} style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
            <option value="A4">A4</option><option value="Letter">Letter</option>
          </select>
        </label>
        <button className="primary" onClick={() => {
          window.print();
          // Printing the notice board = this is what is posted. Remember it, so later changes can be highlighted.
          if (doc === 'board') api.post(`/api/weeks/${weekId}/publish`).catch(() => {});
        }}><Icon name="print" size={18} /> Print / Save as PDF</button>
      </div>
      
      {doc === 'board' && <Board data={data} opts={opts} paper={paper} />}
      {doc === 'passes' && <Passes data={data} opts={opts} paper={paper} />}
      {doc === 'mechanchos' && <MechSchedules data={data} opts={opts} paper={paper} />}
    </div>
  );
}

// ---------- notice-board schedule (Day -> Mechaneches -> time) ----------

function Board({ data, opts, paper }) {
  const { week, meetings, changes } = data;
  const showChanges = opts.get('changes') === '1' && changes && changes.count > 0;
  const showStatus = opts.get('status') === '1';
  const added = new Set(showChanges ? changes.added : []);
  const changed = showChanges ? changes.changed : {};

  const items = [
    ...meetings.filter(m => ACTIVE(m) || showStatus).map(m => ({ key: `m${m.id}`, day: dayOf(m.date), time: m.time, mech: m.mechanechesName, m })),
    ...(showChanges && !showStatus ? changes.cancelled.map(c => ({ key: `c${c.id}`, day: dayOf(c.date), time: c.time, mech: c.mech, cancelled: c })) : []),
  ];
  const days = SCHOOL_DAYS.map((_, d) => ({ d, items: items.filter(x => x.day === d) })); // USER: always the full week
  const size = PAPER[paper];

  return (
    <div className="paper landscape" style={{ width: `${size.h}mm` }}>
      <SheetGrid emptyText="No meetings today" title="Mechaneches Meetings Schedule"
        subtitle={showChanges ? `Week of ${weekRange(week.weekStart)} · UPDATED ${formatDateTime(new Date().toISOString())}` : `Week of ${weekRange(week.weekStart)}`}
        columns={showStatus ? ['Time', 'Student', 'Teacher', 'Status'] : ['Time', 'Student', 'Teacher']}
        days={days.map(day => ({
          key: day.d, label: sheetDayLabel(addDays(week.weekStart, day.d)),
          rows: groupRows(day.items, x => x.mech, x => x.time, x => x.mech).map(({ item: x, groupStart }) => {
            if (x.cancelled) {
              const c = x.cancelled;
              return {
                key: x.key, groupStart, className: 'pub-cancelled',
                cells: [shortTime(c.time), <>{c.studentName} <span className="pub-tag">CANCELLED</span>
                  {c.movedTo && <span className="pub-moved"> → {DAYS[dayOf(c.movedTo.date)]} {shortTime(c.movedTo.time)}</span>}</>, c.mech],
              };
            }
            const m = x.m;
            const isNew = added.has(m.id), old = changed[m.id];
            return {
              key: x.key, groupStart, className: isNew || old ? 'pub-highlight' : (!ACTIVE(m) ? 'pub-cancelled' : ''),
              cells: [
                shortTime(m.time),
                <>{m.studentName}{isNew && <span className="pub-tag">NEW</span>}{old && <span className="pub-tag" title={`Was ${DAYS[dayOf(old.date)]} ${shortTime(old.time)}`}>CHANGED</span>}</>,
                m.mechanechesName,
                ...(showStatus ? [m.status === 'completed' ? '✓ Met' : m.status === 'scheduled' ? '' : `RS${m.rsReason ? ` – ${RS_REASONS[m.rsReason]}` : ''}`] : []),
              ],
            };
          }),
        }))}
      />
      {showChanges && <p className="pub-legend"><span className="pub-swatch" /> Highlighted = new or changed since the schedule was first posted. Crossed out = cancelled.</p>}
    </div>
  );
}

// ---------- student passes (like the Word mail-merge: Date / Class / Dear ... ) ----------

function Passes({ data, opts, paper }) {
  const { meetings, changes } = data;
  const perPage = opts.get('per') === '8' ? 8 : 10;   // 10 = the school's Word file (user: no 8-per-page choice)
  const days = (opts.get('days') || '').split(',').filter(Boolean).map(Number);
  const onlyChanged = opts.get('only') === 'changed' && changes;
  const changedIds = new Set(onlyChanged ? [...changes.added, ...Object.keys(changes.changed).map(Number)] : []);

  let list = meetings.filter(ACTIVE)
    .filter(m => !days.length || days.includes(dayOf(m.date)))
    .filter(m => !onlyChanged || changedIds.has(m.id));
  list = opts.get('sort') === 'time'
    ? list.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.mechanechesName.localeCompare(b.mechanechesName))
    : list.sort((a, b) => a.date.localeCompare(b.date) || (a.className || '').localeCompare(b.className || '') || a.time.localeCompare(b.time));

  const pages = [];
  for (let i = 0; i < list.length; i += perPage) pages.push(list.slice(i, i + perPage));
  const size = PAPER[paper];
  const rows = perPage / 2;
  const ref = useRef(null);
  // Safety net: if a pass's text does not fit (very long name or room), shrink that pass's text until it fits.
  useLayoutEffect(() => {
    for (const el of ref.current?.querySelectorAll('.pass') || []) {
      el.style.fontSize = '';
      let size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollHeight > el.clientHeight + 1 && size > 8) { size -= 0.5; el.style.fontSize = `${size}px`; }
    }
  });

  if (!list.length) return <div className="paper empty">There are no passes to print with these choices.</div>;
  return (
    <div ref={ref}>
      <p className="print-hint no-print">{list.length} pass{list.length === 1 ? '' : 'es'} on {pages.length} page{pages.length === 1 ? '' : 's'} ({perPage} per page). Cut along the dotted lines.</p>
      {pages.map((page, pi) => (
        <div key={pi} className="paper pass-page" style={{ width: `${size.w}mm`, height: `${size.h}mm`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
          {page.map(m => (
            <div key={m.id} className={`pass pass-${perPage}`}>
              <div className="pass-top"><span>Date: {passDate(m.date)}</span><strong>{m.className}</strong></div>
              <p>Dear <span className="pass-name">{m.studentName}</span>,</p>
              <p>You have a meeting with {m.mechanechesName} in {m.roomName || 'the office'} at {shortTime(m.time)}.</p>
              <p>Please show the pass to the teacher as you leave the classroom.</p>
              <p>(If the door is closed please knock.)</p>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------- one page per Mechaneches: times, girls, classes, rooms, tick box, comments ----------

function MechSchedules({ data, opts, paper }) {
  const { week, meetings } = data;
  const showStatus = opts.get('status') === '1';
  const only = (opts.get('mech') || '').split(',').filter(Boolean).map(Number);
  const list = meetings.filter(m => ACTIVE(m) || showStatus);
  const ids = [...new Set(list.map(m => m.mechanechesId))]
    .filter(id => !only.length || only.includes(id));
  const people = ids.map(id => {
    const mine = list.filter(m => m.mechanechesId === id).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    return { id, name: mine[0]?.mechanechesName || '', meetings: mine };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const size = PAPER[paper];

  if (!people.length) return <div className="paper empty">No meetings to print.</div>;
  return people.map(p => {
    const days = [...new Set(p.meetings.map(m => m.date))];
    return (
      <div key={p.id} className="paper mech-page" style={{ width: `${size.w}mm`, minHeight: `${size.h}mm` }}>
        <div className="mech-head">
          <div><div className="mech-name">{p.name}</div><div className="muted">Mechaneches Meetings · week of {weekRange(week.weekStart)}</div></div>
          <div className="mech-count">{p.meetings.filter(ACTIVE).length} meeting{p.meetings.filter(ACTIVE).length === 1 ? '' : 's'}</div>
        </div>
        {days.map(d => (
          <div key={d} className="mech-day">
            <h3>{longDate(d)}</h3>
            <table className="mech-table">
              <thead><tr><th style={{ width: '11%' }}>Time</th><th style={{ width: '27%' }}>Student</th><th style={{ width: '8%' }}>Class</th><th style={{ width: '17%' }}>Room</th><th style={{ width: '7%' }}>Met</th><th>Comments</th></tr></thead>
              <tbody>{p.meetings.filter(m => m.date === d).map(m => (
                <tr key={m.id} className={ACTIVE(m) ? '' : 'mech-rs'}>
                  <td className="mech-time">{formatTime(m.time)}</td>
                  <td><strong>{m.studentName}</strong>
                    {m.isRequest ? <div className="mech-note">Requested · her Mechaneches: {m.assignedMechanechesDisplayName || '—'}</div> : null}</td>
                  <td>{m.className}</td>
                  <td>{m.roomName}</td>
                  <td className="mech-box-cell">
                    {showStatus && m.status === 'completed' ? <span className="mech-box checked">✓</span>
                      : showStatus && !ACTIVE(m) ? <span className="mech-rs-tag">RS</span>
                        : <span className="mech-box" />}
                  </td>
                  <td className="mech-comment">{showStatus && !ACTIVE(m) && m.rsReason ? RS_REASONS[m.rsReason] + (m.rsNote ? `: ${m.rsNote}` : '') : ''}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ))}
        <div className="mech-notes">
          <div className="mech-notes-title">Comments, requests and updates for the office:</div>
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="mech-line" />)}
        </div>
      </div>
    );
  });
}
