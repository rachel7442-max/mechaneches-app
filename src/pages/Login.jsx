import React from 'react';
import { api } from '../api.js';
import { ErrorBox, useForm, useSaver } from '../components/ui.jsx';
import Logo from '../components/Logo.jsx';
import SchoolLogo from '../components/SchoolLogo.jsx';

export default function Login({ needsSetup, offline, offlineMessage, onRetry, onLoggedIn }) {
  const [form, set] = useForm({ username: '', displayName: '', password: '', password2: '' });
  const { busy, error, setError, save } = useSaver();

  if (offline) {
    return (
      <div className="login-wrap"><div className="login">
        <h1>{offlineMessage ? 'Cannot reach the data' : 'Cannot reach the server'}</h1>
        <p className="sub">{offlineMessage || 'The server computer may be turned off or restarting. Wait a minute and try again.'}</p>
        <button className="primary" onClick={onRetry}>Try again</button>
      </div></div>
    );
  }

  const submit = async e => {
    e.preventDefault();
    if (needsSetup && form.password !== form.password2) { setError('The two passwords are not the same.'); return; }
    const res = await save(() => needsSetup
      ? api.post('/api/auth/setup', { username: form.username, displayName: form.displayName, password: form.password })
      : api.post('/api/auth/login', { username: form.username, password: form.password }));
    if (res) onLoggedIn(res.user);
  };

  return (
    <div className="login-wrap">
      <form className="login" onSubmit={submit}>
        <div className="login-logo"><SchoolLogo className="login-school-logo" fallback={<Logo size={52} />} /></div>
        <h1>{needsSetup ? 'Welcome! Create the first office account' : 'Mechaneches Meetings'}</h1>
        <p className="sub">{needsSetup
          ? 'This is the first time the system is being used. Create an account for yourself. You can add more office staff later in Settings.'
          : 'Office staff login'}</p>
        <ErrorBox error={error} />
        <div className="field"><label>Username
          <input value={form.username} onChange={set('username')} autoComplete="username" autoFocus required />
        </label></div>
        {needsSetup && (
          <div className="field"><label>Your name (shown in the app)
            <input value={form.displayName} onChange={set('displayName')} placeholder="e.g. Mrs. Stern" />
          </label></div>
        )}
        <div className="field"><label>Password
          <input type="password" value={form.password} onChange={set('password')} autoComplete={needsSetup ? 'new-password' : 'current-password'} required />
        </label>{needsSetup && <div className="hint">At least 6 characters.</div>}</div>
        {needsSetup && (
          <div className="field"><label>Type the password again
            <input type="password" value={form.password2} onChange={set('password2')} autoComplete="new-password" required />
          </label></div>
        )}
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : needsSetup ? 'Create account' : 'Log in'}</button>
      </form>
    </div>
  );
}
