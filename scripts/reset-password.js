// Emergency: reset an office user's password from the server computer (e.g. if everyone is locked out).
// Usage (in the app folder):  node scripts/reset-password.js <username> <new password>
// With no arguments it lists the usernames.
import { all, get, run } from '../server/db.js';
import { hashPassword, validatePassword, deleteUserSessions } from '../server/auth.js';

const [username, password] = process.argv.slice(2);
if (!username) {
  console.log('Office users:');
  for (const u of all('SELECT username, display_name, active FROM users')) console.log(`  ${u.username} (${u.display_name})${u.active ? '' : ' - inactive'}`);
  console.log('\nUsage: node scripts/reset-password.js <username> <new password>');
  process.exit(0);
}
const u = get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', username);
if (!u) { console.error(`No user called "${username}".`); process.exit(1); }
const err = validatePassword(password);
if (err) { console.error(err); process.exit(1); }
run('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?', hashPassword(password), u.id);
deleteUserSessions(u.id);
console.log(`Password for "${username}" has been reset (and the account is active).`);
