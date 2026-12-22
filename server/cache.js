// Remembered answers for the screens that only READ data, so going back to a screen (or the automatic reload when the
// window comes back into focus) doesn't ask Supabase again - each question there takes ~80 ms.
// Cleared as soon as anything changes: a save on this computer (index.js), or a change on another office computer
// (live.js hears it). While this computer can't hear the others, nothing is remembered. Safety net: 60 seconds.
import { backend } from './db.js';

const TTL = 10 * 60 * 1000; // safety net only: every change clears it at once (here, or via NOTIFY from other computers)
const answers = new Map();
let hearingOthers = backend !== 'supabase'; // SQLite: this server is the only one that writes

// Screens' data that is the same for every logged-in person. NOT: login, staff, backups, files, server info, downloads.
const CACHEABLE = /^\/api\/(dashboard|weeks(\/\d+(\/(students|print-data))?)?|students(\/tracker|\/\d+\/meetings)?|mechanchos|rooms|templates(\/\d+)?|notes|years|year-archives)$/;

export const cacheable = (method, pathname) => method === 'GET' && hearingOthers && CACHEABLE.test(pathname);

export function cached(key) {
  const a = answers.get(key);
  if (!a) return null;
  if (Date.now() - a.at > TTL) { answers.delete(key); return null; }
  return a.json;
}

export function remember(key, json) {
  if (hearingOthers) answers.set(key, { json, at: Date.now() });
}

export function clearCache() { answers.clear(); }

/** Connected to the other computers' change messages? (System health) */
export const isHearingOthers = () => hearingOthers;

/** live.js: connected to the other computers' change messages (true) or not (false). */
export function setHearingOthers(on) {
  hearingOthers = on;
  answers.clear();
}
