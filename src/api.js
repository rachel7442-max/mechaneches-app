// Talking to the server. Every call sends the session cookie automatically.
import { TAB_ID } from './live.js';
let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

const pending = new Map(); // GET url -> the request in flight (see getOnce)
async function request(method, url, body, { raw = false } = {}) {
  if (method !== 'GET') pending.clear(); // a read that started before this save must not be handed out after it
  const opts = { method, headers: { 'X-Requested-With': 'mechaneches', 'X-Tab-Id': TAB_ID }, credentials: 'same-origin' };
  if (raw) { opts.body = body; opts.headers['Content-Type'] = 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  let res;
  try { res = await fetch(url, opts); }
  catch { throw new Error('Cannot reach the server. Check that the server computer is on, then try again.'); }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized();
  if (!res.ok) {
    const err = new Error(data.error || `Something went wrong (error ${res.status}).`);
    err.data = data;
    throw err;
  }
  return data;
}

/**
 * Runs fn(force). If the server asks for confirmation (warnings), shows them and runs fn(true) when the user agrees.
 * Returns the result, or undefined if the user said no.
 */
export async function withConfirm(fn, question = 'Do you want to go ahead anyway?') {
  try { return await fn(false); }
  catch (e) {
    if (!e.data?.needsConfirm) throw e;
    if (!window.confirm(`${e.data.warnings.join('\n\n')}\n\n${question}`)) return undefined;
    return await fn(true);
  }
}

// Several parts of one screen often ask for the same list at the same moment (e.g. the Mechanchos): one request serves all.
function getOnce(url) {
  if (!pending.has(url)) {
    const p = request('GET', url).finally(() => { if (pending.get(url) === p) pending.delete(url); }); // not a newer one
    pending.set(url, p);
  }
  return pending.get(url);
}

export const api = {
  get: url => getOnce(url),
  post: (url, body = {}) => request('POST', url, body),
  put: (url, body = {}) => request('PUT', url, body),
  del: url => request('DELETE', url),
  upload: (url, file) => request('POST', url, file, { raw: true }),
};

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']; // names (for dates)
// USER (Dec 2026): meetings are only Sunday..Thursday - every day list/choice/grid uses this
export const SCHOOL_DAYS = DAYS.slice(0, 5);

/** '13:10' -> '1:10 PM' */
export function formatTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** USER (Dec 2026): typing a period fills in its usual time, from the existing slots (= the Master Grid pattern: meetings
 *  every 15 minutes from the period's start, e.g. period 1 = 9:15, 9:30, 9:45; period 2 = 10:05, 10:20, 10:35).
 *  The period's start = its most used time. Times on that 15-minute pattern come first, in order; a time this
 *  Mechaneches already has on that day is skipped (her 2nd meeting in period 1 gets 9:30). Odd one-off times
 *  (e.g. a single 10:30) are only used after that. Nothing free / unknown period = ''. */
export function guessTime(slots, { period, day, mechanechesId, exceptId }) {
  const p = String(period ?? '').trim();
  if (!p) return '';
  const others = slots.filter(s => s.id !== exceptId && !s.isRemoved);
  const count = new Map();
  for (const s of others) if (String(s.period ?? '').trim() === p) count.set(s.time, (count.get(s.time) || 0) + 1);
  if (!count.size) return '';
  const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const times = [...count.keys()].sort();
  const start = times.reduce((a, t) => (count.get(t) > count.get(a) ? t : a), times[0]);
  const onPattern = t => mins(t) >= mins(start) && (mins(t) - mins(start)) % 15 === 0;
  const order = [...times.filter(onPattern), ...times.filter(t => !onPattern(t))];
  const taken = new Set(others.filter(s => mechanechesId && String(s.mechanechesId) === String(mechanechesId) && s.day === Number(day)).map(s => s.time));
  const t = order.find(x => !taken.has(x));
  return t ? shortTime(t) : '';
}

const toMins = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const hhmm = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** '1:10' (as guessTime gives it) -> '13:10': hours 1-6 are afternoon, like everywhere in the app */
const to24 = t => { const [h, m] = t.split(':').map(Number); return hhmm((h >= 1 && h <= 6 ? h + 12 : h) * 60 + m); };

/** Availability "+" under a Mechaneches's slots (USER, Dec 2026): her next slot that day, same room, at the next time of the
 *  usual period pattern (9:15, 9:30, 9:45 -> period 2 at 10:05), else 15 minutes after her last slot. */
export function nextSlotFor(weekSlots, last) {
  const mine = weekSlots.filter(s => s.day === last.day && s.mechanechesId === last.mechanechesId && !s.isRemoved)
    .sort((a, b) => a.time.localeCompare(b.time));
  const end = mine.length ? mine[mine.length - 1] : last;
  const base = { day: end.day, mechanechesId: end.mechanechesId, roomId: end.roomId };
  const p = String(end.period ?? '').trim();
  if (p) {
    for (const period of [p, /^\d+$/.test(p) ? String(Number(p) + 1) : null].filter(Boolean)) {
      const t = guessTime(weekSlots, { period, day: end.day, mechanechesId: end.mechanechesId });
      if (t && toMins(to24(t)) > toMins(end.time)) return { ...base, period, time: to24(t) };
    }
  }
  return { ...base, period: p, time: hhmm(toMins(end.time) + 15) };
}

/** '13:10' -> '1:10' (for the time input box, the way the office writes times) */
export function shortTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')}`;
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// ---- calendar dates ('YYYY-MM-DD') ----
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const d0 = s => new Date(`${s}T00:00:00Z`);
/** Today on this computer (local time), 'YYYY-MM-DD'. Call it each time (a screen can stay open past midnight). */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const addDays = (s, n) => { const d = d0(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ordinal = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
/** '2026-11-29' -> 'Nov 29' */
export const shortDate = s => (s ? `${MONTHS[+s.slice(5, 7) - 1].slice(0, 3)} ${+s.slice(8, 10)}` : '');
/** '2026-11-29' -> 'Sunday, November 29, 2026' */
export const longDate = s => (s ? `${DAYS[d0(s).getUTCDay()] || 'Saturday'}, ${MONTHS[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}` : '');
/** '2026-11-29' -> 'Sunday- November 29th' (like the hang-up sheet) */
export const sheetDayLabel = s => `${DAYS[d0(s).getUTCDay()]}- ${MONTHS[+s.slice(5, 7) - 1]} ${ordinal(+s.slice(8, 10))}`;
/** Week range: 'Nov 29 – Dec 4, 2026' */
export const weekRange = start => `${shortDate(start)} – ${shortDate(addDays(start, 4))}, ${addDays(start, 4).slice(0, 4)}`;
export const dayOf = s => d0(s).getUTCDay();

export const PRIORITY = {
  high: { label: 'High', cls: 'red' },
  approaching: { label: 'Approaching', cls: 'amber' },
  low: { label: 'Recently met', cls: 'green' },
};
export const STATUS = {
  scheduled: { label: 'Scheduled', cls: '' },
  completed: { label: 'Completed', cls: 'green' },
  rs: { label: 'RS', cls: 'red' },
  rsa: { label: 'RSA', cls: 'red' },
};
export const RS_REASONS = { student_absent: 'Student absent', mechaneches_absent: 'Mechaneches absent', other: 'Other reason' };
export const WEEK_STATUS = {
  draft: { label: 'Draft', cls: 'amber' },
  finalized: { label: 'Finalized', cls: 'blue' },
  published: { label: 'Printed', cls: 'green' },
};

/** Case-insensitive "contains" search over several fields. */
export function matches(search, ...fields) {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}

/** "Mechaneches Room 2" -> "Room 2" (short form for the side-by-side day grids). */
export const shortRoom = name => String(name || '').replace(/^mechaneches\s+/i, '').replace(/^(mrs|mr|ms|miss|rebbetzin|rabbi|morah|dr)\.?\s+/i, '');

/** '2026-11-25' -> 'Wednesday- Nov 25th' (short form for the day headings on screen, always fits on one line) */
export const sheetDayShort = s => `${DAYS[d0(s).getUTCDay()]}- ${MONTHS[+s.slice(5, 7) - 1].slice(0, 3)} ${ordinal(+s.slice(8, 10))}`;
