// Plain calendar dates as 'YYYY-MM-DD' strings (no time zones involved).

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const toDate = s => new Date(`${s}T00:00:00Z`);
const toIso = d => d.toISOString().slice(0, 10);

export const isIsoDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toDate(s)) && toIso(toDate(s)) === s;
export const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return toIso(d); };
export const dayOfWeek = s => toDate(s).getUTCDay(); // 0 = Sunday
export const sundayOf = s => addDays(s, -dayOfWeek(s));
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);

/** Today's date on the server computer (local time). */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Month + day from text like "Nov. 22", "Oct.27", "November 22nd", "WEEK 8- November  1st". */
export function parseMonthDay(text) {
  const m = String(text || '').toLowerCase().match(/([a-z]{3,9})\.?\s*(\d{1,2})(?:st|nd|rd|th)?\b/g);
  if (!m) return null;
  for (const part of m) {
    const [, mon, day] = part.match(/([a-z]{3,9})\.?\s*(\d{1,2})/);
    const month = MONTHS.findIndex(x => x.startsWith(mon.slice(0, 3)) && x.startsWith(mon));
    if (month >= 0 && +day >= 1 && +day <= 31) return { month: month + 1, day: +day };
  }
  return null;
}

/** Full date for a month/day without a year: the year that puts it closest to `near` ('YYYY-MM-DD'). */
export function nearestDate({ month, day }, near) {
  const y = +near.slice(0, 4);
  let best = null;
  for (const year of [y - 1, y, y + 1]) {
    const s = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!isIsoDate(s)) continue;
    if (!best || Math.abs(daysBetween(s, near)) < Math.abs(daysBetween(best, near))) best = s;
  }
  return best;
}
