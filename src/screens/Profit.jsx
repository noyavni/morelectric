import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast } from '../components.jsx';
import { dayLabel, invKindOf, invTopicOf, money, shortDay, today } from '../util.js';
import { folderNamesOf, isCredit, searchInvoices } from './Invoices.jsx';
import { docsOf } from './MorningDoc.jsx';

// "רווח לכל עבודה": the final price, less the materials the owner linked to the job. All sums are entered with VAT;
// the VAT on both sides goes through to the tax authority, so the profit is what is left after taking it out.
const VAT = 0.18, r2 = n => Math.round(n * 100) / 100;
const num = v => Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0;
const spent = j => r2((j.costs || []).reduce((t, c) => t + (Number(c.amount) || 0), 0));
const monthOf = d => new Date(`${d}-15T12:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });

export function profitOf(j) {
  const credit = docsOf(j).filter(d => Number(d.type) === 330).reduce((t, d) => t + (Number(d.total) || 0), 0);
  const price = j.finalPrice ?? (j.quoteStatus === 'accepted' ? j.price : null), costs = spent(j);
  if (price == null) return { price: null, costs };
  const gross = r2(price - credit), vat = r2((gross - costs) - (gross - costs) / (1 + VAT)), left = r2(gross - costs - vat);
  return { price: gross, costs, vat, left, part: gross > 0 ? Math.round(left / (gross / (1 + VAT)) * 100) : null, linked: (j.costs || []).length > 0, quoted: j.finalPrice == null };
}

// In the job's details
export function ProfitPanel({ job, onCosts }) {
  if (job.kind === 'block' || job.status !== 'approved' || job.finalPrice === 0 && !job.costs?.length || (job.day > today() && !job.costs?.length)) return null;
  const p = profitOf(job);
  return <div className="profit-panel">
    {p.linked && <dl>{p.price != null && <div><dt>{p.quoted ? 'מחיר לפי ההצעה' : 'מחיר סופי'}</dt><dd>{money(p.price)}</dd></div>}<div><dt>חומרים</dt><dd>{money(-p.costs)}</dd></div>
      {p.price != null && <><div><dt>מע"מ</dt><dd>{money(-p.vat)}</dd></div><div className={p.left < 0 ? 'pr-sum neg' : 'pr-sum'}><dt>{p.left < 0 ? 'הפסד' : 'רווח'}</dt><dd>{money(p.left)}</dd></div></>}</dl>}
    <button onClick={() => onCosts(job)}>{p.linked ? 'עדכון חומרים' : '+ שיוך חשבונית חומרים'}</button></div>;
}

// Choosing which invoices were bought for the job; one invoice can be split between several jobs.
export function CostSheet({ job, jobs, onClose, reload }) {
  const toast = useToast();
  const [all, setAll] = useState(null), [rows, setRows] = useState([]), [q, setQ] = useState(''), [more, setMore] = useState(false), [name, setName] = useState(''), [sum, setSum] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => {
    if (!job) return; let on = true;
    setRows((job.costs || []).map(c => ({ ...c, amount: String(c.amount) }))); setQ(''); setMore(false); setName(''); setSum(''); setErr(''); setBusy(false);
    Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([list, rules]) => on && setAll({ list: list.filter(x => invKindOf(x) === 'expense'), rules, names: folderNamesOf(list, rules) })).catch(() => { if (on) { setAll({ list: [], rules: {}, names: {} }); setErr('החשבוניות לא נטענו. אפשר להוסיף סכום ידנית.'); } });
    return () => { on = false; };
  }, [job?.id]); // eslint-disable-line
  if (!job) return <Sheet open={false} onClose={onClose} />;
  const elsewhere = id => r2(jobs.filter(j => j.id !== job.id).flatMap(j => j.costs || []).filter(c => c.inv === id).reduce((t, c) => t + (Number(c.amount) || 0), 0));
  const full = x => (isCredit(x) ? -Math.abs(x.amount || 0) : x.amount || 0), left = x => r2(full(x) - elsewhere(x.id));
  const away = x => Math.abs(new Date(x.date) - new Date(job.day));  // the closest to the day of the job first
  const pool = (all?.list || []).filter(x => !rows.some(c => c.inv === x.id));
  const found = q.trim() ? searchInvoices(pool, q, all?.rules) : pool.filter(x => invTopicOf(x) === 'materials').sort((a, b) => away(a) - away(b));
  const shown = found.slice(0, more ? 40 : 6);
  const add = x => setRows(a => [...a, { inv: x.id, name: all.names[x.id] || x.supplier || 'חשבונית', date: x.date, amount: x.amount == null ? '' : String(left(x)) }]);
  const byHand = e => { e.preventDefault(); if (!(num(sum) > 0)) { setErr('צריך סכום'); return; } setRows(a => [...a, { inv: null, name: name.trim() || 'חומרים', date: job.day, amount: String(num(sum)) }]); setName(''); setSum(''); setErr(''); };
  const save = async () => {
    if (rows.some(c => !num(c.amount))) { setErr('יש שורה בלי סכום. צריך למלא או להסיר אותה.'); return; }
    setBusy(true); setErr('');
    try { await store.saveJob({ ...(jobs.find(j => j.id === job.id) || job), costs: rows.map(c => ({ inv: c.inv || null, name: c.name, date: c.date, amount: r2(num(c.amount)) })) }); reload(); onClose(); toast('החומרים נשמרו'); }
    catch (e) { setErr(e.message || 'השמירה נכשלה'); setBusy(false); }
  };
  const p = profitOf({ ...job, costs: rows.map(c => ({ amount: num(c.amount) })) });
  return <Sheet open onClose={onClose} label="חומרים לעבודה"><div className="costs">
    <h3>חומרים לעבודה</h3><p className="muted small">{[job.title || job.note, job.clientName, dayLabel(job.day)].filter(Boolean).join(' · ')}</p>
    {rows.length > 0 && <ul className="cost-rows">{rows.map((c, i) => { const x = c.inv && all?.list.find(v => v.id === c.inv), over = x?.amount != null && full(x) > 0 && num(c.amount) > left(x) + 0.01; return <li key={c.inv || i}>
      <span><b>{c.name}</b><small className="muted">{c.inv ? shortDay(c.date) : 'הוספה ידנית'}{x?.amount != null && num(c.amount) !== full(x) && ` · מתוך ${money(full(x))}`}</small>{over && <small className="warn">יותר ממה שנשאר בחשבונית ({money(left(x))})</small>}</span>
      <label>₪<input inputMode="decimal" dir="ltr" value={c.amount} onChange={e => setRows(a => a.map((r, n) => (n === i ? { ...r, amount: e.target.value } : r)))} aria-label={`סכום מתוך ${c.name}`} /></label>
      <button className="ghost" onClick={() => setRows(a => a.filter((_, n) => n !== i))} aria-label={`הסרת ${c.name}`}>✕</button></li>; })}</ul>}
    {rows.some(c => c.inv) && <p className="muted small">רק חלק מהחשבונית היה לעבודה הזאת? משנים את הסכום, והיתרה נשארת לעבודות אחרות.</p>}
    <h4>בחירת חשבונית</h4>
    <input id="cost-q" type="search" value={q} onChange={e => { setQ(e.target.value); setMore(false); }} placeholder="חיפוש: ספק, סכום או תאריך" aria-label="חיפוש חשבונית" />
    <ul className="cost-pick">{shown.map(x => { const rest = left(x), used = full(x) > 0 && x.amount != null && rest <= 0; return <li key={x.id}><button className="ghost" disabled={used} onClick={() => add(x)}><span><b>{all.names[x.id] || x.supplier || 'חשבונית'}</b><small className="muted">{shortDay(x.date)}{isCredit(x) && ' · זיכוי'}{used ? ' · כולה כבר שויכה' : elsewhere(x.id) > 0 ? ` · נשארו ${money(rest)}` : ''}</small></span><b>{x.amount == null ? 'בלי סכום' : money(full(x))}</b></button></li>; })}</ul>
    {!all ? <p className="muted">טוען חשבוניות…</p> : !found.length && <p className="muted">{q.trim() ? 'לא נמצאה חשבונית.' : 'אין עוד חשבוניות חומרים. אפשר לחפש חשבונית אחרת.'}</p>}
    {!more && found.length > 6 && <button className="linklike" onClick={() => setMore(true)}>הצגת עוד</button>}
    <h4>בלי חשבונית</h4>
    <form className="cost-hand" onSubmit={byHand}><input value={name} onChange={e => setName(e.target.value)} placeholder="למשל: כבל מהמחסן" aria-label="שם החומר" /><input id="cost-sum" inputMode="decimal" dir="ltr" value={sum} onChange={e => setSum(e.target.value)} placeholder={'₪ כולל מע"מ'} aria-label={'סכום כולל מע"מ'} /><button>הוספה</button></form>
    <div className="cost-foot"><p className="err" role="alert">{err}</p>
      <p className="cost-sum"><span>חומרים <b>{money(p.costs)}</b></span>{p.price != null && <span>{p.left < 0 ? 'הפסד' : 'רווח'} <b className={p.left < 0 ? 'neg' : ''}>{money(p.left)}</b></span>}</p>
      <button className="pri fin-next" disabled={busy} onClick={save}>{busy ? 'שומר…' : 'שמירה'}</button><button className="ghost" onClick={onClose}>ביטול</button></div>
  </div></Sheet>;
}

// All finished jobs by month
export default function Profit({ jobs, reload }) {
  const [costs, setCosts] = useState(null);
  const done = jobs.filter(j => j.kind !== 'block' && j.finishedAt && j.finalPrice > 0).sort((a, b) => b.day.localeCompare(a.day) || b.start - a.start);
  const months = [...new Set(done.map(j => j.day.slice(0, 7)))], [pick, setPick] = useState(''), month = months.includes(pick) ? pick : months[0];
  const list = done.filter(j => j.day.slice(0, 7) === month).map(j => ({ j, p: profitOf(j) })), known = list.filter(x => x.p.linked), miss = list.length - known.length;
  const total = (xs, k) => r2(xs.reduce((t, x) => t + x.p[k], 0));
  return <>
    <header className="top"><div className="bar"><div><h1>רווח לעבודה</h1><p>אחרי חומרים ומע"מ</p></div><a className="icon-btn back" href="#/money">חזרה</a></div></header>
    <main className="profit">
      {!done.length ? <div className="empty">עבודות שנסגרו עם "סיימתי" יופיעו כאן, עם המחיר, החומרים והרווח.</div> : <>
        <label htmlFor="pr-month">חודש</label><select id="pr-month" value={month} onChange={e => setPick(e.target.value)}>{months.map(m => <option key={m} value={m}>{monthOf(m)}</option>)}</select>
        <div className="owed-sum"><div><small>רווח</small><b>{known.length ? money(total(known, 'left')) : '–'}</b></div><div><small>חומרים</small><b>{money(total(list, 'costs'))}</b></div><div><small>הכנסות</small><b>{money(total(list, 'price'))}</b></div></div>
        {miss > 0 && <p className="miss">{miss === 1 ? 'לעבודה אחת עוד לא שויכו חומרים, והיא לא נכללת' : `ל-${miss} עבודות עוד לא שויכו חומרים, והן לא נכללות`} ברווח.</p>}
        <ul>{list.map(({ j, p }) => <li key={j.id}><button className="ghost" onClick={() => setCosts(j)}><span><b>{j.clientName || j.title}</b><small className="muted">{j.clientName ? `${j.title || j.note} · ` : ''}{shortDay(j.day)} · {money(p.price)}{p.linked && ` · חומרים ${money(p.costs)}`}</small></span>
          {p.linked ? <span className="pr-left"><b className={p.left < 0 ? 'neg' : ''}>{money(p.left)}</b>{p.part != null && <small className="muted">{p.part}%</small>}</span> : <span className="pr-add">+ חומרים</span>}</button></li>)}</ul>
        <p className="muted small">הרווח לא כולל שעות עבודה, דלק והוצאות כלליות, והוא לפני מס הכנסה.</p></>}
    </main>
    <CostSheet job={costs} jobs={jobs} onClose={() => setCosts(null)} reload={reload} />
  </>;
}
