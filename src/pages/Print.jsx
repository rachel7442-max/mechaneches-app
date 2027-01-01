// Stage 4: printable documents (own page, no sidebar). Route: #/print/<weekId>/<board|passes|mechanchos>?options
import React, { useLayoutEffect, useRef, useState } from 'react';
import { api, DAYS, SCHOOL_DAYS, OPTIONAL_DAYS, addDays, dayOf, shortTime, formatTime, weekRange, longDate, sheetDayLabel, formatDateTime, RS_REASONS } from '../api.js';
import { useLoad, ErrorBox, Loading, ConfirmDialog, toast } from '../components/ui.jsx';
import SheetGrid, { groupRows } from '../components/SheetGrid.jsx';
import Icon from '../components/Icon.jsx';
import SchoolLogo from '../components/SchoolLogo.jsx';

export const PAPER = { A4: { w: 210, h: 297 }, B4: { w: 250, h: 353 }, Letter: { w: 215.9, h: 279.4 } };
// USER (Dec 2026): the weekly schedule (board) can also be printed on B4; it keeps its own paper choice.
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
  const paperKey = doc === 'board' ? 'paper-board' : 'paper';
  const [stored, setPaper] = useState(() => { try { return localStorage.getItem(paperKey) || 'A4'; } catch { return 'A4'; } });
  const paper = PAPER[stored] && (doc === 'board' || stored !== 'B4') ? stored : 'A4';
  const choosePaper = p => { setPaper(p); try { localStorage.setItem(paperKey, p); } catch { /* ignore */ } };
  const [askPosted, setAskPosted] = useState(false);
  const posted = async () => {
    setAskPosted(false);
    try { await api.post(`/api/weeks/${weekId}/publish`); toast('Saved as printed'); }
    catch (e) { toast(`Not saved: ${e.message}`); }
  };

  if (error) return <div className="print-shell"><ErrorBox error={error} /></div>;
  if (!data) return <div className="print-shell"><Loading /></div>;

  const landscape = doc === 'board';
  const margins = doc === 'passes' ? '0' : doc === 'board' ? '8mm' : '10mm';
  return (
    <div className="print-shell">
      <style>{`@page { size: ${paper === 'Letter' ? 'letter' : paper} ${landscape ? 'landscape' : 'portrait'}; margin: ${margins}; }`}</style>
      <div className="print-toolbar no-print">
        <a className="btn" href={opts.get('from') === 'dash' ? '#/dashboard' : `#/weeks/${weekId}?tab=publish`}><Icon name="arrowLeft" size={18} /> Back</a>
        <div className="print-title">
          <strong>{TITLES[doc]}</strong>
          <span className="muted"> · week of {weekRange(data.week.weekStart)}</span>
        </div>
        <label className="check small-text">Paper:
          <select value={paper} onChange={e => choosePaper(e.target.value)} style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
            <option value="A4">A4</option>{doc === 'board' && <option value="B4">B4</option>}<option value="Letter">Letter</option>
          </select>
        </label>
        <button className="primary" onClick={() => {
          window.print();
          // The notice board that is POSTED is remembered, so later changes can be highlighted. The print window can't
          // tell us whether it was printed or cancelled, so ask (a cancelled print must not mark the week Printed).
          if (doc === 'board') setAskPosted(true);
        }}><Icon name="print" size={18} /> Print / Save as PDF</button>
      </div>
      
      {askPosted && <ConfirmDialog title="Printed?" text="Did you print it (to put it up)?" okLabel="Yes, printed" cancelLabel="No"
        danger={false} onOk={posted} onCancel={() => setAskPosted(false)} />}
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
  // USER: the full week, but Thursday and Friday only if they have meetings (Dec 2026).
  const days = SCHOOL_DAYS.map((_, d) => ({ d, items: items.filter(x => x.day === d) })).filter(x => !OPTIONAL_DAYS.includes(x.d) || x.items.length);
  const size = PAPER[paper];

  return (
    <div className="paper landscape board-paper" style={{ width: `${size.h}mm` }}>
      <SchoolLogo kind="print" className="print-logo board-logo" />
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
              <div className="pass-top"><span>Date: {passDate(m.date)}</span><SchoolLogo kind="print" className="pass-logo" /><strong>{m.className}</strong></div>
              <p>Dear <span className="pass-name">{m.studentName}</span>,</p>
              <p>You have a meeting with {m.mechanechesName} in {m.roomName || 'the office'}{m.time ? ` at ${shortTime(m.time)}` : ''}.</p>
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
  const days = (opts.get('days') || '').split(',').filter(Boolean).map(Number); // e.g. only today (Dashboard → Print today)
  const list = meetings.filter(m => ACTIVE(m) || showStatus).filter(m => !days.length || days.includes(dayOf(m.date)));
  const ids = [...new Set(list.map(m => m.mechanechesId))]
    .filter(id => !only.length || only.includes(id));
  // USER (Dec 2026): one page per Mechaneches PER DAY (the office hands them out day by day): by day, then name.
  const pages = [];
  for (const id of ids) {
    const mine = list.filter(m => m.mechanechesId === id).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    for (const d of [...new Set(mine.map(m => m.date))]) {
      pages.push({ key: `${id}-${d}`, name: mine[0]?.mechanechesName || '', date: d, meetings: mine.filter(m => m.date === d) });
    }
  }
  pages.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const size = PAPER[paper];

  if (!pages.length) return <div className="paper empty">No meetings to print.</div>;
  return pages.map(p => {
    const n = p.meetings.filter(ACTIVE).length;
    return (
      <div key={p.key} className="paper mech-page" style={{ width: `${size.w}mm`, minHeight: `${size.h}mm` }}>
        <SchoolLogo kind="print" className="print-logo" />
        <div className="mech-head">
          <div><div className="mech-name">{p.name}</div><div className="muted">Mechaneches Meetings · {longDate(p.date)}</div></div>
          <div className="mech-count">{n} meeting{n === 1 ? '' : 's'}</div>
        </div>
        <div className="mech-day">
          <table className="mech-table">
            <thead><tr><th style={{ width: '11%' }}>Time</th><th style={{ width: '27%' }}>Student</th><th style={{ width: '8%' }}>Class</th><th style={{ width: '17%' }}>Room</th><th style={{ width: '7%' }}>Met</th><th>Comments</th></tr></thead>
            <tbody>{p.meetings.map(m => (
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
        <div className="mech-notes">
          <div className="mech-notes-title">Comments, requests and updates for the office:</div>
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="mech-line" />)}
        </div>
      </div>
    );
  });
}

// ---------- girls' pages: one page per girl (name, class, Mechaneches, photo, table for meeting notes) ----------
// Route: #/print/girls?sort=name|mech&mech=<id>. Handed out at the start of the year / semester.

const GIRL_ROWS = 10;

export function GirlSheets() {
  const opts = hashOptions();
  const one = opts.get('id') || '';   // one girl (from her record)
  const { data, error } = useLoad(one ? `/api/photos/sheets?id=${encodeURIComponent(one)}` : '/api/photos/sheets');
  const { data: mechData } = useLoad(one ? null : '/api/mechanchos');
  const [paper, setPaper] = useState(() => { try { return localStorage.getItem('paper') || 'A4'; } catch { return 'A4'; } });
  const choosePaper = p => { setPaper(p); try { localStorage.setItem('paper', p); } catch { /* ignore */ } };
  const sort = opts.get('sort') === 'mech' ? 'mech' : 'name';
  const mech = opts.get('mech') || '';
  const setOpt = (k, v) => { const o = hashOptions(); if (v) o.set(k, v); else o.delete(k); window.location.hash = `#/print/girls?${o}`; };

  if (error) return <div className="print-shell"><ErrorBox error={error} /></div>;
  if (!data) return <div className="print-shell"><Loading /></div>;

  let girls = data.girls.filter(g => (one ? String(g.id) === one : !mech || String(g.mechanechesId) === mech));
  if (sort === 'mech') girls = [...girls].sort((a, b) => (a.mechanechesName || '~').localeCompare(b.mechanechesName || '~') || a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  const mechs = (mechData?.mechanchos || []).filter(m => data.girls.some(g => g.mechanechesId === m.id));

  return (
    <div className="print-shell">
      <style>{`@page { size: ${paper === 'A4' ? 'A4' : 'letter'} portrait; margin: 0; }`}</style>
      <div className="print-toolbar no-print">
        {one ? <button onClick={() => window.history.back()}><Icon name="arrowLeft" size={18} /> Back</button>
          : <a className="btn" href="#/exports/booklet"><Icon name="arrowLeft" size={18} /> Back</a>}
        <div className="print-title"><strong>{one ? 'Her page' : "Girls' pages"}</strong>{!one && <span className="muted"> · {girls.length}</span>}</div>
        {!one && <>
        <select value={sort} onChange={e => setOpt('sort', e.target.value === 'mech' ? 'mech' : '')} aria-label="Order" style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
          <option value="name">By girl</option><option value="mech">By Mechaneches</option>
        </select>
        <select value={mech} onChange={e => setOpt('mech', e.target.value)} aria-label="Mechaneches" style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
          <option value="">All Mechanchos</option>
          {mechs.map(m => <option key={m.id} value={String(m.id)}>{m.displayName}</option>)}
        </select>
        </>}
        <label className="check small-text">Paper:
          <select value={paper} onChange={e => choosePaper(e.target.value)} style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
            <option value="A4">A4</option><option value="Letter">Letter</option>
          </select>
        </label>
        <button className="primary" onClick={() => window.print()}><Icon name="print" size={18} /> Print / Save as PDF</button>
      </div>
      {!girls.length && <div className="paper empty">No girls to print.</div>}
      {girls.map(g => <GirlPage key={g.id} g={g} paper={paper} />)}
    </div>
  );
}

/** One girl's page (also in the Mechaneches Booklet). paper: 'A4' | 'Letter' */
export function GirlPage({ g, paper }) {
  const size = PAPER[paper] || PAPER.A4;
  return (
    <div className="paper girl-page" style={{ width: `${size.w}mm`, height: `${size.h - 1}mm` }}>
      <SchoolLogo kind="print" className="print-logo girl-logo" />
      <div className="girl-head">
        <div>
          <div className="girl-name">{g.lastName}, {g.firstName}</div>
          <div className="girl-sub">{g.className ? `Class ${g.className}` : ''}{g.className && g.mechanechesName ? ' · ' : ''}{g.mechanechesName || ''}</div>
        </div>
        <div className="girl-photo">{g.photo ? <img src={g.photo} alt="" /> : null}</div>
      </div>
      <table className="girl-table">
        <colgroup><col style={{ width: '20%' }} /><col style={{ width: '58%' }} /><col style={{ width: '22%' }} /></colgroup>
        <thead><tr><th>Date</th><th>Synopsis of Meeting</th><th className="girl-follow">Follow-up necessary?</th></tr></thead>
        <tbody>{Array.from({ length: GIRL_ROWS }).map((_, i) => <tr key={i} style={{ height: `${paper === 'A4' ? 17.5 : 16}mm` }}><td /><td /><td /></tr>)}</tbody>
      </table>
    </div>
  );
}
