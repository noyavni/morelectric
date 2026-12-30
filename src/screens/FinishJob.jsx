import { useEffect, useRef, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast } from '../components.jsx';
import { addDays, catIcon, categoryOf, dayLabel, hh, isPast, money, today } from '../util.js';
import { docsOf } from './MorningDoc.jsx';

// "סיימתי": closing a job with one hand on the phone: photo → added materials → final price → a Morning document to approve.
// The job is saved as finished before the document is made, so it stays on the "not billed" list until it is billed.
const num = v => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;
const r2 = n => Math.round(n * 100) / 100;
const PAID = [[10, 'ביט / פייבוקס'], [1, 'מזומן'], [4, 'העברה'], [3, 'אשראי'], [2, 'צ׳ק']];
const COMMON = ['שקע', 'מפסק', 'מא"ז', 'ממסר פחת', 'גוף תאורה', 'כבל (מטר)'];
const STEPS = ['תמונה', 'חומרים', 'מחיר', 'חשבונית'];

// Where a job stands.
export const isBilled = j => !!j.billedAt;
export const hasInvoice = j => docsOf(j).some(d => [300, 305, 320].includes(Number(d.type)));
export const isPaid = j => !!j.paidAt;
export const finishState = j => (!j.finishedAt ? '' : isPaid(j) ? 'paid' : isBilled(j) ? (j.finalPrice === 0 ? 'free' : 'billed') : 'open');
export const FINISH_LABEL = { open: 'הסתיימה · לא חויבה', billed: 'חויבה · לא שולמה', paid: 'שולמה', free: 'הסתיימה בלי חיוב' };
export const canFinish = j => j.kind !== 'block' && j.status === 'approved' && !j.finishedAt && isPast(j.day, j.start);
const daysAgo = iso => Math.max(0, Math.round((new Date(today() + 'T12:00') - new Date((iso.length > 10 ? new Date(iso).toLocaleDateString('en-CA') : iso) + 'T12:00')) / 864e5));
const ago = n => (n === 0 ? 'היום' : n === 1 ? 'אתמול' : `לפני ${n} ימים`);

// The document for a finished job: the work itself and every material that has a price; the rest is named in the notes.
export function docFor(job, who = {}, payType) {
  const total = job.finalPrice || 0, priced = (job.extras || []).filter(x => x.price > 0), added = priced.reduce((t, x) => t + x.price * x.qty, 0), base = r2(total - added);
  const whole = base <= 0 || priced.length > 18, what = job.title || job.note || 'עבודת חשמל';
  const named = (job.extras || []).filter(x => whole || !(x.price > 0));
  return { job, who, price: total, type: payType ? 320 : 305, auto: true, payType,
    priceNote: named.length ? `חומרים: ${named.map(x => (x.qty === 1 ? x.name : `${x.name} × ${x.qty}`)).join(', ')}` : '',
    rows: whole ? [{ description: what, quantity: 1, price: total }] : [{ description: what, quantity: 1, price: base }, ...priced.map(x => ({ description: x.name, quantity: x.qty, price: x.price }))] };
}

// At the top of the calendar: finished and not billed, then jobs whose time has passed and nobody said they are done.
export function Unbilled({ jobs, onBill, onFinish, onOpen, reload }) {
  const toast = useToast(), [more, setMore] = useState(false);
  const open = jobs.filter(j => finishState(j) === 'open').sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
  const past = jobs.filter(j => canFinish(j) && isPast(j.day, j.start + j.duration - 1) && j.day >= addDays(today(), -7) && !hasInvoice(j)).sort((a, b) => (a.day + hh(a.start)).localeCompare(b.day + hh(b.start)));
  if (!open.length && !past.length) return null;
  const elsewhere = async j => {
    try { await store.saveJob({ ...j, billedAt: new Date().toISOString() }); reload(); toast('סומנה כחויבה'); } catch (e) { toast(e.message || 'השמירה נכשלה'); }
  };
  const sum = open.reduce((t, j) => t + (j.finalPrice || 0), 0);
  return <>
    {open.length > 0 && <section className="unbilled" aria-label="עבודות שלא חויבו">
      <div className="ub-top"><i aria-hidden="true">₪</i><div><h2>{open.length === 1 ? 'עבודה אחת לא חויבה' : `${open.length} עבודות לא חויבו`}</h2><p>סה"כ {money(sum)} כולל מע"מ</p></div></div>
      <ul>{(more ? open : open.slice(0, 3)).map(j => <li key={j.id}>
        <button className="ghost ub-job" onClick={() => onOpen(j)}><span><b>{j.clientName || j.title || 'עבודה'}</b><small className="muted">{j.title || j.note} · הסתיימה {ago(daysAgo(j.finishedAt))}</small></span><b>{money(j.finalPrice || 0)}</b></button>
        <div><button className="pri" onClick={() => onBill(j)}>הפקת חשבונית</button><button className="ghost" onClick={() => elsewhere(j)}>כבר חויבה</button></div></li>)}</ul>
      {open.length > 3 && <button className="linklike" onClick={() => setMore(!more)}>{more ? 'הצגת פחות' : `הצגת כל ה-${open.length}`}</button>}
    </section>}
    {past.length > 0 && <section className="past-jobs" aria-label="עבודות שהזמן שלהן עבר"><h2>הסתיימו?</h2>
      <ul>{past.map(j => <li key={j.id}><button className="ghost ub-job" onClick={() => onOpen(j)}><span><b>{catIcon(categoryOf(j))} {j.clientName || j.title || 'עבודה'}</b><small className="muted">{dayLabel(j.day)}, {hh(j.start)}</small></span></button>
        <button className="pri" onClick={() => onFinish(j)}>✓ סיימתי</button></li>)}</ul></section>}
  </>;
}

export function FinishSheet({ job, profile, jobs, onClose, reload, onBill }) {
  const toast = useToast();
  const [step, setStep] = useState(0), [pics, setPics] = useState([]), [items, setItems] = useState([]), [name, setName] = useState(''), [price, setPrice] = useState(''), [touched, setTouched] = useState(false);
  const [pay, setPay] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const top = useRef();
  useEffect(() => {
    if (!job) return;
    setStep(0); setPics([]); setItems(job.extras || []); setName(''); setErr(''); setBusy(false); setPay(null);
    setTouched(job.finalPrice != null); setPrice(job.finalPrice != null ? String(job.finalPrice) : '');
  }, [job?.id]); // eslint-disable-line
  useEffect(() => () => pics.forEach(p => URL.revokeObjectURL(p.url)), []); // eslint-disable-line
  useEffect(() => { top.current?.closest('dialog')?.scrollTo(0, 0); }, [step]);
  if (!job) return <Sheet open={false} onClose={onClose} />;
  const added = r2(items.reduce((t, x) => t + num(x.price) * x.qty, 0)), agreed = job.price || 0, auto = r2(agreed + added);
  const total = touched ? r2(num(price)) : auto;
  // what was used before comes first, then common materials
  const used = [...new Set(jobs.flatMap(j => (j.extras || []).map(x => x.name)))].slice(-6).reverse();
  const quick = [...new Set([...used, ...COMMON])].filter(n => !items.some(x => x.name === n)).slice(0, 8);
  const add = n => { const t = n.trim(); if (!t) return; const last = jobs.flatMap(j => j.extras || []).filter(x => x.name === t && x.price > 0).pop(); setItems(a => [...a, { name: t, qty: 1, price: last ? last.price : '' }]); setName(''); };
  const set = (i, p) => setItems(a => a.map((x, n) => (n === i ? { ...x, ...p } : x)));
  const take = e => { const fs = [...e.target.files].filter(f => f.type.startsWith('image/')); e.target.value = ''; setPics(a => [...a, ...fs.map(f => ({ f, url: URL.createObjectURL(f) }))].slice(0, 6)); };
  const next = () => { setErr(''); setStep(step + 1); };
  const finish = async (final, bill) => {
    setBusy(true); setErr('');
    try {
      let photos = [];
      if (pics.length) { try { photos = (await store.uploadFiles(profile.slug, pics.map(p => p.f))).map(a => ({ ...a, after: true })); } catch { toast('התמונות לא עלו. העבודה נשמרה בלעדיהן.'); } }
      const now = new Date().toISOString();
      const saved = await store.saveJob({ ...job, finishedAt: job.finishedAt || now, finalPrice: final, extras: items.map(x => ({ name: x.name, qty: x.qty, price: num(x.price) })),
        attachments: [...(job.attachments || []), ...photos], ...(final === 0 ? { billedAt: now } : {}) });
      reload(); onClose();
      if (bill) onBill({ ...job, ...saved }, pay); else toast(final === 0 ? 'העבודה נסגרה בלי חיוב' : 'נשמרה. היא תחכה בראש היומן עד שתחויב.');
    } catch (e) { setErr(e.message || 'השמירה נכשלה'); setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} label="סיום עבודה">
      <div className="fin" ref={top}>
        <ol className="fin-steps" aria-label={`שלב ${step + 1} מתוך 4`}>{STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'past' : ''} aria-current={i === step ? 'step' : undefined}>{s}</li>)}</ol>
        <p className="muted small fin-job">{[job.title || job.note, job.clientName].filter(Boolean).join(' · ')}</p>
        <div className="fin-body">
          {step === 0 && <>
            <h3>תמונה של העבודה</h3><p className="muted">לא חובה. נשמרת בכרטיס העבודה.</p>
            {pics.length > 0 && <div className="fin-pics">{pics.map((p, i) => <span key={p.url}><img src={p.url} alt={`תמונה ${i + 1}`} /><button onClick={() => setPics(a => a.filter((_, n) => n !== i))} aria-label={`הסרת תמונה ${i + 1}`}>✕</button></span>)}</div>}
            <label className="btn fin-cam"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" /><circle cx="12" cy="13.5" r="3.7" /></svg>{pics.length ? 'עוד תמונה' : 'צילום'}<input id="fin-cam" type="file" accept="image/*" capture="environment" onChange={take} /></label>
            <label className="btn fin-gal">בחירה מהגלריה<input id="fin-gal" type="file" accept="image/*" multiple onChange={take} /></label>
          </>}
          {step === 1 && <>
            <h3>חומרים שנוספו</h3><p className="muted">רק מה שלא היה בהצעה. אפשר להשאיר מחיר ריק אם זה כלול.</p>
            <ul className="fin-items">{items.map((x, i) => <li key={i}><b>{x.name}</b><button className="ghost fin-x" onClick={() => setItems(a => a.filter((_, n) => n !== i))} aria-label={`הסרת ${x.name}`}>✕</button>
              <span className="fin-qty"><button onClick={() => set(i, { qty: x.qty + 1 })} aria-label="עוד אחד">+</button><b aria-live="polite">{x.qty}</b><button disabled={x.qty < 2} onClick={() => set(i, { qty: x.qty - 1 })} aria-label="אחד פחות">−</button></span>
              <label>₪ ליחידה<input inputMode="decimal" dir="ltr" value={x.price} onChange={e => set(i, { price: e.target.value })} placeholder="כלול" /></label></li>)}</ul>
            <div className="fin-quick">{quick.map(n => <button key={n} onClick={() => add(n)}>+ {n}</button>)}</div>
            <form className="fin-add" onSubmit={e => { e.preventDefault(); add(name); }}><input id="fin-name" value={name} onChange={e => setName(e.target.value)} placeholder="חומר אחר" aria-label="שם החומר" /><button disabled={!name.trim()}>הוספה</button></form>
          </>}
          {step === 2 && <>
            <h3>מחיר סופי</h3>
            <label className="fin-price">₪<input id="fin-price" inputMode="decimal" dir="ltr" value={touched ? price : auto || ''} onChange={e => { setTouched(true); setPrice(e.target.value); }} placeholder="0" aria-label={'מחיר סופי כולל מע"מ'} /></label>
            <p className="muted small fin-calc">כולל מע"מ{(agreed > 0 || added > 0) && ` · ${[agreed > 0 && `הצעה ${money(agreed)}`, added > 0 && `חומרים ${money(added)}`].filter(Boolean).join(' + ')}`}{touched && auto > 0 && total !== auto && <> · <button className="linklike" onClick={() => setTouched(false)}>חזרה ל-{money(auto)}</button></>}</p>
            <h4>הלקוח שילם?</h4>
            <div className="fin-pay" role="radiogroup" aria-label="תשלום"><button role="radio" aria-checked={!pay} className={!pay ? 'on' : ''} onClick={() => setPay(null)}>עוד לא</button>{PAID.map(([v, t]) => <button key={v} role="radio" aria-checked={pay === v} className={pay === v ? 'on' : ''} onClick={() => setPay(v)}>{t}</button>)}</div>
            <p className="muted small">{pay ? 'תופק חשבונית מס / קבלה, והעבודה תסומן כשולמה.' : 'תופק חשבונית מס, והעבודה תסומן כלא שולמה.'} אפשר לשנות במסך הבא.</p>
          </>}
          <p className="err" role="alert">{err}</p>
        </div>
        <div className="fin-foot">
          {step === 2 ? <>
            <button className="pri fin-next" disabled={busy || !total} onClick={() => finish(total, true)}>{busy ? 'שומר…' : `המשך לחשבונית${total ? ` · ${money(total)}` : ''}`}</button>
            <div><button className="ghost" onClick={() => setStep(1)}>חזרה</button>{total > 0 ? <button className="ghost" disabled={busy} onClick={() => finish(total, false)}>שמירה, חשבונית אחר כך</button> : <button className="ghost" disabled={busy} onClick={() => { if (confirm('לסגור את העבודה בלי חיוב? (למשל אחריות)')) finish(0, false); }}>סגירה בלי חיוב</button>}</div>
          </> : <>
            <button className="pri fin-next" onClick={next}>{step === 0 ? (pics.length ? 'המשך' : 'דילוג') : items.length ? 'המשך' : 'לא נוספו חומרים'}</button>
            <div>{step > 0 && <button className="ghost" onClick={() => setStep(step - 1)}>חזרה</button>}<button className="ghost" onClick={onClose}>ביטול</button></div>
          </>}
        </div>
      </div>
    </Sheet>
  );
}

// In the job's details: what was finished, and marking the payment.
export function FinishPanel({ job, reload, onClose }) {
  const toast = useToast(), st = finishState(job); if (!st) return null;
  const save = async (p, t) => { try { await store.saveJob({ ...job, ...p }); reload(); onClose(); toast(t); } catch (e) { toast(e.message || 'השמירה נכשלה'); } };
  return <div className={`fin-panel fin-${st}`}><b>{FINISH_LABEL[st]}{job.finalPrice > 0 && ` · ${money(job.finalPrice)}`}</b>
    <small className="muted">הסתיימה {ago(daysAgo(job.finishedAt))}{st === 'paid' && ` · שולמה ${ago(daysAgo(job.paidAt))}`}</small>
    {job.extras?.length > 0 && <small>חומרים: {job.extras.map(x => (x.qty === 1 ? x.name : `${x.name} × ${x.qty}`)).join(', ')}</small>}
    <div className="row-gap">{st === 'billed' && <button onClick={() => save({ paidAt: today() }, 'סומנה כשולמה')}>סימון כשולמה</button>}{st === 'paid' && <button className="ghost" onClick={() => save({ paidAt: null }, 'סומנה כלא שולמה')}>לא שולמה</button>}
      {(st === 'open' || st === 'free') && <button className="ghost" onClick={() => save({ finishedAt: null, billedAt: null }, 'העבודה חזרה ליומן')}>ביטול הסיום</button>}</div></div>;
}
