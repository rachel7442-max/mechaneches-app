import React, { useState } from 'react';
import { api, formatDateTime, matches } from '../api.js';
import { useLoad, Modal, ErrorBox, ActiveBadge, Loading, useForm, useSaver, toast } from '../components/ui.jsx';
import { NewYearCard, PastYearsCard } from './SchoolYear.jsx';
import { RoomsCard } from './Rooms.jsx';
import { StudentForm } from './Students.jsx';
import Mechanchos from './Mechanchos.jsx';
import Templates from './Templates.jsx';
import ExportPage from './Export.jsx';

// Settings = all the setup: students, Mechanchos, rooms, template, office staff, Excel, school year, backups.
const TABS = [
  { key: 'students', label: 'Students' },
  { key: 'mechanchos', label: 'Mechanchos' },
  { key: 'rooms', label: 'Rooms' },
  { key: 'template', label: 'Weekly Template' },
  { key: 'staff', label: 'Office staff' },
  { key: 'excel', label: 'Excel' },
  { key: 'year', label: 'School year' },
  { key: 'backups', label: 'Backups' },
];

export default function Settings({ user, sub }) {
  const tab = TABS.some(t => t.key === sub) ? sub : 'students';
  return (
    <>
      <div className="page-head"><div><h1>Setup</h1></div></div>
      <OfficeAddress />
      <div className="tabs settings-tabs" role="tablist">
        {TABS.map(t => (
          <a key={t.key} role="tab" aria-selected={tab === t.key} className={`tab-link${tab === t.key ? ' active' : ''}`} href={`#/settings/${t.key}`}>{t.label}</a>
        ))}
      </div>
      <div className="settings-pane">
        {tab === 'students' && <StudentsManager />}
        {tab === 'mechanchos' && <Mechanchos />}
        {tab === 'rooms' && <RoomsCard />}
        {tab === 'template' && <Templates />}
        {tab === 'staff' && <><Users me={user} /><MyPassword /></>}
        {tab === 'excel' && <ExportPage />}
        {tab === 'year' && <><NewYearCard /><PastYearsCard /></>}
        {tab === 'backups' && <><Health /><DataCheck /><Backups /></>}
      </div>
    </>
  );
}

/** Settings > Students: add, edit, deactivate or delete girls. */
function StudentsManager() {
  const { data, error, reload } = useLoad('/api/students');
  const { data: mechData } = useLoad('/api/mechanchos');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const students = data.students;
  const classes = [...new Set(students.map(s => s.className).filter(Boolean))].sort();
  const shown = students.filter(s => matches(search, s.firstName, s.lastName, s.className, s.mechanechesName));
  return (
    <div className="card">
      <div className="toolbar">
        <input type="search" placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search students" />
        <button className="primary" onClick={() => setEditing({})}>+ Add student</button>
        <span className="count">{shown.length}</span>
      </div>
      <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10, maxHeight: 560, overflowY: 'auto' }}>
        <table>
          <thead><tr><th>Name</th><th>Class</th><th>Mechaneches</th></tr></thead>
          <tbody>{shown.map(s => (
            <tr key={s.id} className="clickable" onClick={() => setEditing(s)}>
              <td>{s.lastName}, {s.firstName}</td><td>{s.className}</td><td>{s.mechanechesName || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
        {!shown.length && <div className="empty">No students.</div>}
      </div>
      {editing && <StudentForm student={editing} mechanchos={mechData?.mechanchos || []} classes={classes}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function Users({ me }) {
  const { data, error, reload, setData } = useLoad('/api/users');
  const [modal, setModal] = useState(null);
  const remove = async u => {
    if (!window.confirm(`Delete the office account "${u.username}" permanently?`)) return;
    try { setData(await api.del(`/api/users/${u.id}`)); toast('Account deleted'); } catch (e) { alert(e.message); }
  };
  const toggle = async u => {
    try {
      const res = await api.put(`/api/users/${u.id}`, { active: !u.active });
      setData(res); toast(u.active ? 'Account deactivated' : 'Account reactivated');
    } catch (e) { alert(e.message); }
  };
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <div><h2>Office staff accounts</h2></div>
        <button className="primary" onClick={() => setModal({ type: 'add' })}>+ Add office user</button>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Username</th><th>Name</th><th>Last login</th><th>Status</th><th></th></tr></thead>
            <tbody>{data.users.map(u => (
              <tr key={u.id} className={u.active ? '' : 'inactive'}>
                <td><strong>{u.username}</strong>{u.id === me.id && <> <span className="badge blue">you</span></>}</td>
                <td>{u.displayName}</td>
                <td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : <span className="muted">never</span>}</td>
                <td><ActiveBadge active={u.active} /></td>
                <td className="actions-cell">
                  <button className="small" onClick={() => setModal({ type: 'reset', user: u })}>Reset password</button>{' '}
                  {u.id !== me.id && <button className={`small${u.active ? ' danger-outline' : ''}`} onClick={() => toggle(u)}>{u.active ? 'Deactivate' : 'Reactivate'}</button>}{' '}
                  {u.id !== me.id && <button className="small danger-outline" onClick={() => remove(u)}>Delete</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {modal?.type === 'add' && <AddUser onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal?.type === 'reset' && <ResetPassword user={modal.user} onClose={() => setModal(null)} />}
    </div>
  );
}

function AddUser({ onClose, onSaved }) {
  const [form, set] = useForm({ username: '', displayName: '', password: '' });
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    if (await save(() => api.post('/api/users', form))) { toast('Office user added'); onSaved(); }
  };
  return (
    <Modal title="Add an office user" onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Add user</button></div>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="field"><label>Username (for logging in)<input value={form.username} onChange={set('username')} autoComplete="off" required /></label></div>
        <div className="field"><label>Name (shown in the app)<input value={form.displayName} onChange={set('displayName')} /></label></div>
        <div className="field"><label>Password<input value={form.password} onChange={set('password')} autoComplete="new-password" required /></label>
          <div className="hint">At least 6 characters. Give it to the staff member; she can change it after logging in.</div></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function ResetPassword({ user, onClose }) {
  const [password, setPassword] = useState('');
  const { busy, error, save } = useSaver();
  const submit = async e => {
    e?.preventDefault();
    if (await save(() => api.post(`/api/users/${user.id}/reset-password`, { password }))) { toast('Password changed'); onClose(); }
  };
  return (
    <Modal title={`New password for ${user.displayName}`} onClose={onClose}
      footer={<div className="right"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Set password</button></div>}>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="field"><label>New password<input value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" required /></label>
          <div className="hint">At least 6 characters. She will be logged out on all computers.</div></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function MyPassword() {
  const [form, set, setForm] = useForm({ currentPassword: '', newPassword: '', newPassword2: '' });
  const { busy, error, setError, save } = useSaver();
  const submit = async e => {
    e.preventDefault();
    if (form.newPassword !== form.newPassword2) { setError('The two new passwords are not the same.'); return; }
    if (await save(() => api.post('/api/auth/change-password', form))) {
      toast('Your password was changed'); setForm({ currentPassword: '', newPassword: '', newPassword2: '' });
    }
  };
  return (
    <form className="card" onSubmit={submit}>
      <h2>Change my password</h2>
      <ErrorBox error={error} />
      <div className="row">
        <div className="field"><label>Current password<input type="password" value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" required /></label></div>
        <div className="field"><label>New password<input type="password" value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" required /></label></div>
        <div className="field"><label>New password again<input type="password" value={form.newPassword2} onChange={set('newPassword2')} autoComplete="new-password" required /></label></div>
      </div>
      <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="primary" disabled={busy}>Change password</button></div>
    </form>
  );
}

const REASONS = { startup: 'Server started', daily: 'Daily', import: 'Before import', manual: 'Manual', newyear: 'Before new school year', supabase: 'Moved to Supabase' };

const ago = iso => {
  const h = (Date.now() - Date.parse(iso)) / 3600000;
  return h < 1 ? 'less than an hour ago' : h < 48 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} days ago`;
};

/** Data check (USER, Dec 2026): every problem the automatic check found, the exact records, and how to fix each one -
 * a button for the safe fixes (a backup is made first), or a link to the screen where it can be corrected. */
function DataCheck() {
  const { data, error, reload, setData } = useLoad('/api/data-check');
  const [busy, setBusy] = useState(false);
  const fix = async (p, ids) => {
    const many = ids.length > 1 ? ` (${ids.length})` : '';
    if (!window.confirm(`${p.fix.label}${many}? A backup is made first.`)) return;
    setBusy(true);
    try { const r = await api.post('/api/data-check/fix', { key: p.key, ids }); setData(r); toast(`Fixed ${r.fixed}`); }
    catch (e) { alert(e.message); } finally { setBusy(false); }
  };
  if (error) return <div className="card"><h2>Data check</h2><ErrorBox error={error} /></div>;
  if (!data) return <div className="card"><h2>Data check</h2><Loading /></div>;
  const backupBad = data.backup && !data.backup.ok;
  return (
    <div className="card" id="data-check">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <h2>Data check</h2>
        <button onClick={reload} disabled={busy}>Check again</button>
      </div>
      {!data.problems.length && !backupBad && <div className="ok-box">All correct · {formatDateTime(data.at)}</div>}
      {backupBad && <div className="data-problem"><div className="data-problem-head">The last backup is not complete: {data.backup.note}</div>
        <div className="muted small-text">Click "Back up now" below. If this shows again, the computer may be short of space.</div></div>}
      {data.problems.map(p => (
        <div key={p.key} className="data-problem">
          <div className="data-problem-head">
            <span>{p.count} {p.what}</span>
            {p.fix && p.items.filter(i => i.canFix).length > 1 && <button className="small" disabled={busy} onClick={() => fix(p, p.items.filter(i => i.canFix).map(i => i.id))}>{p.fix.label} – all</button>}
          </div>
          {p.how && <div className="muted small-text">{p.how}</div>}
          <ul className="data-items">
            {p.items.map(i => (
              <li key={i.id}>
                <span>{i.label}</span>
                {i.link && <a href={i.link}>Open</a>}
                {i.canFix && <button className={`small${p.fix.danger ? ' danger-outline' : ''}`} disabled={busy} onClick={() => fix(p, [i.id])}>{p.fix.label}</button>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Is everything working? Database, live updates, backups, problems in the log, disk space. */
function Health() {
  const { data, error, reload } = useLoad('/api/health');
  const [open, setOpen] = useState(false);
  if (error) return <div className="card"><h2>System health</h2><ErrorBox error={error} /></div>;
  if (!data) return <div className="card"><h2>System health</h2><Loading /></div>;
  const backupHours = data.lastBackup ? (Date.now() - Date.parse(data.lastBackup.createdAt)) / 3600000 : null;
  const gb = data.freeBytes == null ? null : data.freeBytes / 1024 ** 3;
  const rows = [
    ['Database', data.dbOk ? `${data.backend === 'supabase' ? 'Online (Supabase)' : 'This computer'}, ${data.dbMs} ms` : 'Not reachable', data.dbOk],
    data.live !== null && ['Live updates', data.live ? 'Connected' : 'Not connected', data.live],
    ['Last backup', data.lastBackup ? `${formatDateTime(data.lastBackup.createdAt)} (${ago(data.lastBackup.createdAt)})` : 'None', backupHours !== null && backupHours < 48],
    ['Data check', data.dataCheck?.error ? 'Could not run' : !data.dataCheck?.at ? 'Not run yet'
      : [data.dataCheck.problems.length ? data.dataCheck.problems.map(p => `${p.count} ${p.what}`).join(', ') : `All correct (${formatDateTime(data.dataCheck.at)})`,
        data.dataCheck.backup && (data.dataCheck.backup.ok ? 'last backup checked: complete' : `backup: ${data.dataCheck.backup.note}`)].filter(Boolean).join(' · '),
      !!data.dataCheck?.at && !data.dataCheck.error && !data.dataCheck.problems.length && data.dataCheck.backup?.ok !== false],
    ['Problems', data.problems.count ? `${data.problems.count} in the last ${data.problems.days} days` : `None in the last ${data.problems.days} days`, !data.problems.count],
    gb !== null && ['Free space', gb >= 10 ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`, gb >= 2],
  ].filter(Boolean);
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <h2>System health</h2>
        <button onClick={reload}>Check again</button>
      </div>
      <table className="health">
        <tbody>{rows.map(([label, text, good]) => (
          <tr key={label}>
            <td className="muted">{label}</td>
            <td className={good ? 'health-ok' : 'health-bad'}>{text}</td>
          </tr>
        ))}</tbody>
      </table>
      {data.problems.count > 0 && (
        <div style={{ marginTop: 8 }}>
          <button className="link" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} problems</button>
          {open && (
            <ul className="health-list small-text">
              {data.problems.recent.map((p, i) => <li key={i}><span className="muted">{formatDateTime(p.at)}</span> {p.text}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Backups() {
  const { data, error, setData } = useLoad('/api/backups');
  const { busy, error: saveError, save } = useSaver();
  const backupNow = async () => {
    const res = await save(() => api.post('/api/backups'));
    if (res) { setData(res); toast('Backup made'); }
  };
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <div>
          <h2>Backups</h2>
          <p>{data?.backend === 'supabase' ? 'Data is online (Supabase). Copies saved on this computer: daily, on start and before imports.' : 'Automatic: daily, on start and before imports.'}</p>
        </div>
        <button className="primary" disabled={busy} onClick={backupNow}>{busy ? 'Backing up…' : 'Back up now'}</button>
      </div>
      <ErrorBox error={error || saveError} />
      {!data ? <Loading /> : (
        <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table>
            <thead><tr><th>When</th><th>Type</th><th>File</th><th>Size</th></tr></thead>
            <tbody>{data.backups.map(b => (
              <tr key={b.file}>
                <td>{formatDateTime(b.createdAt)}</td>
                <td>{REASONS[b.reason] || b.reason}</td>
                <td className="small-text muted">{b.file}</td>
                <td>{Math.max(1, Math.round(b.size / 1024))} KB</td>
              </tr>
            ))}</tbody>
          </table>
          {!data.backups.length && <div className="empty">No backups yet.</div>}
        </div>
      )}
    </div>
  );
}

/** The address to type on the other office computers. */
function OfficeAddress() {
  const { data } = useLoad('/api/server-info');
  if (!data || data.localOnly) return null;
  return (
    <div className="office-address">
      Other office computers: <strong>{data.name}</strong>
      {data.numbers.length > 0 && <span className="muted"> or {data.numbers.join(' or ')}</span>}
    </div>
  );
}
