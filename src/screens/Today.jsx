import { useEffect, useState } from 'react';
import { Icon, WazeBtn } from '../components.jsx';
import { Unbilled, canFinish } from './FinishJob.jsx';
import { TransferAnswers } from './Calendar.jsx';
import { debtors } from './Owed.jsx';
import { NewInvoices } from '../newInvoices.jsx';
import { useJobSheets } from '../jobSheets.jsx';
import { useMoney } from '../useMoney.js';
import { addDays, buildClients, catIcon, categoryOf, dayLabel, hh, money, onWayText, telLink, today, waLink } from '../util.js';

// The home screen: one large button for each part of the app with what waits there, then the next job.
const when = k => (k === today() ? 'היום' : k === addDays(today(), 1) ? 'מחר' : dayLabel(k));
const nowHour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

function Tile({ href, icon, title, sub, badge, main }) {
  return <a className={`tile${main ? ' main' : ''}`} href={href}>
    <span className="tile-top"><Icon name={icon} />{badge > 0 && <i>{badge}</i>}</span>
    <b>{title}</b><small>{sub}</small>
  </a>;
}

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
  return <>
    <header className="top"><div className="bar"><div><h1>שלום{first && ` ${first}`}</h1><p>{dayLabel(today())} · {plan}</p></div><a className="icon-btn gear" href="#/settings" aria-label="הגדרות"><Icon name="gear" /></a></div></header>
    <main className="my-day home">
      <nav className="tiles" aria-label="חלקי המערכת">
        <Tile main href="#/requests" icon="inbox" title="בקשות" badge={fresh.length} sub={fresh.length ? 'מחכות לתשובה' : waiting.length ? 'מחכות ללקוח' : 'אין בקשות חדשות'} />
        <Tile href="#/calendar" icon="cal" title="יומן" sub={next ? `${when(next.day)} ב-${hh(next.start)}` : 'היומן פנוי'} />
        <Tile href="#/clients/owed" icon="coin" title="מי חייב לי" badge={owe.length} sub={owe.length ? money(Math.round(owed * 100) / 100) : 'אין חובות'} />
        <Tile href="#/invoices" icon="doc" title="חשבוניות" badge={news.items.length} sub={news.items.length ? count(news.items.length, 'חדשה אחת', 'חדשות') : m?.bills ? `${m.bills} לטיפול` : 'הכול מעודכן'} />
        <Tile href={fewer ? '#/compare' : '#/prices'} icon="tag" title="ספקים" badge={fewer} sub={fewer ? count(fewer, 'הנחה אחת בוטלה', 'הנחות בוטלו') : 'מחירון והשוואה'} />
        <Tile href="#/clients" icon="people" title="לקוחות" sub={count(people, 'לקוח אחד', 'לקוחות')} />
      </nav>

      {next ? <section className="next-job" aria-label="העבודה הבאה">
        <p className="nj-when"><b>{next.day === today() && next.start <= h ? 'עכשיו' : 'העבודה הבאה'}</b><span>{when(next.day)}, {hh(next.start)}–{hh(next.start + next.duration)}</span></p>
        <button className="ghost nj-main" onClick={() => act.open(next)}><b>{next.clientName || next.title || 'עבודה'}</b><span>{catIcon(categoryOf(next))} {next.title || next.note}</span>{next.address && <span>{next.address}</span>}</button>
        <div className="nj-acts">
          {next.address && <WazeBtn address={next.address} />}
          {next.phone && <a className="btn" href={telLink(next.phone)}>חיוג</a>}
          {next.phone && <a className="btn" href={waLink(next.phone, onWayText(profile, next))} target="_blank" rel="noopener">אני בדרך</a>}
        </div>
        {canFinish(next) && <button className="nj-fin" onClick={() => act.finish(next)}>✓ סיימתי</button>}
      </section> : <div className="empty">אין עבודות קרובות ביומן.</div>}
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
