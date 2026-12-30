// Shared helpers: text cleanup, names, days, times.
import { bad } from './http.js';

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

/** Trimmed single-spaced string ('' for null/undefined). */
export function clean(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\s+/g, ' ').trim();
}

export function requireText(v, label) {
  const s = clean(v);
  if (!s) throw bad(`${label} is required.`);
  return s;
}

export const toBool = v => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);

/** Key used to match people by name (case/space-insensitive). */
export const nameKey = (...parts) => parts.map(p => clean(p).toLowerCase()).join('|');

const TITLE_RE = /^(mrs|mr|ms|miss|mrs?s|rebbetzin|rebbitzen|rebbetzen|rabbi|morah|moreh|dr)\.?\s+/i;
/** "Mrs. Levy" -> "Levy", "Rebbetzin Katz" -> "Katz" */
/** The title part of a printed name: titleOf('Mrs. Levy', 'Levy') = 'Mrs.' */
export function titleOf(display, short) {
  const d = clean(display), s = clean(short);
  if (s && d.length > s.length && d.toLowerCase().endsWith(' ' + s.toLowerCase())) return d.slice(0, d.length - s.length).trim();
  const m = TITLE_RE.exec(d);
  return m ? m[0].trim() : '';
}

/** Printed name from title + last name: 'Mrs.' + 'Levy' = 'Mrs. Levy' */
export const printedName = (title, last) => [clean(title), clean(last)].filter(Boolean).join(' ');

export function stripTitle(name) {
  let s = clean(name);
  while (TITLE_RE.test(s)) s = s.replace(TITLE_RE, '');
  return s;
}

/** Day name or number -> 0..5 (Sunday..Friday), or null. USER (Dec 2026): Friday allowed again (only shown when it has meetings). */
export function parseDay(v) {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 5) return v;
  const s = clean(v).toLowerCase();
  if (!s) return null;
  // "Sunday", "sun", "Sun." etc. (at least 3 letters)
  const w = s.replace(/[^a-z]/g, '');
  const i = w.length >= 3 ? DAYS.findIndex(d => d.toLowerCase().startsWith(w)) : -1;
  return i >= 0 && i <= 5 ? i : null;
}

/**
 * Normalise a meeting time to 'HH:MM' (24-hour), or null if it is not a time.
 * Accepts "9:15", "1:10" (hours 1-6 without AM/PM are afternoon), "1:10 PM", "13:10",
 * Excel time numbers (0.38...) and the Date objects exceljs returns for time cells.
 */
export function normalizeTime(v) {
  let h, m, ampm = null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null; // a broken date cell
    h = v.getUTCHours(); m = v.getUTCMinutes();
    if (v.getUTCSeconds() >= 30) m += 1;
  } else if (typeof v === 'number') {
    if (!(v >= 0 && v < 1)) return null;
    const mins = Math.round(v * 24 * 60);
    h = Math.floor(mins / 60); m = mins % 60;
  } else {
    const s = clean(v).toLowerCase().replace(/\./g, '');
    const match = s.match(/^(\d{1,2})(?::|;|\.)?(\d{2})?\s*(am|pm|a|p)?$/);
    if (!match || (match[2] === undefined && !match[3])) return null;
    h = parseInt(match[1], 10); m = match[2] ? parseInt(match[2], 10) : 0;
    if (match[3]) ampm = match[3][0];
  }
  if (m === 60) { h += 1; m = 0; }
  if (ampm === 'p' && h < 12) h += 12;
  else if (ampm === 'a' && h === 12) h = 0;
  else if (!ampm && h >= 1 && h <= 6) h += 12; // school rule: 1:10 means 1:10 PM
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 'HH:MM' -> '1:10 PM' */
export function formatTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function requireTime(v) {
  const t = normalizeTime(v);
  if (!t) throw bad('Please enter a valid time, for example 9:15 or 1:10.');
  return t;
}

export function intOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}
