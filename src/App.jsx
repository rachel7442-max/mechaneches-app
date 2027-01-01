import React, { useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { ToastHost, Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Students from './pages/Students.jsx';
import Mechanchos from './pages/Mechanchos.jsx';
import Rooms from './pages/Rooms.jsx';
import Templates from './pages/Templates.jsx';
import ImportPage from './pages/Import.jsx';
import ExportPage from './pages/Export.jsx';
import Settings from './pages/Settings.jsx';
import Weeks from './pages/Weeks.jsx';
import PrintPage, { GirlSheets } from './pages/Print.jsx';
import Booklet from './pages/Booklet.jsx';
import PublishHome from './pages/PublishHome.jsx';
import Notes from './pages/Notes.jsx';
import Reports from './pages/Reports.jsx';
import Icon from './components/Icon.jsx';
import SchoolLogo from './components/SchoolLogo.jsx';
import Exports from './pages/Data.jsx';
import { okToLeave } from './leave.js';
import DataPage from './pages/DataPage.jsx';

// Pages, in sidebar order. Later stages add Meeting Tracker, Notes, Publishing, Reports.
const PAGES = [
  { path: 'dashboard', label: 'Dashboard', icon: 'home', component: Dashboard },
  { path: 'weeks', label: 'Weekly Scheduling', icon: 'calendar', component: Weeks },
  { path: 'publish', label: 'Print', icon: 'print', component: PublishHome, hidden: true }, // user: print from each week in Weekly Scheduling
  { path: 'notes', label: 'Notes', icon: 'checkbox', component: Notes },
  { section: 'Management' },
  { path: 'students', label: 'Meeting Tracker', icon: 'students', component: Students },
  { path: 'exports', label: 'Exports', icon: 'export', component: Exports }, // was "Data" (#/data) until Dec 2026
  { path: 'reports', label: 'Reports', icon: 'papers', component: Reports },
  { path: 'mechanchos', label: 'Mechanchos', icon: 'mechanchos', component: Mechanchos, hidden: true }, // reached from Settings
  { path: 'rooms', label: 'Rooms', icon: 'rooms', component: Rooms, hidden: true }, // in Settings
  { path: 'templates', label: 'Weekly Template', icon: 'template', component: Templates, hidden: true }, // in Settings
  { section: 'Excel' },
  { path: 'import', label: 'Import from Excel', icon: 'import', component: ImportPage, hidden: true }, // in Settings
  { path: 'export', label: 'Export to Excel', icon: 'export', component: ExportPage, hidden: true }, // in Settings
  { section: 'System' },
  { path: 'settings', label: 'Setup', icon: 'settings', component: Settings }, // was "Settings" (USER, Dec 2026)
  { path: 'data', label: 'Data', icon: 'database', component: DataPage }, // USER (Dec 2026): blank for now
];

// Sidebar entries: hidden pages left out, and section headings that have nothing under them.
const NAV = PAGES.filter(p => !p.hidden).filter((p, i, arr) => !p.section || (arr[i + 1] && !arr[i + 1].section));

const initials = name => String(name || '?').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();

// Back arrow (USER, Dec 2026): every history entry of this tab remembers how many app screens came before it, so the
// arrow shows only when there is a screen to go back to (and the browser's own Back keeps working the same way).
const navDepth = () => history.state?.mechDepth ?? 0;
function markDepth(prev) {
  if (history.state?.mechDepth == null) history.replaceState({ ...(history.state || {}), mechDepth: prev }, '');
}

function useHashRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard';
  const [route, setRoute] = useState(read);
  const [, setTick] = useState(0); // re-render when only the ?options part changes (print pages)
  useEffect(() => {
    markDepth(0);
    let depth = navDepth();
    const on = () => {
      markDepth(depth + 1); // a new screen (a link) gets the next number; going back finds its old number
      depth = navDepth();
      setRoute(read()); setTick(t => t + 1); window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export default function App() {
  const [auth, setAuth] = useState(null); // { needsSetup, user }
  const route = useHashRoute();

  const checkAuth = () => api.get('/api/auth/status').then(setAuth).catch(e => setAuth({ needsSetup: false, user: null, offline: true, offlineMessage: e.data?.error }));
  useEffect(() => {
    checkAuth();
    setUnauthorizedHandler(() => setAuth(a => ({ ...a, user: null })));
  }, []);

  if (!auth) return <Loading />;
  if (!auth.user) return <Login needsSetup={auth.needsSetup} offline={auth.offline} offlineMessage={auth.offlineMessage} onRetry={checkAuth} onLoggedIn={user => setAuth({ needsSetup: false, user })} />;

  const [base, sub, third] = route.split('/');
  // Print documents: own page without the sidebar.
  if (base === 'print') return <>{sub === 'girls' ? <GirlSheets key={window.location.hash} /> : sub === 'booklet' ? <Booklet key={window.location.hash} /> : <PrintPage key={window.location.hash} weekId={sub} doc={third} />}<ToastHost /></>;
  const page = PAGES.find(p => p.path === base) || PAGES[0];
  const Page = page.component;

  const logout = async () => {
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    setAuth({ needsSetup: false, user: null });
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <SchoolLogo kind="light" className="sidebar-logo" />
        <nav className="nav">
          {NAV.map((p, i) => p.section
            ? <div key={i} className="nav-section">{p.section}</div>
            : <a key={p.path} href={`#/${p.path}`} className={p === page ? 'active' : ''} aria-current={p === page ? 'page' : undefined}>
                <Icon name={p.icon} />{p.label}
              </a>)}
        </nav>
        <div className="sidebar-foot">
          <div className="avatar" aria-hidden="true">{initials(auth.user.displayName)}</div>
          <div className="who">
            <div className="who-name">{auth.user.displayName}</div>
            <div className="who-role">Office staff</div>
          </div>
          <button className="icon-btn" onClick={logout} title="Log out" aria-label="Log out"><Icon name="logout" /></button>
        </div>
      </aside>
      <main className="main">
        <SchoolLogo kind="print" className="app-print-logo" />
        {auth.restartNeeded && (
          <div className="warn-box no-print"><strong>The app was updated.</strong> Please restart it so everything works: close the app's window
            (on the Mac: the Terminal window; on Windows: the black window) and start it again. On the school server it restarts by itself after UPDATE-APP.</div>
        )}
        {navDepth() > 0 && (
          <button className="link back-link no-print" onClick={() => { if (okToLeave()) history.back(); }}><Icon name="arrowLeft" size={18} /> Back</button>
        )}
        <Page key={route} sub={sub} user={auth.user} />
      </main>
      <ToastHost />
    </div>
  );
}
