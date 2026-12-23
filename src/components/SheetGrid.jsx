import React from 'react';

/**
 * Layout of the "Student Schedule - Hang up" Excel sheet: a big title, days side by side,
 * blue column headings, rows grouped (e.g. per Mechaneches).
 *
 * days: [{ key, label, actions?, footer?, rows: [{ key, cells: [..], className?, onClick?, title?, groupStart? }] }]
 * columns: ['Time', 'Student', 'Teacher'] ; colClasses: optional class per column (e.g. 'no-print')
 * A row { separator: true, key, content } is a full-width divider line (e.g. with an add button).
 */
export default function SheetGrid({ title, titleAction, subtitle, columns, colClasses = [], days, minDayWidth = 300, note, emptyText = 'Nothing on this day' }) {
  return (
    <div className="sched-sheet">
      {title && <div className="sched-title">{title}{titleAction && <span className="sched-title-action no-print">{titleAction}</span>}</div>}
      {subtitle && <div className="sched-subtitle">{subtitle}</div>}
      <div className="sched-scroll">
        <div className="sched-grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, minWidth: days.length * 140 }}>
          {days.map(day => (
            <div key={day.key} className="sched-day">
              <div className="sched-dayname">
                <span className="sched-dayname-text">{day.label}</span>
                {day.actions && <span className="sched-day-actions">{day.actions}</span>}
              </div>
              <table className="sched-table">
                <thead><tr>{columns.map((c, i) => <th key={i} className={colClasses[i] || ''}>{c}</th>)}</tr></thead>
                <tbody>
                  {day.rows.map(row => row.separator ? (
                    <tr key={row.key} className="sched-sep"><td colSpan={columns.length}>{row.content}</td></tr>
                  ) : (
                    <tr key={row.key} title={row.title}
                      className={[row.onClick ? 'clickable' : '', row.groupStart ? 'group-start' : '', row.className || ''].join(' ')}
                      onClick={row.onClick}>
                      {row.cells.map((cell, i) => <td key={i} className={colClasses[i] || ''}>{cell}</td>)}
                    </tr>
                  ))}
                  {!day.rows.length && <tr><td colSpan={columns.length} className="muted" style={{ textAlign: 'center' }}>{emptyText}</td></tr>}
                </tbody>
              </table>
              {day.footer && <div className="sched-count">{day.footer}</div>}
            </div>
          ))}
        </div>
      </div>
      {note && <p className="muted small-text no-print" style={{ marginTop: 10 }}>{note}</p>}
    </div>
  );
}

/** Group rows by a key (e.g. Mechaneches), groups ordered by their earliest time; marks the first row of each group. */
export function groupRows(items, groupKey, time = x => x.time, name = () => '') {
  const groups = new Map();
  for (const it of items) {
    const k = groupKey(it);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  return [...groups.values()]
    .map(g => g.sort((a, b) => time(a).localeCompare(time(b))))
    .sort((a, b) => time(a[0]).localeCompare(time(b[0])) || name(a[0]).localeCompare(name(b[0])))
    .flatMap(g => g.map((it, i) => ({ item: it, groupStart: i === 0 })));
}
