// Office-staff login. Passwords hashed with scrypt (built into Node). Sessions stored in the DB,
// so staff stay logged in when the server restarts.
import crypto from 'node:crypto';
import { get, run } from './db.js';

const SESSION_DAYS = 7;
export const COOKIE = 'mech_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) return 'Password must be at least 6 characters.';
  return null;
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, expires);
  run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  return token;
}

// Who is logged in: remembered for 30 seconds, so a screen full of requests asks the database once.
// (Logging out / deactivating on this computer clears it at once; on another computer it takes up to 30 seconds.)
const sessionCache = new Map();
const SESSION_CACHE_MS = 30000;

export function sessionUser(token) {
  if (!token) return null;
  const hit = sessionCache.get(token);
  if (hit && Date.now() - hit.at < SESSION_CACHE_MS && hit.expires >= new Date().toISOString()) return hit.user;
  const found = lookupSession(token);
  if (sessionCache.size > 500) sessionCache.clear();
  if (!found) { sessionCache.delete(token); return null; }
  const { expires, ...user } = found;
  sessionCache.set(token, { user, at: Date.now(), expires });
  return user;
}

function lookupSession(token) {
  const row = get(`SELECT u.id, u.username, u.display_name, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1`, token);
  if (!row || row.expires_at < new Date().toISOString()) return null;
  return { id: row.id, username: row.username, displayName: row.display_name, expires: row.expires_at };
}

export function deleteSession(token) { sessionCache.delete(token); run('DELETE FROM sessions WHERE token = ?', token); }
export function deleteUserSessions(userId) { sessionCache.clear(); run('DELETE FROM sessions WHERE user_id = ?', userId); }

export function sessionCookie(token) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
