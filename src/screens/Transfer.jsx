import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { LogoMark } from '../components.jsx';
import { dayLabel, hh, telLink, waLink } from '../util.js';

// The page a colleague opens from a handed-over job. No login; the token in the link is the key.
// Opening it tells the owner the message was seen; the colleague accepts or declines, with an optional note.
export default function Transfer({ token }) {
  const [t, setT] = useState(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => store.publicTransfer(token).then(setT).catch(() => setT(null));
  useEffect(() => { load(); }, [token]); // eslint-disable-line

  if (t === undefined) return <div className="center muted">טוען…</div>;
  if (!t) return <div className="center"><h1>העבודה לא נמצאה</h1><p className="muted">כדאי לבדוק עם מי ששלח את הקישור שהוא נכון.</p></div>;

  const answer = async accept => {
    setBusy(true); setErr('');
    try { await store.transferRespond(token, accept, note.trim()); await load(); }
    catch (e) { setErr(e.message === 'not open' ? 'העבודה הזו כבר לא פתוחה לתשובה.' : 'השליחה נכשלה. נסו שוב.'); await load(); }
    setBusy(false);
  };
  const open = (t.state === 'sent' || t.state === 'seen') && (t.status === 'pending' || t.status === 'approved');
  const first = (t.colleague || '').split(' ')[0];
  return (
    <div className="booking">
      <header className="top"><div className="bar"><div className="who"><LogoMark size={46} /><div><h1>{t.business}</h1><p>העברת עבודה</p></div></div></div></header>
      <main>
        <div className="quote-page">
          <p style={{ fontSize: 18, margin: '0 0 12px' }}>{first ? `היי ${first}, ` : ''}{t.business} מבקש להעביר אליך עבודה:</p>
          <div className="sum">
            <div className="big" style={{ fontSize: 24 }}>{dayLabel(t.day)}, {hh(t.start)} עד {hh(t.start + t.duration)}</div>
            {t.what && <p><b>מה צריך:</b> {t.what}</p>}
            {t.note && <p><b>הערה של הלקוח:</b> {t.note}</p>}
            {t.address && <p><b>כתובת:</b> {t.address}</p>}
          </div>
          {t.state === 'accepted' ? <div className="done" role="status">
              <h2>מעולה, העבודה אצלך</h2>
              <p>{t.business} קיבל את האישור ויעדכן את הלקוח.</p>
              {(t.clientName || t.clientPhone) && <p><b>הלקוח:</b> {t.clientName}{t.clientPhone && <> · <span dir="ltr">{t.clientPhone}</span></>}</p>}
              <div className="row-gap">
                {t.clientPhone && <a className="btn pri" href={telLink(t.clientPhone)}>התקשרות ללקוח</a>}
                {t.clientPhone && <a className="btn" href={waLink(t.clientPhone, `היי ${(t.clientName || '').split(' ')[0]}, כאן ${t.colleague}. אגיע לעבודה ${dayLabel(t.day)} ב-${hh(t.start)}, במקום ${t.business}.`)} target="_blank" rel="noopener">וואטסאפ ללקוח</a>}
                {t.address && <a className="btn" href={`https://waze.com/ul?q=${encodeURIComponent(t.address)}`} target="_blank" rel="noopener">ניווט</a>}
              </div>
            </div>
            : t.state === 'declined' ? <div className="done no" role="status"><h2>התשובה נשלחה</h2><p>עדכנו את {t.business} שהעבודה לא מתאימה. תודה על התשובה המהירה.</p></div>
            : !open ? <div className="empty">העבודה הזו כבר לא פעילה. לשאלות אפשר לפנות ל{t.business}.</div>
            : <>
              <label htmlFor="tr-note">הערה ל{t.business} (לא חובה)</label>
              <input id="tr-note" value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="למשל: אגיע בסביבות 10:30" />
              <div className="row-gap">
                <button className="pri" disabled={busy} onClick={() => answer(true)}>✓ העבודה אצלי</button>
                <button className="danger" disabled={busy} onClick={() => answer(false)}>לא מתאים לי</button>
              </div>
              <p className="small muted">פרטי הלקוח יופיעו כאן אחרי האישור.</p>
            </>}
          <p className="err" role="alert">{err}</p>
          {t.ownerPhone && <p className="small muted">שאלות? <a href={telLink(t.ownerPhone)}>התקשרו ל{t.business}</a></p>}
        </div>
      </main>
    </div>
  );
}
