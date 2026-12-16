import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';

const EXPORTS = [
  { what: 'all', title: 'Everything', text: 'All sheets in one file.' },
  { what: 'meetings', title: 'Meeting tracker', text: 'Each girl with all her meeting dates this year.', primary: true },
  { what: 'students', title: 'Students', text: 'Name, class, Mechaneches.' },
  { what: 'mechanchos', title: 'Mechanchos', text: 'Names and contact details.' },
  { what: 'rooms', title: 'Rooms', text: 'Rooms and restrictions.' },
  { what: 'templates', title: 'Weekly templates', text: 'All template slots.' },
];

export default function ExportPage() {
  const [sensitive, setSensitive] = useState(false);
  const href = what => `/api/export/${what}${sensitive && (what === 'all' || what === 'students') ? '?sensitive=1' : ''}`;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Export to Excel</h1>
        </div>
      </div>
      <div className="card">
        <label className="check">
          <input type="checkbox" checked={sensitive} onChange={e => setSensitive(e.target.checked)} />
          <Icon name="lock" size={18} /> Include the students' sensitive "Additional information"
        </label>
      </div>
      <div className="export-grid">
        {EXPORTS.map(e => (
          <div key={e.what} className="card">
            <h3>{e.title}</h3>
            <p>{e.text}</p>
            <a className={`btn${e.primary ? ' primary' : ''}`} href={href(e.what)} download><Icon name="download" size={18} /> Download</a>
          </div>
        ))}
      </div>
    </>
  );
}
