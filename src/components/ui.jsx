import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, guessTime } from '../api.js';
import { onDataChange } from '../live.js';

/** Load data from the server; reloads when the window regains focus so several staff see each other's changes. */
export function useLoad(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!url) return;
    try { setData(await api.get(url)); setError(''); }
    catch (e) { setError(e.message); }
  }, [url]);
  useEffect(() => {
    reload();
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    const stopLive = onDataChange(reload); // someone saved a change (here or on another computer)
    return () => { window.removeEventListener('focus', onFocus); stopLive(); };
  }, [reload]);
  return { data, error, reload, setData };
}

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return;
      const backs = document.querySelectorAll('.modal-back'); // a window opened on top of this one closes first
      if (backs[backs.length - 1] === ref.current?.parentElement) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input, select, textarea')?.focus(); // only when the dialog opens
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}${wide === 'xl' ? ' xl' : ''}`} ref={ref} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="close-x" onClick={onClose} aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** "Are you sure?" window, shown on top of everything (also on top of another window). */
export function ConfirmDialog({ title = 'Are you sure?', text, okLabel = 'Yes', onOk, onCancel, danger = true }) {
  return createPortal(
    <Modal title={title} onClose={onCancel}
      footer={<div className="right"><button onClick={onCancel}>Cancel</button>
        <button className={danger ? 'danger' : 'primary'} onClick={onOk} autoFocus>{okLabel}</button></div>}>
      <p style={{ margin: 0 }}>{text}</p>
    </Modal>, document.body);
}

export function Field({ label, hint, children }) {
  return (
    <div className="field">
      <label>{label}{children}</label>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function ErrorBox({ error }) {
  return error ? <div className="error-box" role="alert">{error}</div> : null;
}

export function ActiveBadge({ active }) {
  return active ? <span className="badge green">Active</span> : <span className="badge red">Inactive</span>;
}

export function Loading() {
  return <div className="empty">Loading…</div>;
}

// Simple app-wide "Saved" message.
let showToastFn = () => {};
export function toast(msg) { showToastFn(msg); }
export function ToastHost() {
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let t;
    showToastFn = m => { setMsg(m); clearTimeout(t); t = setTimeout(() => setMsg(''), 2800); };
    return () => clearTimeout(t);
  }, []);
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}

/** Period -> time for slot forms. The time follows the period until the user types her own time.
 *  Returns change handlers for the period / day / Mechaneches / time fields, and `auto` (time was guessed). */
export function usePeriodTime(form, set, slots, { exceptId, day } = {}) {
  const [auto, setAuto] = useState(false);
  const [original] = useState(form.time);
  const apply = next => {
    const t = guessTime(slots, { period: form.period, day: form.day ?? day, mechanechesId: form.mechanechesId, exceptId, ...next });
    if (t) { set('time')(t); setAuto(true); }
  };
  return {
    auto,
    period: e => { const v = e.target.value; set('period')(v); if (auto || !form.time || form.time === original) apply({ period: v }); },
    day: e => { const v = e.target.value; set('day')(v); if (auto) apply({ day: v }); },
    mech: e => { const v = e.target.value; set('mechanechesId')(v); if (auto) apply({ mechanechesId: v }); },
    time: e => { set('time')(e); setAuto(false); },
  };
}

/** Form state helper: const [form, set] = useForm(initial); set('field')(event or value) */
export function useForm(initial) {
  const [form, setForm] = useState(initial);
  const set = name => e => {
    const v = e && e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e;
    setForm(f => ({ ...f, [name]: v }));
  };
  return [form, set, setForm];
}

/** Runs an async save, tracking busy + error. */
export function useSaver() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async fn => {
    setBusy(true); setError('');
    try { return await fn(); }
    catch (e) { setError(e.message); return undefined; }
    finally { setBusy(false); }
  };
  return { busy, error, setError, save };
}

/** "Delete" button for a record: asks first, then calls the API and onDone(). */
export function DeleteButton({ url, what, warning, onDone, onError }) {
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (!window.confirm(`Delete ${what} permanently?\n\n${warning || ''}\n\nThis cannot be undone (a backup is made every day).`)) return;
    setBusy(true);
    try { await api.del(url); toast(`${what} deleted`); onDone(); }
    catch (e) { (onError || alert)(e.message); }
    finally { setBusy(false); }
  };
  return <button type="button" className="danger-outline" disabled={busy} onClick={click}>Delete</button>;
}
