import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { MessageSheet, useToast, Attachments } from '../components.jsx';
import MorningDoc, { MorningDocs, quoteUrl } from './MorningDoc.jsx';
import { addDays, today, dayLabel, hh, durText, freeHours, room, overlaps, confirmText, quoteText, money, uid, phoneKey, cityOf, CATEGORIES, catName, catIcon, categoryOf, transferState, transferLabel } from '../util.js';

export { quoteUrl };

export default function Requests({ profile, jobs, clients = [], reload }) {
  const [msg, setMsg] = useState(null);
  const [cat, setCat] = useState('all');
  const [mq, setMq] = useState(null); // request being quoted through Morning
  // Favorite clients get priority: their requests come first.
  const recs = new Map(clients.map(c => [c.key, c]));
  const who = j => recs.get(phoneKey(j.phone)) || {};
  const pending = jobs.filter(j => j.status === 'pending')
    .sort((a, b) => (!!who(b).favorite - !!who(a).favorite) || a.day.localeCompare(b.day) || a.start - b.start);
  return (
    <>
      <header className="top"><div className="bar"><div><h1>בקשות לאישור</h1>
        <p>{pending.length ? `${pending.length} לקוחות מחכים לתשובה` : 'אין בקשות שמחכות'}</p></div></div></header>
      <main>
        {pending.length > 0 && <div className="chips" role="radiogroup" aria-label="סוג בקשה">
          {[['all', 'הכל', ''], ...CATEGORIES].map(([k, t, ic]) => {
            const n = k === 'all' ? pending.length : pending.filter(j => categoryOf(j) === k).length;
            return <button key={k} role="radio" aria-checked={cat === k} className={cat === k ? 'on' : ''} onClick={() => setCat(k)}>{ic && `${ic} `}{t} ({n})</button>;
          })}
        </div>}
        {pending.length ? (cat === 'all' ? CATEGORIES.map(c => c[0]) : [cat]).map(k => {
          const group = pending.filter(j => categoryOf(j) === k);
          if (!group.length) return cat === 'all' ? null : <div className="empty" key={k}>אין בקשות מסוג {catName(k)}</div>;
          return (
            <section key={k} aria-label={catName(k)}>
              <h2 className="cat-head">{catIcon(k)} {catName(k)} <span className="muted">({group.length})</span></h2>
              {group.map(j => <Request key={j.id} job={j} who={who(j)} profile={profile} jobs={jobs} reload={reload} onMessage={setMsg} onMorning={setMq} />)}
            </section>
          );
        })
          : <div className="empty">כשלקוח יבחר שעה בקישור שלך, הבקשה תופיע כאן.<br /><a href="#/settings">לקישור שלך</a></div>}
      </main>
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      <MorningDoc req={mq} profile={profile} reload={reload} onClose={() => setMq(null)} onMessage={setMsg} />
    </>
  );
}

function Request({ job, who, profile, jobs, reload, onMessage, onMorning }) {
  const toast = useToast();
  const [day, setDay] = useState(job.day);
  const [start, setStart] = useState(job.start);
  const [dur, setDur] = useState(job.duration);
  const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState(job.price ?? '');
  const [priceNote, setPriceNote] = useState(job.priceNote || '');
  const days = Array.from({ length: 31 }, (_, i) => addDays(today(), i)).filter(k => k === job.day || freeHours(profile, jobs, k, job.id).length);
  const hours = [...new Set([...(day === job.day ? [job.start] : []), ...freeHours(profile, jobs, day, job.id)])].sort((a, b) => a - b);
  const maxDur = Math.max(1, room(profile, jobs, day, start, job.id));

  const pickDay = k => { setDay(k); const h = freeHours(profile, jobs, k, job.id); if (!h.includes(start)) setStart(h[0] ?? job.start); setDur(1); };
  const approve = async () => {
    if (overlaps(jobs, day, start, dur, job.id)) { toast('המועד הזה כבר תפוס'); return; }
    setBusy(true);
    try {
      const saved = { ...job, day, start, duration: dur, status: 'approved', kind: 'job' };
      await store.saveJob(saved); reload();
      onMessage({ title: `אישור ל${job.clientName}`, text: confirmText(profile, saved), phone: job.phone });
    } catch (e) { toast(e.message || 'השמירה נכשלה'); setBusy(false); }
  };
  // Send a price to the client; they approve it from a private link and the card updates.
  const sendQuote = async () => {
    const n = Number(String(price).replace(/[^\d.]/g, ''));
    if (!n) { toast('צריך מחיר'); return; }
    setBusy(true);
    try {
      const saved = await store.saveJob({ ...job, price: n, priceNote: priceNote.trim(), quoteStatus: 'sent', quoteToken: job.quoteToken || uid() });
      reload(); setBusy(false);
      onMessage({ title: `הצעת מחיר ל${job.clientName}`, text: quoteText(profile, { ...job, ...saved }, quoteUrl(saved.quoteToken)), phone: job.phone });
    } catch (e) { toast(e.message || 'השמירה נכשלה'); setBusy(false); }
  };
  const priceChanged = job.quoteStatus && Number(price) !== job.price;
  const setCategory = async category => {
    try { await store.saveJob({ ...job, category }); reload(); toast(`הבקשה הועברה ל${catName(category)}`); }
    catch (e) { toast(e.message || 'השמירה נכשלה'); }
  };
  const decline = async () => {
    setBusy(true);
    try { await store.saveJob({ ...job, status: 'declined' }); reload(); toast('הבקשה נדחתה והשעה התפנתה'); }
    catch (e) { toast(e.message || 'השמירה נכשלה'); setBusy(false); }
  };
  const changed = day !== job.day || start !== job.start;
  return (
    <div className={`card ${who.favorite ? 'fav' : ''}`}>
      <div className="when">{dayLabel(job.day)}, {hh(job.start)}</div>
      <div className="job pending" style={{ minHeight: 0 }}>
        <p className="cat-line"><label htmlFor={`c-${job.id}`} className="sr-only">סוג בקשה</label>
          <select id={`c-${job.id}`} className="cat-sel" value={categoryOf(job)} onChange={e => setCategory(e.target.value)}>
            {CATEGORIES.map(([k, t, ic]) => <option key={k} value={k}>{ic} {t}</option>)}
          </select></p>
        <h3>{who.name || job.clientName}{(who.city || cityOf(job.address)) && <span className="city"> · {who.city || cityOf(job.address)}</span>}<span className="tag">ממתין לאישור</span></h3>
        {(who.favorite || who.returning) && <p className="badges">{who.favorite && <span className="badge-fav">⭐ לקוח מועדף · עדיפות</span>}{who.returning && <span className="badge-ret">↻ לקוח חוזר</span>}</p>}
        {who.note && <p className="note">📝 {who.note}</p>}
        <p dir="ltr" style={{ textAlign: 'right' }}>{job.phone}</p>
        {job.address && <p>{job.address}</p>}
        {job.note && <p>״{job.note}״</p>}
        <Attachments list={job.attachments} />
        <MorningDocs job={job} />
        {transferState(job) && <p className="tr-line">↗ הועבר ל{job.transferTo.name}: {transferLabel(job)}</p>}
      </div>
      <div className="pick">
        <div><label htmlFor={`d-${job.id}`}>יום</label>
          <select id={`d-${job.id}`} value={day} onChange={e => pickDay(e.target.value)}>{days.map(k => <option key={k} value={k}>{dayLabel(k)}</option>)}</select></div>
        <div><label htmlFor={`s-${job.id}`}>שעה</label>
          <select id={`s-${job.id}`} value={start} onChange={e => { setStart(+e.target.value); setDur(1); }}>{hours.map(h => <option key={h} value={h}>{hh(h)}</option>)}</select></div>
        <div><label htmlFor={`l-${job.id}`}>משך</label>
          <select id={`l-${job.id}`} value={dur} onChange={e => setDur(+e.target.value)}>{Array.from({ length: Math.min(maxDur, 8) }, (_, i) => i + 1).map(n => <option key={n} value={n}>{durText(n)}</option>)}</select></div>
      </div>
      <div className="quote">
        <div className="pick">
          <div><label htmlFor={`p-${job.id}`}>מחיר (₪)</label>
            <input id={`p-${job.id}`} inputMode="decimal" dir="ltr" value={price} onChange={e => setPrice(e.target.value)} placeholder="0" /></div>
          <div><label htmlFor={`pn-${job.id}`}>מה כולל (לא חובה)</label>
            <input id={`pn-${job.id}`} value={priceNote} onChange={e => setPriceNote(e.target.value)} placeholder="למשל: כולל חומרים, לא כולל מע״מ" /></div>
        </div>
        <div className="quote-row">
          <QuoteState job={job} />
          <div className="row-gap" style={{ marginTop: 0 }}>
            <button type="button" className="morning-btn" disabled={busy} onClick={() => onMorning({ job, who, price, priceNote })}>🧾 מורנינג: הצעה / חשבונית</button>
            <button type="button" className="ghost" disabled={busy} onClick={sendQuote}>{!job.quoteStatus ? 'בלי מורנינג' : priceChanged ? 'עדכון מחיר בלי מורנינג' : 'שליחה שוב'}</button>
          </div>
        </div>
      </div>
      {changed && <p className="small" style={{ color: 'var(--org)', margin: '8px 0 0' }}>שינית את המועד. הלקוח יקבל את המועד החדש בהודעת האישור.</p>}
      <div className="row-gap">
        <button className="pri" disabled={busy} onClick={approve}>אישור {dayLabel(day).replace('יום ', '')}, {hh(start)}</button>
        <button className="danger" disabled={busy} onClick={decline}>דחייה</button>
      </div>
    </div>
  );
}

function QuoteState({ job }) {
  const doc = job.morning?.number ? ` · מסמך ${job.morning.number}` : '';
  if (job.quoteStatus === 'accepted') return <span className="qs ok">✓ הלקוח אישר {money(job.price)}</span>;
  if (job.quoteStatus === 'declined') return <span className="qs no">הלקוח דחה את {money(job.price)}</span>;
  if (job.quoteStatus === 'sent') return <span className="qs wait">נשלחה הצעה {money(job.price)}{doc} · ממתין ללקוח</span>;
  return <span className="muted small">עוד לא נשלח מחיר</span>;
}
