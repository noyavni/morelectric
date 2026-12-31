import { useState } from 'react';
import { debtors } from './Owed.jsx';
import { profitOf } from './Profit.jsx';
import { Unbilled } from './FinishJob.jsx';
import { useJobSheets } from '../jobSheets.jsx';
import { useMoney } from '../useMoney.js';
import { dayLabel, money, today } from '../util.js';

// "כסף": what clients owe, what the owner owes, the month's profit, and the way to every screen about money.
const r2 = n => Math.round(n * 100) / 100;
export default function Money(props) {
  const { jobs, reload, news } = props;
  const act = useJobSheets(props), [m, err] = useMoney(), [quotes, setQuotes] = useState(false);
  const owe = debtors(jobs), owed = owe.reduce((t, c) => t + c.total, 0), late = owe.filter(c => c.days >= 30).length;
  const month = jobs.filter(j => j.kind !== 'block' && j.finishedAt && j.finalPrice > 0 && j.day.slice(0, 7) === today().slice(0, 7)).map(profitOf), known = month.filter(p => p.linked), miss = month.length - known.length;
  const sent = jobs.filter(j => j.quoteStatus === 'sent' && ['pending', 'approved'].includes(j.status) && !j.finishedAt);
  const row = (href, title, sub, n) => <li><a href={href}><span><b>{title}</b><small className="muted">{sub}</small></span>{n > 0 ? <b className="n">{n}</b> : <i aria-hidden="true">‹</i>}</a></li>;
  return <>
    <header className="top"><div className="bar"><div><h1>כסף</h1><p>מה נכנס, מה יוצא ומה נשאר</p></div></div></header>
    <main className="my-day">
      <div className="day-money">
        <a href="#/clients/owed"><small>חייבים לך</small><b>{money(r2(owed))}</b><small className="muted">{!owe.length ? 'אין חובות פתוחים' : `${owe.length === 1 ? 'לקוח אחד' : `${owe.length} לקוחות`}${late ? ` · ${late} מעל 30 יום` : ''}`}</small></a>
        <a href="#/invoices"><small>אתה חייב</small><b>{m ? (m.name ? money(r2(m.sum)) : '–') : err ? '–' : '…'}</b><small className="muted">{m ? (!m.name ? 'צריך לבחור ספק בחשבוניות' : `${m.name} · ${!m.count ? 'הכול שולם' : m.count === 1 ? 'חשבונית אחת' : `${m.count} חשבוניות`}`) : err ? 'לא נטען כרגע' : 'טוען'}</small></a>
        <a className="wide" href="#/profit"><small>רווח מעבודות החודש</small><b>{known.length ? money(r2(known.reduce((t, p) => t + p.left, 0))) : '–'}</b><small className="muted">{!month.length ? 'עוד לא נסגרו עבודות החודש' : miss ? `${miss === 1 ? 'לעבודה אחת' : `ל-${miss} עבודות`} חסר שיוך חומרים` : 'אחרי חומרים ומע"מ'}</small></a>
      </div>
      <div className="day-todo"><Unbilled jobs={jobs} onBill={j => act.bill(j)} onFinish={act.finish} onOpen={act.open} reload={reload} /></div>
      <ul className="day-wait">
        {row('#/invoices', 'חשבוניות', news.items.length ? 'נכנסו חדשות מהמייל' : 'הוצאות, הכנסות ושליחה לרואה החשבון', news.items.length)}
        {m?.bills > 0 && row('#/invoices/bills', 'חשבונות לטיפול', 'הגיעו במייל בלי קובץ', m.bills)}
        <li><button className="ghost" disabled={!sent.length} aria-expanded={quotes} onClick={() => setQuotes(!quotes)}><span><b>הצעות מחיר בלי תשובה</b><small className="muted">{sent.length ? `סה"כ ${money(sent.reduce((t, j) => t + (j.price || 0), 0))} · ${quotes ? 'סגירה ▲' : 'פירוט ▼'}` : 'אין הצעות פתוחות'}</small></span><b className={sent.length ? 'n' : 'n zero'}>{sent.length}</b></button>
          {quotes && sent.length > 0 && <ul>{sent.map(j => <li key={j.id}><button className="ghost" onClick={() => (j.status === 'pending' ? (location.hash = '#/requests') : act.open(j))}><span>{j.clientName || j.title}<small className="muted">{j.title || j.note} · {dayLabel(j.day)}</small></span><b>{money(j.price || 0)}</b></button></li>)}</ul>}</li>
        {row('#/profit', 'רווח לכל עבודה', 'אחרי חומרים ומע"מ')}
        {row('#/compare', 'השוואת חשבוניות', 'מה התייקר ואיזו הנחה בוטלה')}
        {row('#/prices', 'מחירון', 'המחיר האחרון ששילמת על כל פריט')}
        {row('#/notes', 'תעודות משלוח', 'בדיקה מול החשבונית החודשית')}
      </ul>
    </main>
    {act.sheets}
  </>;
}
