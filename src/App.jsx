import { useCallback, useEffect, useState } from 'react';
import * as store from './store.js';
import { ToastProvider, Icon } from './components.jsx';
import Calendar from './screens/Calendar.jsx';
import Today from './screens/Today.jsx';
import Profit from './screens/Profit.jsx';
import Requests from './screens/Requests.jsx';
import Clients from './screens/Clients.jsx';
import Settings from './screens/Settings.jsx';
import Booking from './screens/Booking.jsx';
import Money from './screens/Money.jsx';
import Plus from './Plus.jsx';
import Login from './screens/Login.jsx';
import Quote from './screens/Quote.jsx';
import Transfer from './screens/Transfer.jsx';
import Invoices from './screens/Invoices.jsx';
import { CompareScreen } from './screens/InvoiceCompare.jsx';
import PriceList from './screens/PriceList.jsx';
import { clientsToSave } from './util.js';
import { useNewInvoices } from './newInvoices.jsx';
import * as lock from './lock.js';
import { LogoMark } from './components.jsx';

// Routes live in the hash so the app works on any static host: #/ (today), #/calendar, #/requests, #/clients, #/settings, #/book/<slug>, #/quote/<token>, #/transfer/<token>
const readRoute = () => (location.hash.replace(/^#\/?/, '') || 'today').split('/');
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
  return <ToastProvider>{route[0] === 'book' ? <Booking slug={arg} /> : route[0] === 'quote' ? <Quote token={arg} /> : route[0] === 'transfer' ? <Transfer token={arg} /> : <Owner page={route[0]} sub={route[1] || ''} />}</ToastProvider>;
}

function Owner({ page, sub }) {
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
  const reload = useCallback(() => Promise.all([store.listJobs(), store.listClients()]).then(async ([j, c]) => {
    setJobs(j); setClients(c);
    const more = clientsToSave(j, c); if (!more.add.length && !more.fill.length) return;
    try { await store.keepClients(more); setClients(await store.listClients()); } catch { /* tried again on the next load */ }
  }).catch(e => setError(e.message)).finally(() => window.splash?.(100)), []);
  useEffect(() => { if (!user || !profile) return; reload(); return store.watchJobs(reload); }, [user, profile, reload]);
  // while the app is open and in view, the owner counts as having seen new requests
  useEffect(() => {
    if (!user || !profile) return;
    const seen = () => { if (document.visibilityState === 'visible') store.touchSeen().catch(() => {}); };
    seen(); const t = setInterval(seen, 60_000); document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [user, profile]);

  const news = useNewInvoices(!!(user && profile)), [files, setFiles] = useState(null);  // files: PDFs on their way to the invoices screen
  const [locked, setLocked] = useState(lock.isLocked);
  useEffect(() => lock.watchAway(() => setLocked(true)), []);
  useEffect(() => { if (user === null) { lock.markUnlocked(); setLocked(false); } }, [user]);  // a password login is enough
  // the loading screen in index.html covers this wait: signed in (40→65%), profile (65→85%), the day's jobs (100%)
  useEffect(() => { if (user !== undefined) window.splash?.(user ? 65 : 100); }, [user]);
  useEffect(() => { if (profile !== undefined) window.splash?.(profile ? 85 : 100); }, [profile]);
  if (user === undefined || (user && profile === undefined)) return null;
  if (!user) return <Login />;
  if (locked) return <LockScreen onOpen={() => setLocked(false)} />;
  if (!profile) return <Settings onboarding profile={null} onSaved={setProfile} />;

  const pending = jobs.filter(j => j.status === 'pending' && j.kind !== 'block' && j.quoteStatus !== 'sent').length;
  const props = { sub, profile, jobs, clients, reload, setProfile, news, files, onFiles: setFiles };
  const screens = { today: Today, money: Money, profit: Profit, calendar: Calendar, requests: Requests, invoices: Invoices, compare: CompareScreen, prices: PriceList, clients: Clients, settings: Settings };
  const at = !screens[page] ? 'today' : page === 'clients' && sub === 'owed' ? 'owed' : page, Screen = screens[page] || Today;
  // On a phone: four places and the + between them. On a computer there is room for every screen, so the rest join the side bar.
  const under = { owed: 'money', invoices: 'money', profit: 'money', compare: 'money', prices: 'money', clients: 'today', settings: 'today' };
  const link = (id, label, icon, n, wide) => <a key={id} href={`#/${id === 'today' ? '' : id === 'owed' ? 'clients/owed' : id}`} className={[wide && 'wide', at === id && 'on', under[at] === id && 'near'].filter(Boolean).join(' ')} aria-current={at === id ? 'page' : undefined}>
    <Icon name={icon} /><span>{label}</span>{n > 0 && <i className="badge">{n}</i>}</a>;
  return (
    <div className="app">
      {store.mode === 'local' && <div className="demo">מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה</div>}
      {error && <div className="demo" role="alert">{error}</div>}
      <FaceOffer />
      <Screen {...props} />
      <nav className="nav" aria-label="ניווט">
        <div className="nav-brand"><LogoMark size={40} /><b>MOR ELECTRIC</b></div>
        {link('today', 'בית', 'home')}
        {link('calendar', 'יומן', 'cal')}
        <Plus {...props} />
        {link('requests', 'בקשות', 'inbox', pending)}
        {link('money', 'כסף', 'coin', news.items.length)}
        {link('owed', 'מי חייב לי', 'people', 0, true)}
        {link('invoices', 'חשבוניות', 'doc', news.items.length, true)}
        {link('profit', 'רווח לעבודה', 'chart', 0, true)}
        {link('prices', 'מחירון', 'tag', 0, true)}
        {link('compare', 'השוואה', 'scale', 0, true)}
        {link('clients', 'לקוחות', 'people', 0, true)}
        {link('settings', 'הגדרות', 'gear', 0, true)}
      </nav>
    </div>
  );
}

// Shown when the Face ID lock is on: asks the phone to recognise the owner, or falls back to the password.
function LockScreen({ onOpen }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async auto => {
    setBusy(true); setErr('');
    try { await lock.unlock(); onOpen(); }
    catch (e) { if (auto !== true) setErr(e?.name === 'NotAllowedError' ? 'הזיהוי בוטל או לא הצליח. נסה שוב.' : 'הזיהוי לא זמין כרגע. אפשר להיכנס עם סיסמה.'); }
    setBusy(false);
  };
  useEffect(() => {  // ask as soon as the loading screen has gone
    const t = setInterval(() => { if (!document.getElementById('splash')) { clearInterval(t); go(true); } }, 150);
    return () => clearInterval(t);
  }, []); // eslint-disable-line
  const withPassword = async () => { lock.disableLock(); await store.signOut(); };
  return (
    <div className="lock">
      <LogoMark size={84} />
      <h1>MOR ELECTRIC</h1>
      <button className="pri" disabled={busy} onClick={() => go()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5a3.5 3.5 0 0 0 5 0"/></svg>
        {busy ? 'מזהה…' : `כניסה עם ${lock.lockName}`}
      </button>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="ghost small" onClick={withPassword}>כניסה עם סיסמה במקום</button>
    </div>
  );
}

// Right after a password sign-in on a phone without Face ID sign-in: one tap to turn it on
function FaceOffer() {
  const [show, setShow] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { if (sessionStorage.getItem('mor-offer-face') && !store.passkeyHere()) lock.lockSupported().then(ok => { setShow(ok); if (ok) store.passkeyPrepare('register'); }); }, []);
  if (!show) return null;
  const close = () => { sessionStorage.removeItem('mor-offer-face'); setShow(false); };
  const on = async () => {
    setBusy(true); setErr('');
    try { await store.passkeyRegister(); close(); }
    catch (e) { store.passkeyPrepare('register'); setErr(e?.name === 'NotAllowedError' ? 'הזיהוי בוטל. נסה שוב.' : `ההפעלה נכשלה (${e?.name && e.name !== 'Error' ? e.name + ': ' : ''}${e?.message || 'שגיאה'})`); }
    setBusy(false);
  };
  return (
    <div className="face-offer" role="dialog" aria-modal="true" aria-label={`כניסה עם ${lock.lockName}`}>
      <div className="face-offer-box">
        <LogoMark size={72} />
        <h2>צעד אחרון: כניסה עם {lock.lockName}</h2>
        <p className="muted">לחיצה אחת, והטלפון שומר מפתח כניסה. מהפעם הבאה {lock.lockName} יהיה ברירת המחדל, בלי מייל וסיסמה.</p>
        <button className="pri wide" disabled={busy} onClick={on}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5a3.5 3.5 0 0 0 5 0"/></svg>
          {busy ? 'מזהה…' : `הפעלת ${lock.lockName}`}
        </button>
        {err && <p className="err small">{err}</p>}
        <p className="muted small">אם האייפון שואל "לשמור מפתח גישה?", מאשרים.</p>
        <button className="ghost small" onClick={close}>לא עכשיו</button>
      </div>
    </div>
  );
}
