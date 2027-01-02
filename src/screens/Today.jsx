import { useEffect, useState } from 'react';
import { Icon, WazeBtn } from '../components.jsx';
import { Unbilled, canFinish } from './FinishJob.jsx';
import { TransferAnswers } from './Calendar.jsx';
import { debtors } from './Owed.jsx';
import { NewInvoices } from '../newInvoices.jsx';
import { useJobSheets } from '../jobSheets.jsx';
import { useMoney } from '../useMoney.js';
import { addDays, buildClients, dayLabel, hh, money, onWayText, telLink, today, waLink } from '../util.js';

// The home screen: the next job, then a band for each part of the app with what waits there.
const when = k => (k === today() ? 'היום' : k === addDays(today(), 1) ? 'מחר' : dayLabel(k));
const nowHour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

// A band for each part: what waits for an answer gets a full row with its number drawn large, the rest share one quiet row.
const Band = ({ id, href, title, sub, n = 0 }) => <a className={`b-${id}${n > 0 ? ' hot' : ''}`} href={href}>{n > 0 && <i>{n}</i>}<span><b>{title}</b><small>{sub}</small></span></a>;

export default function Today(props) {
  const { profile, jobs, clients = [], reload, news } = props;
  const act = useJobSheets(props), [m] = useMoney(), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 60_000); return () => clearInterval(t); }, []);  // the next job changes with the clock

  const h = nowHour(), booked = jobs.filter(j => j.kind !== 'block' && j.status === 'approved'), mine = booked.filter(j => !j.finishedAt);
  const ahead = mine.filter(j => j.day > today() || (j.day === today() && j.start + j.duration > h)).sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
  const next = ahead[0], later = ahead.slice(1).filter(j => j.day === next.day);
  const waiting = jobs.filter(j => j.status === 'pending' && j.kind !== 'block'), fresh = waiting.filter(j => j.quoteStatus !== 'sent');
  const owe = debtors(jobs), owed = owe.reduce((t, c) => t + c.total, 0);
  const on = k => booked.filter(j => j.day === k).length, d0 = on(today()), d1 = on(addDays(today(), 1));
  const plan = d0 ? `היום ${count(d0, 'עבודה אחת', 'עבודות')}` : d1 ? `מחר ${count(d1, 'עבודה אחת', 'עבודות')}` : 'אין עבודות היום ומחר';
  const people = buildClients(jobs, clients).length, fewer = Number(localStorage.getItem('mor-disc-gone')) || 0;  // counted by the comparison screen
  const first = (profile.name || '').trim().split(/\s+/)[0];
  const bands = [
    { id: 'requests', href: '#/requests', title: 'בקשות', n: fresh.length, sub: fresh.length ? 'מחכות לתשובה' : waiting.length ? 'מחכות ללקוח' : 'אין חדשות' },
    { id: 'owed', href: '#/clients/owed', title: 'מי חייב לי', n: owe.length, sub: owe.length ? money(Math.round(owed * 100) / 100) : 'אין חובות' },
    { id: 'invoices', href: '#/invoices', title: 'חשבוניות', n: news.items.length || m?.bills || 0, sub: news.items.length ? 'חדשות מהמייל' : m?.bills ? 'לטיפול' : 'הכול מעודכן' },
    { id: 'calendar', href: '#/calendar', title: 'יומן', sub: next ? `${when(next.day)} ב-${hh(next.start)}` : 'היומן פנוי' },
    { id: 'prices', href: fewer ? '#/compare' : '#/prices', title: 'ספקים', n: fewer, sub: fewer ? 'הנחות בוטלו' : 'מחירון והשוואה' },
    { id: 'clients', href: '#/clients', title: 'לקוחות', sub: count(people, 'לקוח אחד', 'לקוחות') },
  ];
  return <>
    <header className="top"><div className="bar"><div><h1>שלום{first && ` ${first}`}</h1><p>{dayLabel(today())} · {plan}</p></div><a className="icon-btn gear" href="#/settings" aria-label="הגדרות"><Icon name="gear" /></a></div></header>
    <main className="my-day home">
      {next ? <section className="next-job" aria-label="העבודה הבאה">
        <p className="nj-when"><b>{next.day === today() && next.start <= h ? 'עכשיו' : 'העבודה הבאה'}</b><span>{when(next.day)}, {hh(next.start)}–{hh(next.start + next.duration)}</span></p>
        <button className="ghost nj-main" onClick={() => act.open(next)}><b>{next.clientName || next.title || 'עבודה'}</b><span>{next.title || next.note}</span>{next.address && <span>{next.address}</span>}</button>
        <div className="nj-acts">
          {next.address && <WazeBtn address={next.address} />}
          {next.phone && <a className="btn" href={telLink(next.phone)}>חיוג</a>}
          {next.phone && <a className="btn" href={waLink(next.phone, onWayText(profile, next))} target="_blank" rel="noopener">אני בדרך</a>}
        </div>
        {canFinish(next) && <button className="nj-fin" onClick={() => act.finish(next)}>✓ סיימתי</button>}
      </section> : <div className="empty">אין עבודות קרובות ביומן.</div>}
      <nav className="bands" aria-label="חלקי המערכת">
        {[...bands].sort((a, b) => (b.n > 0) - (a.n > 0)).map(b => <Band key={b.id} {...b} />)}
      </nav>
      {later.length > 0 && <section className="nj-later" aria-label="אחר כך"><h2>אחר כך {when(next.day)}</h2><ul>{later.map(j => <li key={j.id}><button className="ghost" onClick={() => act.open(j)}><b>{hh(j.start)}</b><span>{j.clientName || j.title}<small className="muted">{[j.clientName && j.title, j.address].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul></section>}

      <div className="day-todo">
        <TransferAnswers jobs={jobs} profile={profile} reload={reload} onMessage={act.message} onTransfer={act.transfer} />
        <Unbilled jobs={jobs} onBill={j => act.bill(j)} onFinish={act.finish} onOpen={act.open} reload={reload} />
        <NewInvoices news={news} />
      </div>
    </main>
    {act.sheets}
  </>;
}
