// Live updates: the server sends a message whenever someone saves a change (on any office computer);
// every screen that shows data then reloads it quietly. Changes made in this tab are already on screen.
export const TAB_ID = Math.random().toString(36).slice(2, 10);

const listeners = new Set();
let source = null;
let timer = null;
let lost = false;

function connect() {
  if (source || typeof EventSource === 'undefined') return;
  source = new EventSource('/api/events');
  source.onopen = () => { if (lost) { lost = false; for (const fn of listeners) fn(); } }; // back after a break: catch up
  source.onmessage = e => {
    let d = {};
    try { d = JSON.parse(e.data); } catch { /* ignore */ }
    if (d.tab && d.tab === TAB_ID) return;
    clearTimeout(timer);
    timer = setTimeout(() => { for (const fn of listeners) fn(); }, 300); // several changes at once = one reload
  };
  source.onerror = () => {
    lost = true;
    // Logged out or server restarting: the browser retries by itself; if it gave up, try again later.
    if (source.readyState === EventSource.CLOSED) { source = null; setTimeout(connect, 10000); }
  };
}

/** Call fn whenever the data changed somewhere else. Returns a function that stops it. */
export function onDataChange(fn) {
  listeners.add(fn);
  connect();
  return () => listeners.delete(fn);
}
