import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, guessTime } from '../api.js';
import { onDataChange } from '../live.js';

/**
 * Load data from the server; reloads when the window regains focus or someone saved a change, so several staff see
 * each other's changes. Only the newest answer counts (a slow older one can't overwrite it). If a REload fails (a short
 * network hiccup), the screen keeps what it shows and a small message appears, instead of the page turning into an error.
 */
// Speed (USER, Dec 2026 "the app is slow"): the last answer of every screen is remembered in this tab, so going back to a
// screen shows it AT ONCE; the fresh answer is fetched at the same time and replaces it a moment later.
const remembered = new Map();
function remember(url, d) {
  remembered.delete(url); remembered.set(url, d);
  if (remembered.size > 60) remembered.delete(remembered.keys().next().value); // keep the 60 most recent screens
}

export function useLoad(url) {
  const [data, setDataState] = useState(() => (url && remembered.get(url)) || null);
  const setData = useCallback(d => {
    setDataState(prev => { const v = typeof d === 'function' ? d(prev) : d; if (url && v) remember(url, v); return v; });
  }, [url]);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const hasData = useRef(false);
  const reload = useCallback(async () => {
    if (!url) return;
    const n = ++latest.current;
    try {
      const d = await api.get(url);
      if (n !== latest.current) return; // a newer request was sent meanwhile
      hasData.current = true; remember(url, d); setDataState(d); setError('');
    } catch (e) {
      if (n !== latest.current) return;
      if (hasData.current) toast(`Couldn't refresh: ${e.message}`);
      else setError(e.message);
    }
  }, [url]);
  useEffect(() => {
    const known = url && remembered.get(url);
    hasData.current = !!known;
    if (known) setDataState(known); // show the remembered answer now, the fresh one follows
    reload();
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    const stopLive = onDataChange(reload); // someone saved a change (here or on another computer)
    return () => { window.removeEventListener('focus', onFocus); stopLive(); latest.current++; };
  }, [reload]);
  return { data, error, reload, setData };
}

/**
 * A window. It closes only with its own buttons or Escape - not by clicking beside it. If something was typed or chosen
 * in it, Escape and the X ask first, so work isn't lost by accident.
 */
export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const tryClose = useRef(null);
  tryClose.current = () => { if (dirty.current) setAsking(true); else onClose(); };
  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return;
      const backs = document.querySelectorAll('.modal-back'); // a window opened on top of this one closes first
      if (backs[backs.length - 1] === ref.current?.parentElement) tryClose.current();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input, select, textarea')?.focus(); // only when the dialog opens
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // only typing in THIS window (React events also bubble up from windows opened on top of it)
  const changed = e => { if (ref.current?.contains(e.target) && e.target.closest('.modal-body')) dirty.current = true; };
  return (
    <div className="modal-back">
      <div className={`modal${wide ? ' wide' : ''}${wide === 'xl' ? ' xl' : ''}`} ref={ref} role="dialog" aria-modal="true" aria-label={title}
        onInput={changed} onChange={changed}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="close-x" onClick={() => tryClose.current()} aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
      {asking && <ConfirmDialog title="Close this window?" text="What you typed here will not be saved." okLabel="Close without saving"
        cancelLabel="Keep editing" onOk={() => { setAsking(false); onClose(); }} onCancel={() => setAsking(false)} />}
    </div>
  );
}

/** "Are you sure?" window, shown on top of everything (also on top of another window). */
export function ConfirmDialog({ title = 'Are you sure?', text, okLabel = 'Yes', cancelLabel = 'Cancel', onOk, onCancel, danger = true }) {
  return createPortal(
    <Modal title={title} onClose={onCancel}
      footer={<div className="right"><button onClick={onCancel}>{cancelLabel}</button>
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
