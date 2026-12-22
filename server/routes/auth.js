// Login, logout, first-run setup, own password change.
import { all, get, run } from '../db.js';
import { restartNeeded } from '../selfcheck.js';
import { bad, HttpError } from '../http.js';
import { clean, requireText } from '../util.js';
import {
  hashPassword, verifyPassword, validatePassword, createSession, deleteSession, deleteUserSessions,
  sessionCookie, clearCookie,
} from '../auth.js';

const userCount = () => get('SELECT COUNT(*) AS n FROM users').n;
// Once there is an account there always is one (the last active user can't be deleted): no need to ask again.
let hasUsers = false;
const needsSetup = user => { if (user || hasUsers) return false; hasUsers = userCount() > 0; return !hasUsers; };
const delay = ms => new Promise(r => setTimeout(r, ms));

export default function register(r) {
  r.get('/api/auth/status', ({ user }) => ({ needsSetup: needsSetup(user), user, restartNeeded: restartNeeded() }), { public: true });

  // First run only: create the first office account.
  r.post('/api/auth/setup', ({ body, setHeader }) => {
    if (userCount() > 0) throw new HttpError(403, 'The first account has already been created. Please log in.');
    const username = requireText(body.username, 'Username');
    const displayName = clean(body.displayName) || username;
    const err = validatePassword(body.password); if (err) throw bad(err);
    const id = Number(run('INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
      username, displayName, hashPassword(body.password)).lastInsertRowid);
    setHeader('Set-Cookie', sessionCookie(createSession(id)));
    return { user: { id, username, displayName } };
  }, { public: true });

  r.post('/api/auth/login', async ({ body, setHeader }) => {
    const u = get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', clean(body.username));
    if (!u || !u.active || !verifyPassword(body.password || '', u.password_hash)) {
      await delay(800); // slow down password guessing
      throw new HttpError(401, 'Wrong username or password.');
    }
    run("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", u.id);
    setHeader('Set-Cookie', sessionCookie(createSession(u.id)));
    return { user: { id: u.id, username: u.username, displayName: u.display_name } };
  }, { public: true });

  r.post('/api/auth/logout', ({ token, setHeader }) => {
    if (token) deleteSession(token);
    setHeader('Set-Cookie', clearCookie);
    return { ok: true };
  }, { public: true });

  r.post('/api/auth/change-password', ({ body, user, token }) => {
    const u = get('SELECT * FROM users WHERE id = ?', user.id);
    if (!verifyPassword(body.currentPassword || '', u.password_hash)) throw bad('Your current password is not correct.');
    const err = validatePassword(body.newPassword); if (err) throw bad(err);
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.newPassword), user.id);
    // log out other computers, keep this one
    run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', user.id, token);
    return { ok: true };
  });

  // Office users management (Settings page)
  r.get('/api/users', () => ({ users: listUsers() }));

  r.post('/api/users', ({ body }) => {
    const username = requireText(body.username, 'Username');
    const err = validatePassword(body.password); if (err) throw bad(err);
    if (get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username)) throw bad(`The username "${username}" is already taken.`);
    run('INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
      username, clean(body.displayName) || username, hashPassword(body.password));
    return { users: listUsers() };
  });

  r.put('/api/users/:id', ({ params, body, user }) => {
    const id = Number(params.id);
    const u = get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw bad('User not found.');
    const active = body.active === undefined ? u.active : (body.active ? 1 : 0);
    if (!active && id === user.id) throw bad('You cannot deactivate your own account.');
    if (!active && get('SELECT COUNT(*) AS n FROM users WHERE active = 1 AND id <> ?', id).n === 0) throw bad('At least one active office account is needed.');
    run('UPDATE users SET display_name = ?, active = ? WHERE id = ?', clean(body.displayName) || u.display_name, active, id);
    if (!active) deleteUserSessions(id);
    return { users: listUsers() };
  });

  r.delete('/api/users/:id', ({ params, user }) => {
    const id = Number(params.id);
    if (id === user.id) throw bad('You cannot delete your own account.');
    const u = get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw bad('User not found.');
    if (u.active && get('SELECT COUNT(*) AS n FROM users WHERE active = 1 AND id <> ?', id).n === 0) throw bad('At least one active office account is needed.');
    run('DELETE FROM users WHERE id = ?', id); // her sessions are deleted with her
    return { users: listUsers() };
  });

  r.post('/api/users/:id/reset-password', ({ params, body }) => {
    const id = Number(params.id);
    if (!get('SELECT id FROM users WHERE id = ?', id)) throw bad('User not found.');
    const err = validatePassword(body.password); if (err) throw bad(err);
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.password), id);
    deleteUserSessions(id);
    return { ok: true };
  });
}

function listUsers() {
  return all('SELECT id, username, display_name AS displayName, active, created_at AS createdAt, last_login_at AS lastLoginAt FROM users ORDER BY username COLLATE NOCASE');
}
