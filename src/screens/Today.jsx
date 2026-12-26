import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { DayTabs, MessageSheet } from '../components.jsx';
import MorningDoc from './MorningDoc.jsx';
import { FinishSheet, Unbilled, canFinish, docFor } from './FinishJob.jsx';
import { JobSheet, TransferAnswers, TransferSheet } from './Calendar.jsx';
import { debtors } from './Owed.jsx';
import { CostSheet, profitOf } from './Profit.jsx';
import { followed, owedSum } from './Invoices.jsx';
import { addDays, catIcon, categoryOf, dayLabel, hh, money, onWayText, phoneKey, telLink, today, waLink } from '../util.js';

// "היום שלי": the first screen. The next job with what's needed on the road, what waits for the owner, and the money both ways.
let lastBalance = null;  // shown at once when coming back to the screen
const when = k => (k === today() ? 'היום' : k === addDays(today(), 1) ? 'מחר' : dayLabel(k));
const nowHour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };

export default function Today({ profile, jobs, clients = [], reload, setProfile }) {
  const [open, setOpen] = useState(null), [fin, setFin] = useState(null), [costs, setCosts] = useState(null), [md, setMd] = useState(null), [msg, setMsg] = useState(null), [transfer, setTransfer] = useState(null);
  const [quotes, setQuotes] = useState(false), [bal, setBal] = useState(lastBalance), [balErr, setBalErr] = useState(false), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 60_000); return () => clearInterval(t); }, []);  // the next job changes with the clock
  useEffect(() => {
    let on = true;
    Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([list, rules]) => {
      const f = followed(list, rules), due = f.items.filter(x => !x.paidAt);
      lastBalance = { name: f.name, count: due.length, sum: owedSum(due) }; if (on) setBal(lastBalance);
    }).catch(() => on && setBalErr(true));
    return () => { on = false; };
  }, []);

  const h = nowHour(), mine = jobs.filter(j => j.kind !== 'block' && j.status === 'approved' && !j.finishedAt);
  const ahead = mine.filter(j => j.day > today() || (j.day === today() && j.start + j.duration > h)).sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
  const next = ahead[0], later = ahead.slice(1).filter(j => j.day === next.day);
  const waiting = jobs.filter(j => j.status === 'pending' && j.kind !== 'block'), sent = jobs.filter(j => j.quoteStatus === 'sent' && ['pending', 'approved'].includes(j.status) && !j.finishedAt);
  const fresh = waiting.filter(j => j.quoteStatus !== 'sent'), said = fresh.filter(j => j.quoteStatus === 'accepted').length;
  const owe = debtors(jobs), owed = owe.reduce((t, c) => t + c.total, 0), late = owe.filter(c => c.days >= 30).length;
  const month = jobs.filter(j => j.kind !== 'block' && j.finishedAt && j.finalPrice > 0 && j.day.slice(0, 7) === today().slice(0, 7)).map(profitOf), known = month.filter(p => p.linked), miss = month.length - known.length;
  const who = j => clients.find(c => c.key === phoneKey(j.phone)) || {};
  const bill = (j, payType) => setMd(docFor(j, who(j), payType));
  const show = j => (j.status === 'pending' ? (location.hash = '#/requests') : setOpen(j));
  return <>
    <header className="top"><div className="bar"><div><h1>היום שלי</h1><p>{dayLabel(today())}</p></div></div></header>
    <main className="my-day">
      <DayTabs on="today" />
      {next ? <section className="next-job" aria-label="העבודה הבאה">
        <p className="nj-when"><b>{next.day === today() && next.start <= h ? 'עכשיו' : 'העבודה הבאה'}</b><span>{when(next.day)}, {hh(next.start)}–{hh(next.start + next.duration)}</span></p>
        <button className="ghost nj-main" onClick={() => setOpen(next)}><b>{next.clientName || next.title || 'עבודה'}</b><span>{catIcon(categoryOf(next))} {next.title || next.note}</span>{next.address && <span>{next.address}</span>}</button>
        <div className="nj-acts">
          {next.address && <a className="btn" href={`https://waze.com/ul?q=${encodeURIComponent(next.address)}&navigate=yes`} target="_blank" rel="noopener">ניווט</a>}
          {next.phone && <a className="btn" href={telLink(next.phone)}>חיוג</a>}
          {next.phone && <a className="btn" href={waLink(next.phone, onWayText(profile, next))} target="_blank" rel="noopener">אני בדרך</a>}
        </div>
        {canFinish(next) && <button className="nj-fin" onClick={() => setFin(next)}>✓ סיימתי</button>}
      </section> : <div className="empty">אין עבודות קרובות ביומן.</div>}
      {later.length > 0 && <section className="nj-later" aria-label="אחר כך"><h2>אחר כך {when(next.day)}</h2><ul>{later.map(j => <li key={j.id}><button className="ghost" onClick={() => setOpen(j)}><b>{hh(j.start)}</b><span>{j.clientName || j.title}<small className="muted">{[j.clientName && j.title, j.address].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul></section>}

      <h2 className="day-h">מה מחכה</h2>
      <TransferAnswers jobs={jobs} profile={profile} reload={reload} onMessage={setMsg} onTransfer={setTransfer} />
      <Unbilled jobs={jobs} onBill={j => bill(j)} onFinish={setFin} onOpen={setOpen} reload={reload} />
      <ul className="day-wait">
        <li><a href="#/requests"><span><b>בקשות לטיפול</b><small className="muted">{!fresh.length ? 'אין בקשות חדשות' : said ? `${said === 1 ? 'לקוח אחד כבר אישר' : `${said} לקוחות כבר אישרו`} את המחיר` : 'מחכות למחיר או לאישור שלך'}</small></span><b className={fresh.length ? 'n' : 'n zero'}>{fresh.length}</b></a></li>
        <li><button className="ghost" disabled={!sent.length} aria-expanded={quotes} onClick={() => setQuotes(!quotes)}><span><b>הצעות מחיר בלי תשובה</b><small className="muted">{sent.length ? `סה"כ ${money(sent.reduce((t, j) => t + (j.price || 0), 0))} · ${quotes ? 'סגירה ▲' : 'פירוט ▼'}` : 'אין הצעות פתוחות'}</small></span><b className={sent.length ? 'n' : 'n zero'}>{sent.length}</b></button>
          {quotes && sent.length > 0 && <ul>{sent.map(j => <li key={j.id}><button className="ghost" onClick={() => show(j)}><span>{j.clientName || j.title}<small className="muted">{j.title || j.note} · {dayLabel(j.day)}</small></span><b>{money(j.price || 0)}</b></button></li>)}</ul>}</li>
      </ul>

      <h2 className="day-h">כסף</h2>
      <div className="day-money">
        <a href="#/clients/owed"><small>חייבים לך</small><b>{money(Math.round(owed * 100) / 100)}</b><small className="muted">{!owe.length ? 'אין חובות פתוחים' : `${owe.length === 1 ? 'לקוח אחד' : `${owe.length} לקוחות`}${late ? ` · ${late} מעל 30 יום` : ''}`}</small></a>
        <a href="#/invoices"><small>אתה חייב</small><b>{bal ? (bal.name ? money(Math.round(bal.sum * 100) / 100) : '–') : balErr ? '–' : '…'}</b><small className="muted">{bal ? (!bal.name ? 'צריך לבחור ספק בחשבוניות' : `${bal.name} · ${!bal.count ? 'הכול שולם' : bal.count === 1 ? 'חשבונית אחת' : `${bal.count} חשבוניות`}`) : balErr ? 'לא נטען כרגע' : 'טוען'}</small></a>
        <a className="wide" href="#/profit"><small>רווח מעבודות החודש</small><b>{known.length ? money(Math.round(known.reduce((t, p) => t + p.left, 0) * 100) / 100) : '–'}</b><small className="muted">{!month.length ? 'עוד לא נסגרו עבודות החודש' : miss ? `${miss === 1 ? 'לעבודה אחת' : `ל-${miss} עבודות`} חסר שיוך חומרים` : 'אחרי חומרים ומע"מ'}</small></a>
      </div>
    </main>
    <JobSheet job={open} profile={profile} jobs={jobs} onClose={() => setOpen(null)} reload={reload} onMessage={setMsg} onCosts={j => { setOpen(null); setCosts(j); }} onFinish={j => { setOpen(null); setFin(j); }} onBill={j => { setOpen(null); bill(j); }} onTransfer={j => { setOpen(null); setTransfer(j); }}
      onMorning={j => { setOpen(null); setMd({ job: j, who: who(j), price: j.price, priceNote: j.priceNote, type: 320 }); }} />
    <CostSheet job={costs} jobs={jobs} onClose={() => setCosts(null)} reload={reload} />
      <FinishSheet job={fin} profile={profile} jobs={jobs} onClose={() => setFin(null)} reload={reload} onBill={bill} />
    <MorningDoc req={md} profile={profile} reload={reload} onClose={() => setMd(null)} onMessage={setMsg} />
    <TransferSheet job={transfer} profile={profile} setProfile={setProfile} onClose={() => setTransfer(null)} reload={reload} />
    <MessageSheet msg={msg} onClose={() => setMsg(null)} />
  </>;
}
