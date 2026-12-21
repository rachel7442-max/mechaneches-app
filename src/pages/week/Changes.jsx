// Who changed what in this week, newest first (bookings, moves, girls taken off, statuses, time / Mechaneches changes).
import React from 'react';
import { formatDateTime, formatTime, shortDate } from '../../api.js';
import { useLoad, Modal, ErrorBox, Loading } from '../../components/ui.jsx';

export function ChangesModal({ weekId, onClose }) {
  const { data, error } = useLoad(`/api/weeks/${weekId}/changes`);
  return (
    <Modal title="Changes" wide onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      <ErrorBox error={error} />
      {!data ? <Loading /> : !data.changes.length ? <div className="empty">No changes yet.</div> : (
        <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Girl</th><th>Meeting</th><th></th></tr></thead>
            <tbody>{data.changes.map(c => (
              <tr key={c.id}>
                <td className="small-text">{formatDateTime(c.at)}</td>
                <td>{c.userName}</td>
                <td>{c.action}</td>
                <td>{c.studentName}</td>
                <td className="small-text">{c.date ? shortDate(c.date) : ''} {formatTime(c.time)} {c.mechanechesName}</td>
                <td className="small-text muted">{c.details}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
