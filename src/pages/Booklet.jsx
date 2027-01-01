// Mechaneches Booklet (USER, Jan 2027; Exports -> Mechaneches Booklet). Route: #/print/booklet?parts=cover,log,girls&mech=<id>&sort=name
// Per Mechaneches (by last name): cover page, log (her girls, "Meeting 1-6" boxes to fill in by hand), her girls' pages.
// Made from the CURRENT lists every time, so a girl moved to another Mechaneches is in the new one's log and pages.
// sort=name: covers and logs per Mechaneches, then all girls' pages by the girl's name.
import React, { useState } from 'react';
import { useLoad, ErrorBox, Loading } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import SchoolLogo from '../components/SchoolLogo.jsx';
import { GirlPage, PAPER } from './Print.jsx';

const LOG_ROWS = 24;      // girls per log page (the Word log: ~23 on an A4 page)
const LOG_MEETINGS = 6;   // "Meeting 1" … "Meeting 6"

/** The Hebrew year of a school year ('2026-09-06' -> '5787'), from the middle of that year. */
export function hebrewYear(yearStart) {
  const start = yearStart && yearStart > '1000' ? new Date(`${yearStart}T12:00:00Z`) : new Date();
  const mid = new Date(start.getTime() + 120 * 86400000);
  try {
    return new Intl.DateTimeFormat('en-u-ca-hebrew', { year: 'numeric', timeZone: 'UTC' }).formatToParts(mid).find(p => p.type === 'year')?.value || '';
  } catch { return ''; }
}

function hashOptions() {
  return new URLSearchParams(window.location.hash.split('?')[1] || '');
}

function CoverPage({ mech, school, year, size }) {
  return (
    <div className="paper cover-page" style={{ width: `${size.w}mm`, height: `${size.h - 1}mm` }}>
      <div className="cover-border" />
      <div className="cover-title">
        {school && <div>{school}</div>}
        <div>Mechaneches Log</div>
        {year && <div>{year}</div>}
      </div>
      <div className="cover-name">{mech.name}</div>
      <SchoolLogo className="cover-logo" />
    </div>
  );
}

function LogPages({ mech, girls, school, size }) {
  const pages = [];
  for (let i = 0; i < Math.max(1, girls.length); i += LOG_ROWS) pages.push(girls.slice(i, i + LOG_ROWS));
  return pages.map((list, p) => (
    <div key={p} className="paper log-page" style={{ width: `${size.w}mm`, height: `${size.h - 1}mm` }}>
      <div className="log-head">
        {school && <div>{school}</div>}
        <div>Mechaneches Meetings Log</div>
        <div>{mech.name}{pages.length > 1 ? ` (${p + 1})` : ''}</div>
      </div>
      <table className="log-table">
        <colgroup><col style={{ width: '31%' }} />{Array.from({ length: LOG_MEETINGS }).map((_, i) => <col key={i} />)}</colgroup>
        <thead><tr><th />{Array.from({ length: LOG_MEETINGS }).map((_, i) => <th key={i}>Meeting {i + 1}</th>)}</tr></thead>
        <tbody>{list.map(g => (
          <tr key={g.id}><td>{g.lastName}, {g.firstName}</td>{Array.from({ length: LOG_MEETINGS }).map((_, i) => <td key={i} />)}</tr>
        ))}</tbody>
      </table>
      {!list.length && <p className="muted">No girls.</p>}
    </div>
  ));
}

export default function Booklet() {
  const opts = hashOptions();
  const parts = new Set((opts.get('parts') || 'cover,log,girls').split(','));
  const mechId = opts.get('mech') || '';
  const byName = opts.get('sort') === 'name';
  const { data, error } = useLoad('/api/booklet');
  const { data: sheets, error: sheetsError } = useLoad(parts.has('girls') ? '/api/photos/sheets' : null); // girls' pages: photos
  const [paper, setPaper] = useState(() => { try { return localStorage.getItem('paper') === 'Letter' ? 'Letter' : 'A4'; } catch { return 'A4'; } });
  const choosePaper = p => { setPaper(p); try { localStorage.setItem('paper', p); } catch { /* ignore */ } };

  if (error || sheetsError) return <div className="print-shell"><ErrorBox error={error || sheetsError} /></div>;
  if (!data || (parts.has('girls') && !sheets)) return <div className="print-shell"><Loading /></div>;

  const size = PAPER[paper];
  const school = data.schoolName;
  const year = hebrewYear(data.yearStart);
  const mechs = data.mechanchos.filter(m => (mechId ? String(m.id) === mechId : data.girls.some(g => g.mechanechesId === m.id)));
  const girlsOf = id => data.girls.filter(g => g.mechanechesId === id);
  const full = new Map((sheets?.girls || []).map(g => [g.id, g]));  // with photo + Mechaneches name
  const girlPage = g => <GirlPage key={`g${g.id}`} g={full.get(g.id) || g} paper={paper} />;

  const pages = [];
  for (const m of mechs) {
    if (parts.has('cover')) pages.push(<CoverPage key={`c${m.id}`} mech={m} school={school} year={year} size={size} />);
    if (parts.has('log')) pages.push(<LogPages key={`l${m.id}`} mech={m} girls={girlsOf(m.id)} school={school} size={size} />);
    if (parts.has('girls') && !byName) pages.push(...girlsOf(m.id).map(girlPage));
  }
  if (parts.has('girls')) {
    if (byName) pages.push(...data.girls.filter(g => (mechId ? String(g.mechanechesId) === mechId : true)).map(girlPage));
    else if (!mechId) pages.push(...data.girls.filter(g => !g.mechanechesId).map(girlPage)); // girls with no Mechaneches: at the end
  }
  const title = parts.size > 1 ? 'Mechaneches Booklet' : parts.has('cover') ? 'Cover pages' : parts.has('log') ? 'Mechaneches logs' : "Girls' pages";

  return (
    <div className="print-shell">
      <style>{`@page { size: ${paper === 'A4' ? 'A4' : 'letter'} portrait; margin: 0; }`}</style>
      <div className="print-toolbar no-print">
        <a className="btn" href="#/exports/booklet"><Icon name="arrowLeft" size={18} /> Back</a>
        <div className="print-title"><strong>{title}</strong>{mechId && mechs[0] ? <span className="muted"> · {mechs[0].name}</span> : null}</div>
        <label className="check small-text">Paper:
          <select value={paper} onChange={e => choosePaper(e.target.value)} style={{ width: 'auto', minHeight: 34, padding: '4px 30px 4px 10px' }}>
            <option value="A4">A4</option><option value="Letter">Letter</option>
          </select>
        </label>
        <button className="primary" onClick={() => window.print()}><Icon name="print" size={18} /> Print / Save as PDF</button>
      </div>
      {pages.length ? pages : <div className="paper empty">Nothing to print.</div>}
    </div>
  );
}
