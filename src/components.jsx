import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { waLink, telLink } from './util.js';
import * as store from './store.js';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [msg, setMsg] = useState('');
  const t = useRef();
  const show = m => { setMsg(m); clearTimeout(t.current); t.current = setTimeout(() => setMsg(''), 2800); };
  return <ToastCtx.Provider value={show}>{children}{msg && <div className="toast" role="status">{msg}</div>}</ToastCtx.Provider>;
}

// Bottom sheet built on <dialog>, so focus and Escape work for free.
export function Sheet({ open, onClose, children, label }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal(); else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={label} onClose={onClose}
      onClick={e => { if (e.target === ref.current) onClose(); }}>
      {open && children}
    </dialog>
  );
}

export function copy(text, toast) {
  if (!navigator.clipboard) { toast('ההעתקה לא זמינה כאן'); return; }
  navigator.clipboard.writeText(text).then(() => toast('הועתק'), () => toast('ההעתקה נחסמה'));
}

// The first tab holds two screens: the day at a glance and the full calendar.
export const DayTabs = ({ on }) => <div className="seg-nav" role="tablist">{[['today', 'היום שלי', '#/'], ['calendar', 'יומן', '#/calendar']].map(([k, t, href]) => <a key={k} role="tab" aria-selected={on === k} className={on === k ? 'on' : ''} href={href}>{t}</a>)}</div>;

// A ready message to a client: WhatsApp, copy, call.
export function MessageSheet({ msg, onClose }) {
  const toast = useToast();
  return (
    <Sheet open={!!msg} onClose={onClose} label="הודעה ללקוח">
      {msg && <>
        <h3>{msg.title}</h3>
        <div className="msg">{msg.text}</div>
        <div className="row-gap">
          <a className="btn pri" href={waLink(msg.phone, msg.text)} target="_blank" rel="noopener">שליחה בוואטסאפ</a>
          <button type="button" onClick={() => copy(msg.text, toast)}>העתקה</button>
          <a className="btn" href={telLink(msg.phone)}>חיוג</a>
          <button type="button" className="ghost" onClick={onClose}>סגירה</button>
        </div>
        <p className="muted small" dir="ltr" style={{ textAlign: 'right' }}>{msg.phone}</p>
      </>}
    </Sheet>
  );
}

const paths = {
  cal: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  inbox: 'M4 13h4l2 3h4l2-3h4M5 5h14l1 8v6H4v-6z',
  doc: 'M14 3H7a1 1 0 00-1 1v16a1 1 0 001 1h10a1 1 0 001-1V7zM14 3v4h4M9 12h6M9 16h6',
  tag: 'M3 11V4a1 1 0 011-1h7l9.5 9.5a1.5 1.5 0 010 2.1l-5.9 5.9a1.5 1.5 0 01-2.1 0zM7.5 7.5h.01',
  scale: 'M12 4v16M7 20h10M5 7h14M5 7l-3 6a3 3 0 006 0zM19 7l-3 6a3 3 0 006 0zM12 4a1 1 0 100-2 1 1 0 000 2z',
  people: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 10a3 3 0 100-6 3 3 0 000 6zM21 19v-1a4 4 0 00-3-3.9M15.5 4.1a3 3 0 010 5.8',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
};
export const Icon = ({ name }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
);

// MOR Electric mark, drawn as SVG so it stays sharp and follows light and dark themes.
// The MOR ELECTRIC mark (white tile, charcoal frame and M, copper dot) with the name under it.
export const LogoMark = ({ size }) => (
  <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
    <rect width="100" height="100" rx="24" fill="#FFFFFF" />
    <rect x="9" y="9" width="82" height="82" rx="17" fill="none" stroke="#2E3440" strokeWidth="1.2" />
    <path d="M39 60 L39 37 L50 53 L61 37 L61 60" fill="none" stroke="#2E3440" strokeWidth="1.5" strokeLinejoin="miter" />
    <circle cx="50" cy="71" r="5.5" fill="#D4874A" opacity="0.3" />
    <circle cx="50" cy="71" r="3" fill="#D4874A" />
  </svg>
);
export const Logo = ({ className }) => (
  <svg className={className} viewBox="0 0 200 190" role="img" aria-label="MOR Electric">
    <g transform="translate(46 0) scale(1.08)">
      <rect width="100" height="100" rx="24" fill="#FFFFFF" />
      <rect x="9" y="9" width="82" height="82" rx="17" fill="none" stroke="#2E3440" strokeWidth="1.2" />
      <path d="M39 60 L39 37 L50 53 L61 37 L61 60" fill="none" stroke="#2E3440" strokeWidth="1.5" strokeLinejoin="miter" />
      <circle cx="50" cy="71" r="5.5" fill="#D4874A" opacity="0.3" />
      <circle cx="50" cy="71" r="3" fill="#D4874A" />
    </g>
    <text x="104" y="146" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="19" letterSpacing="9" fill="currentColor" direction="ltr">MOR</text>
    <text x="102" y="174" textAnchor="middle" fontFamily="'Helvetica Neue', Arial, sans-serif" fontSize="14" letterSpacing="4.5" fill="#D4874A" direction="ltr">ELECTRIC</text>
  </svg>
);

// Photos and videos a client attached: thumbnails, tap to view full size.
export function Attachments({ list }) {
  const [urls, setUrls] = useState([]);
  const [view, setView] = useState(null);
  const key = (list || []).map(a => a.path).join('|');
  useEffect(() => {
    let off = false;
    Promise.all((list || []).map(a => store.attachmentUrl(a).catch(() => null))).then(u => { if (!off) setUrls(u); });
    return () => { off = true; };
  }, [key]); // eslint-disable-line
  if (!list?.length) return null;
  return (
    <>
      <div className="thumbs">
        {list.map((a, i) => (
          <button type="button" key={a.path} className="thumb" onClick={() => urls[i] && setView({ ...a, url: urls[i] })} aria-label={a.type === 'video' ? 'צפייה בסרטון' : 'צפייה בתמונה'}>
            {!urls[i] ? <span className="muted small">{urls.length ? 'לא זמין' : '…'}</span>
              : a.type === 'video' ? <><video src={urls[i]} muted preload="metadata" /><span className="play" aria-hidden="true">▶</span></>
              : <img src={urls[i]} alt="" loading="lazy" />}
          </button>
        ))}
      </div>
      <Sheet open={!!view} onClose={() => setView(null)} label="צפייה">
        {view && <>
          <div className="viewer">{view.type === 'video' ? <video src={view.url} controls autoPlay playsInline /> : <img src={view.url} alt={view.name || ''} />}</div>
          <div className="row-gap"><a className="btn" href={view.url} download={view.name || true} target="_blank" rel="noopener">הורדה</a><button className="ghost" onClick={() => setView(null)}>סגירה</button></div>
        </>}
      </Sheet>
    </>
  );
}
