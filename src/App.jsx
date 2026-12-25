import { useCallback, useEffect, useState } from 'react';
import * as store from './store.js';
import { ToastProvider, Icon } from './components.jsx';
import Calendar from './screens/Calendar.jsx';
import Requests from './screens/Requests.jsx';
import Clients from './screens/Clients.jsx';
import Settings from './screens/Settings.jsx';
import Booking from './screens/Booking.jsx';
import Login from './screens/Login.jsx';
import Quote from './screens/Quote.jsx';
import Transfer from './screens/Transfer.jsx';
import Invoices from './screens/Invoices.jsx';

// Routes live in the hash so the app works on any static host: #/, #/requests, #/clients, #/settings, #/book/<slug>, #/quote/<token>, #/transfer/<token>
const readRoute = () => (location.hash.replace(/^#\/?/, '') || 'calendar').split('/');
function useRoute() {
  const [r, setR] = useState(readRoute);
  useEffect(() => { const f = () => setR(readRoute()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}

export default function App() {
  const route = useRoute();
  const arg = decodeURIComponent(route[1] || '');
  const own = !['book', 'quote', 'transfer'].includes(route[0]);
  useEffect(() => { if (!own) window.splash?.(100); }, [own]);  // client pages show their own loading
  return <ToastProvider>{route[0] === 'book' ? <Booking slug={arg} /> : route[0] === 'quote' ? <Quote token={arg} /> : route[0] === 'transfer' ? <Transfer token={arg} /> : <Owner page={route[0]} />}</ToastProvider>;
}

function Owner({ page }) {
  const [user, setUser] = useState(undefined);
  const [profile, setProfile] = useState(undefined);
  const [jobs, setJobs] = useState([]);
  const [clients, setClients] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => { store.getUser().then(setUser); return store.onAuth(setUser); }, []);
  useEffect(() => {
    if (!user) return;
    store.getProfile().then(setProfile).catch(e => setError(e.message));
  }, [user]);
  const reload = useCallback(() => Promise.all([store.listJobs(), store.listClients()]).then(([j, c]) => { setJobs(j); setClients(c); }).catch(e => setError(e.message)).finally(() => window.splash?.(100)), []);
  useEffect(() => { if (!user || !profile) return; reload(); return store.watchJobs(reload); }, [user, profile, reload]);
  // while the app is open and in view, the owner counts as having seen new requests
  useEffect(() => {
    if (!user || !profile) return;
    const seen = () => { if (document.visibilityState === 'visible') store.touchSeen().catch(() => {}); };
    seen(); const t = setInterval(seen, 60_000); document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [user, profile]);

  // the loading screen in index.html covers this wait: signed in (40→65%), profile (65→85%), the day's jobs (100%)
  useEffect(() => { if (user !== undefined) window.splash?.(user ? 65 : 100); }, [user]);
  useEffect(() => { if (profile !== undefined) window.splash?.(profile ? 85 : 100); }, [profile]);
  if (user === undefined || (user && profile === undefined)) return null;
  if (!user) return <Login />;
  if (!profile) return <Settings onboarding profile={null} onSaved={setProfile} />;

  const pending = jobs.filter(j => j.status === 'pending').length;
  const props = { profile, jobs, clients, reload, setProfile };
  const screens = { calendar: Calendar, requests: Requests, invoices: Invoices, clients: Clients, settings: Settings };
  const Screen = screens[page] || Calendar;
  const tabs = [['calendar', 'יומן', 'cal'], ['requests', 'בקשות', 'inbox'], ['invoices', 'חשבוניות', 'doc'], ['clients', 'לקוחות', 'people'], ['settings', 'הגדרות', 'gear']];
  return (
    <div className="app">
      {store.mode === 'local' && <div className="demo">מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה</div>}
      {error && <div className="demo" role="alert">{error}</div>}
      <Screen {...props} />
      <nav className="nav" aria-label="ניווט">
        {tabs.map(([id, label, icon]) => (
          <a key={id} href={`#/${id === 'calendar' ? '' : id}`} className={(screens[page] ? page : 'calendar') === id ? 'on' : ''}
            aria-current={(screens[page] ? page : 'calendar') === id ? 'page' : undefined}>
            <Icon name={icon} />{label}
            {id === 'requests' && pending > 0 && <span className="badge">{pending}</span>}
          </a>
        ))}
      </nav>
    </div>
  );
}
