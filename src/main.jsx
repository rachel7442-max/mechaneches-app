import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { reportScreenError } from './api.js';
import './styles.css';

// Errors on the screens go to the server log (System health shows them).
window.addEventListener('error', e => reportScreenError(e.error || e.message, e.filename ? `${e.filename}:${e.lineno}` : ''));
window.addEventListener('unhandledrejection', e => reportScreenError(e.reason));

/** If a screen breaks: a plain message instead of a white page (and the error is recorded). */
class ScreenGuard extends React.Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error, info) { reportScreenError(error, (info?.componentStack || '').trim().split('\n')[0]); }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="card" style={{ margin: 40, maxWidth: 560 }}>
        <h2>Something went wrong on this screen</h2>
        <p>It was recorded. Please reload the page.</p>
        <button className="primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(<ScreenGuard><App /></ScreenGuard>);
