import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { LogoMark } from '../components.jsx';
import { dayLabel, hh, money, telLink } from '../util.js';

// The page a client opens from a price offer. No login; the token in the link is the key.
export default function Quote({ token }) {
  const [q, setQ] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => store.publicQuote(token).then(setQ).catch(() => setQ(null));
  useEffect(() => { load(); }, [token]); // eslint-disable-line

  if (q === undefined) return <div className="center muted">טוען…</div>;
  if (!q) return <div className="center"><h1>ההצעה לא נמצאה</h1><p className="muted">כדאי לבדוק עם בעל המקצוע שהקישור נכון.</p></div>;

  const answer = async accept => {
    setBusy(true); setErr('');
    try { await store.quoteRespond(token, accept); await load(); }
    catch (e) { setErr(e.message === 'not open' ? 'ההצעה הזו כבר לא פתוחה לתשובה.' : 'השליחה נכשלה. נסו שוב.'); await load(); }
    setBusy(false);
  };
  const closed = q.status === 'declined' || q.status === 'transferred';
  return (
    <div className="booking">
      <header className="top"><div className="bar"><div className="who"><LogoMark size={46} /><div><h1>{q.business}</h1><p>{q.trade ? `${q.trade} · ` : ''}הצעת מחיר</p></div></div></div></header>
      <main>
        <div className="quote-page">
          <p style={{ fontSize: 18, margin: '0 0 12px' }}>{q.clientName ? `היי ${q.clientName}, ` : ''}זו ההצעה לעבודה שביקשת:</p>
          <div className="sum">
            <div>{dayLabel(q.day)}, {hh(q.start)}{q.address ? ` · ${q.address}` : ''}</div>
            <div className="big">{money(q.price)}</div>
            {q.priceNote && <p>{q.priceNote}</p>}
          </div>
          {closed ? <div className="empty">העבודה הזו כבר לא פעילה. לשאלות אפשר לפנות ל{q.business}.</div>
            : q.quoteStatus === 'accepted' ? <div className="done" role="status"><h2>תודה, ההצעה אושרה</h2><p>{q.business} קיבל/ה את האישור. אישור סופי של המועד יגיע בוואטסאפ.</p></div>
            : q.quoteStatus === 'declined' ? <div className="done no" role="status"><h2>ההצעה לא אושרה</h2><p>עדכנו את {q.business}. אם תרצו לדבר על זה, אפשר להתקשר.</p></div>
            : <>
              <p className="muted">המועד נקבע סופית אחרי אישור ההצעה ואישור של בעל המקצוע.</p>
              <div className="row-gap">
                <button className="pri" disabled={busy} onClick={() => answer(true)}>אישור ההצעה</button>
                <button className="danger" disabled={busy} onClick={() => answer(false)}>לא מתאים לי</button>
              </div>
            </>}
          <p className="err" role="alert">{err}</p>
          {q.phone && <p className="small muted">שאלות? <a href={telLink(q.phone)}>התקשרו ל{q.business}</a></p>}
        </div>
      </main>
    </div>
  );
}
