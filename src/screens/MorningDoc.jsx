import { useEffect, useRef, useState } from 'react';
import * as store from '../store.js';
import { useToast, Sheet } from '../components.jsx';
import { dayLabel, hh, quoteText, money, uid, phoneKey, cityOf, catName, categoryOf, today, isPast } from '../util.js';

export const quoteUrl = token => `${location.origin}${location.pathname}#/quote/${encodeURIComponent(token)}`;

// Morning (Green Invoice) documents made from a request or a job: price quote, invoices, receipts.
// Details and wording are filled in from the job, the owner edits, sees Morning's own preview,
// ticks that it was checked, and only then the document is created (and emailed by Morning if there is an email).
export const DOC_TYPES = [
  [10, 'הצעת מחיר'],
  [320, 'חשבונית מס / קבלה'],
  [305, 'חשבונית מס'],
  [400, 'קבלה'],
  [300, 'חשבון עסקה'],
  [330, 'חשבונית זיכוי'],
];
export const docName = t => (DOC_TYPES.find(d => d[0] === Number(t)) || [0, 'מסמך'])[1];
const PAY_TYPES = [[4, 'העברה בנקאית'], [1, 'מזומן'], [10, 'ביט / פייבוקס'], [3, 'כרטיס אשראי'], [2, 'צ׳ק'], [11, 'אחר']];
const VAT = 0.18;
const hasRows = t => t !== 400;
const hasPayment = t => t === 320 || t === 400;
const num = v => Number(String(v ?? '').replace(/[^\d.]/g, '')) || 0;
const round = n => Math.round(n * 100) / 100;

// Documents already made for this job (older jobs kept a single quote in job.morning)
export function docsOf(job) {
  const m = job?.morning; if (!m) return [];
  if (Array.isArray(m.docs)) return m.docs;
  return m.id ? [{ type: 10, id: m.id, number: m.number, url: m.url || '' }] : [];
}

export function MorningDocs({ job }) {
  const list = docsOf(job); if (!list.length) return null;
  return (
    <p className="small mdocs">🧾 {list.map((d, i) => <span key={d.id || i}>{i > 0 && ' · '}{d.url
      ? <a href={d.url} target="_blank" rel="noopener">{docName(d.type)} {d.number}</a> : `${docName(d.type)} ${d.number}`}</span>)}</p>
  );
}

function remarksFor(type, job, priceNote) {
  const when = `${dayLabel(job.day)}, ${hh(job.start)}`;
  if (type === 10) return [`מועד מבוקש: ${when}`, job.address && `כתובת העבודה: ${job.address}`,
    job.note && `פירוט מהלקוח: ${job.note}`, priceNote && String(priceNote).trim(),
    'ההצעה בתוקף ל-14 יום. המועד נקבע סופית לאחר אישור.'].filter(Boolean).join('\n');
  return [`עבודה מתאריך ${when}`, job.address && `כתובת: ${job.address}`, priceNote && String(priceNote).trim(), 'תודה רבה!'].filter(Boolean).join('\n');
}
function draftFrom({ job, who = {}, price, priceNote, type = 10, rows, payType }) {
  const what = job.title || job.note || catName(categoryOf(job));
  const amount = num(price) || num(job.price);
  return {
    type,
    client: { name: who.name || job.clientName || '', phone: job.phone || '', email: who.email || '', address: job.address || '', city: who.city || cityOf(job.address) },
    description: `${catName(categoryOf(job))}: ${what}`.slice(0, 120),
    rows: rows || [{ description: what, quantity: 1, price: amount || '' }],
    vatIncluded: true,
    remarks: remarksFor(type, job, priceNote), remarksEdited: false,
    pay: { type: payType || 4, date: today(), price: amount || '', chequeNum: '' },
    link: type === 10 ? [] : docsOf(job).filter(x => x.type === 10 || x.type === 305 || x.type === 320).slice(-1).map(x => x.id),
  };
}

export default function MorningDoc({ req, profile, reload, onClose, onMessage }) {
  const toast = useToast();
  const [st, setSt] = useState(null);     // Morning connection
  const [d, setD] = useState(null);       // the draft document
  const [step, setStep] = useState('edit');
  const [pdf, setPdf] = useState(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!req) return;
    setD({ ...draftFrom(req), req }); setStep('edit'); setPdf(null); setOk(false); setErr(''); setBusy(false); setSt(null);
    store.morning('status').then(setSt).catch(e => setSt({ connected: false, error: e.message }));
  }, [req]);
  // a finished job comes with everything filled in: go straight to Morning's preview
  const auto = useRef(null);
  useEffect(() => { if (req?.auto && d?.req === req && st?.connected && auto.current !== req) { auto.current = req; preview(); } }, [req, d, st]); // eslint-disable-line
  if (!req || !d) return <Sheet open={false} onClose={onClose} />;
  const job = req.job, who = req.who || {};
  const earlier = docsOf(job);
  const total = d.rows.reduce((t, r) => t + num(r.price) * (num(r.quantity) || 1), 0);
  const gross = round(d.vatIncluded ? total : total * (1 + VAT));
  const paid = hasRows(d.type) ? gross : num(d.pay.price);
  const name = docName(d.type);
  const setC = k => e => setD({ ...d, client: { ...d.client, [k]: e.target.value } });
  const setRow = (i, k, v) => setD({ ...d, rows: d.rows.map((r, n) => n === i ? { ...r, [k]: v } : r) });
  const setPay = (k, v) => setD({ ...d, pay: { ...d.pay, [k]: v } });
  const setType = t => setD({ ...d, type: t, remarks: d.remarksEdited ? d.remarks : remarksFor(t, job, req.priceNote),
    link: t === 10 ? [] : d.link.length ? d.link : earlier.filter(x => x.type === 10 || x.type === 305 || x.type === 320).slice(-1).map(x => x.id),
    pay: { ...d.pay, price: d.pay.price || gross || '' } });
  const check = () => {
    if (!d.client.name.trim()) return 'צריך שם לקוח';
    if (hasRows(d.type) && (!d.rows.length || d.rows.some(r => !String(r.description).trim()))) return 'כל שורה צריכה תיאור';
    if (hasRows(d.type) && !total) return 'צריך מחיר';
    if (hasPayment(d.type) && !paid) return 'צריך סכום ששולם';
    if (hasPayment(d.type) && !d.pay.date) return 'צריך תאריך תשלום';
    if (d.type === 330 && !d.link.length) return 'חשבונית זיכוי צריכה להיות מקושרת לחשבונית קודמת';
    if (d.client.email && !/^\S+@\S+\.\S+$/.test(d.client.email)) return 'האימייל לא תקין';
    return '';
  };
  // What the server function sends to Morning
  const payload = () => ({
    type: d.type, description: d.description, remarks: d.remarks, client: d.client, vatIncluded: d.vatIncluded,
    rows: hasRows(d.type) ? d.rows : [],
    payment: hasPayment(d.type) ? [{ type: d.pay.type, date: d.pay.date, price: paid, chequeNum: d.pay.chequeNum }] : [],
    linkedDocumentIds: d.type === 10 ? [] : d.link,
  });
  async function preview() {
    const e = check(); if (e) { setErr(e); return; }
    setErr(''); setBusy(true);
    try { const r = await store.morning('preview', { doc: payload() }); setPdf(r.file || null); setStep('preview'); setOk(false); }
    catch (x) { setErr(x.message || 'התצוגה המקדימה נכשלה'); }
    setBusy(false);
  };
  const send = async () => {
    setBusy(true); setErr('');
    try {
      const m = await store.morning('create', { doc: payload() });
      const doc = { type: d.type, id: m.id, number: m.number, url: m.url || '', total: hasRows(d.type) ? gross : paid, date: today() };
      const billed = job.finalPrice ?? (earlier.filter(x => [300, 305].includes(Number(x.type))).pop()?.total || 0);
      const morning = { ...(job.morning || {}), docs: [...earlier, doc] };
      if (d.type === 10) Object.assign(morning, { id: m.id, number: m.number, url: m.url || '' });
      const changes = d.type === 10
        ? { price: total, priceNote: d.rows.length > 1 ? d.rows.map(r => r.description).join(', ') : '', quoteStatus: 'sent', quoteToken: job.quoteToken || uid() }
        : !isPast(job.day, job.start) ? {}  // an advance, before the job: the job itself is still open
        : [300, 305, 320].includes(d.type) ? { billedAt: new Date().toISOString(), finishedAt: job.finishedAt || new Date().toISOString(), finalPrice: gross, ...(d.type === 320 ? { paidAt: d.pay.date } : {}) }
        : d.type === 400 && paid + earlier.filter(x => x.type === 400).reduce((t, x) => t + (x.total || 0), 0) >= billed - 0.01 ? { paidAt: d.pay.date } : {};  // a part payment leaves the rest open
      const saved = await store.saveJob({ ...job, ...changes, morning });
      if (d.client.email && d.client.email !== who.email) {
        const key = phoneKey(d.client.phone || job.phone);
        await store.saveClient({ key, name: d.client.name, phone: d.client.phone || job.phone, email: d.client.email, city: who.city || '', address: who.address || '',
          note: who.note || '', returning: !!who.returning, favorite: !!who.favorite }).catch(() => {});
      }
      reload(); onClose();
      toast(m.demo ? `הדגמה: ${name} ${m.number} נוצרה (לא נשלחה למורנינג)` : `${name} ${m.number} נוצרה במורנינג${d.client.email ? ' ונשלחה במייל' : ''}`);
      const first = (d.client.name || '').split(' ')[0];
      const text = d.type === 10 ? quoteText(profile, { ...job, ...saved }, quoteUrl(saved.quoteToken))
        : `היי ${first}, ${name} מס׳ ${m.number} על סך ${money(doc.total)}${m.url ? `:\n${m.url}` : ' נשלחה אליך.'}\nתודה רבה!\n${profile.name || ''}`.trim();
      onMessage({ title: `${name} ל${d.client.name}`, text, phone: d.client.phone || job.phone });
    } catch (x) { setErr(x.message || 'השליחה נכשלה'); setBusy(false); }
  };

  if (st && !st.connected) return (
    <Sheet open onClose={onClose} label="מסמך במורנינג">
      <h3>מורנינג עוד לא מחובר</h3>
      <p className="muted">כדי להפיק הצעות מחיר, חשבוניות וקבלות ישירות מחשבונית ירוקה (morning), מחברים פעם אחת את מפתח ה-API בהגדרות.</p>
      {st.error && <p className="err">{st.error}</p>}
      <div className="row-gap"><a className="btn pri" href="#/settings" onClick={onClose}>לחיבור בהגדרות</a><button className="ghost" onClick={onClose}>סגירה</button></div>
    </Sheet>
  );
  return (
    <Sheet open onClose={onClose} label="מסמך במורנינג">
      <h3>🧾 {name} במורנינג {step === 'preview' && '· בדיקה לפני שליחה'}</h3>
      {st?.demo && <p className="demo-note">מצב הדגמה: שום דבר לא נשלח למורנינג. בחיבור אמיתי תופיע כאן התצוגה המקדימה של מורנינג.</p>}
      {st?.sandbox && <p className="demo-note">סביבת הבדיקות של מורנינג: המסמכים לא אמיתיים.</p>}
      {!st && <p className="muted">בודק חיבור…</p>}
      {step === 'edit' ? <>
        <div className="chips doc-types" role="radiogroup" aria-label="סוג מסמך">
          {DOC_TYPES.map(([t, label]) => <button key={t} type="button" role="radio" aria-checked={d.type === t} className={d.type === t ? 'on' : ''} onClick={() => setType(t)}>{label}</button>)}
        </div>
        <fieldset className="plain"><legend>הלקוח</legend>
          <div className="pick mq2">
            <div><label htmlFor="mq-name">שם</label><input id="mq-name" value={d.client.name} onChange={setC('name')} /></div>
            <div><label htmlFor="mq-phone">טלפון</label><input id="mq-phone" type="tel" dir="ltr" value={d.client.phone} onChange={setC('phone')} /></div>
            <div><label htmlFor="mq-email">אימייל (מורנינג ישלח אליו)</label><input id="mq-email" type="email" dir="ltr" value={d.client.email} onChange={setC('email')} placeholder="לא חובה" /></div>
            <div><label htmlFor="mq-city">עיר</label><input id="mq-city" value={d.client.city} onChange={setC('city')} /></div>
          </div>
          <label htmlFor="mq-addr">כתובת</label><input id="mq-addr" value={d.client.address} onChange={setC('address')} />
        </fieldset>
        <label htmlFor="mq-desc">כותרת המסמך</label><input id="mq-desc" value={d.description} onChange={e => setD({ ...d, description: e.target.value })} />
        {hasRows(d.type) && <fieldset className="plain"><legend>פירוט</legend>
          {d.rows.map((r, i) => (
            <div className="mq-row" key={i}>
              <input aria-label={`תיאור שורה ${i + 1}`} value={r.description} onChange={e => setRow(i, 'description', e.target.value)} placeholder="תיאור" />
              <input aria-label={`כמות שורה ${i + 1}`} inputMode="decimal" dir="ltr" value={r.quantity} onChange={e => setRow(i, 'quantity', e.target.value)} />
              <input aria-label={`מחיר שורה ${i + 1}`} inputMode="decimal" dir="ltr" value={r.price} onChange={e => setRow(i, 'price', e.target.value)} placeholder="₪" />
              {d.rows.length > 1 && <button type="button" className="ghost" onClick={() => setD({ ...d, rows: d.rows.filter((_, n) => n !== i) })} aria-label={`הסרת שורה ${i + 1}`}>×</button>}
            </div>
          ))}
          <div className="mq-foot">
            <button type="button" className="ghost" onClick={() => setD({ ...d, rows: [...d.rows, { description: '', quantity: 1, price: '' }] })}>+ שורה</button>
            <label className="inline"><input type="checkbox" checked={d.vatIncluded} onChange={e => setD({ ...d, vatIncluded: e.target.checked })} />המחירים כוללים מע״מ</label>
          </div>
          <p className="mq-total">סה״כ: <b>{money(gross)}</b> כולל מע״מ{!d.vatIncluded && total > 0 && <span className="muted small"> ({money(total)} + מע״מ 18%)</span>}</p>
        </fieldset>}
        {hasPayment(d.type) && <fieldset className="plain"><legend>התשלום שהתקבל</legend>
          <div className="pick mq2">
            <div><label htmlFor="mq-ptype">אמצעי תשלום</label>
              <select id="mq-ptype" value={d.pay.type} onChange={e => setPay('type', Number(e.target.value))}>{PAY_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
            <div><label htmlFor="mq-pdate">תאריך התשלום</label><input id="mq-pdate" type="date" dir="ltr" value={d.pay.date} onChange={e => setPay('date', e.target.value)} /></div>
            {d.type === 400 && <div><label htmlFor="mq-pprice">סכום (₪)</label><input id="mq-pprice" inputMode="decimal" dir="ltr" value={d.pay.price} onChange={e => setPay('price', e.target.value)} /></div>}
            {d.pay.type === 2 && <div><label htmlFor="mq-cheque">מספר צ׳ק</label><input id="mq-cheque" dir="ltr" value={d.pay.chequeNum} onChange={e => setPay('chequeNum', e.target.value)} /></div>}
          </div>
          {d.type === 320 && <p className="small muted">סכום התשלום: {money(paid)}, כמו סה״כ החשבונית.</p>}
        </fieldset>}
        {d.type !== 10 && earlier.length > 0 && <fieldset className="plain"><legend>קישור למסמך קודם {d.type === 330 ? '(חובה)' : '(סוגר אותו במורנינג)'}</legend>
          {earlier.map(x => <label key={x.id} className="inline"><input type="checkbox" checked={d.link.includes(x.id)}
            onChange={e => setD({ ...d, link: e.target.checked ? [...d.link, x.id] : d.link.filter(id => id !== x.id) })} />{docName(x.type)} {x.number}{x.total ? ` · ${money(x.total)}` : ''}</label>)}
        </fieldset>}
        <label htmlFor="mq-rem">הערות במסמך</label><textarea id="mq-rem" rows="4" value={d.remarks} onChange={e => setD({ ...d, remarks: e.target.value, remarksEdited: true })} />
        <p className="err" role="alert">{err}</p>
        <div className="row-gap"><button className="pri" disabled={busy || !st?.connected} onClick={preview}>{busy ? 'מכין…' : 'תצוגה מקדימה'}</button><button type="button" onClick={onClose}>ביטול</button></div>
      </> : <>
        {pdf ? <iframe className="pdf" title={`תצוגה מקדימה: ${name}`} src={`data:application/pdf;base64,${pdf}`} />
          : <div className="doc-prev" aria-label={`תצוגה מקדימה: ${name}`}>
            <div className="dp-head"><b>{profile.name}</b><span>{name}</span></div>
            <p><b>לכבוד:</b> {d.client.name}{d.client.city ? `, ${d.client.city}` : ''}<br /><span dir="ltr">{d.client.phone}</span>{d.client.email && <> · <span dir="ltr">{d.client.email}</span></>}{d.client.address && <><br />{d.client.address}</>}</p>
            <p><b>{d.description}</b></p>
            {hasRows(d.type) && <table><thead><tr><th>תיאור</th><th>כמות</th><th>מחיר</th><th>סה״כ</th></tr></thead>
              <tbody>{d.rows.map((r, i) => <tr key={i}><td>{r.description}</td><td>{num(r.quantity) || 1}</td><td>{money(num(r.price))}</td><td>{money(num(r.price) * (num(r.quantity) || 1))}</td></tr>)}</tbody></table>}
            {hasRows(d.type) && <p className="dp-total">סה״כ{d.type === 330 ? ' לזיכוי' : ' לתשלום'}: {money(gross)} כולל מע״מ</p>}
            {hasPayment(d.type) && <p><b>שולם:</b> {money(paid)} · {(PAY_TYPES.find(p => p[0] === d.pay.type) || [0, ''])[1]} · {d.pay.date}</p>}
            <p className="dp-rem">{d.remarks}</p>
          </div>}
        <ul className="mq-sum">
          <li>מסמך: <b>{name}</b>{d.link.length > 0 && d.type !== 10 ? ` · מקושר ל-${earlier.filter(x => d.link.includes(x.id)).map(x => `${docName(x.type)} ${x.number}`).join(', ')}` : ''}</li>
          <li>יישלח ל: <b>{d.client.name}</b>{d.client.email ? <> · מייל מורנינג ל-<span dir="ltr">{d.client.email}</span></> : ' · בלי מייל (רק וואטסאפ)'}</li>
          <li>סכום: <b>{money(hasRows(d.type) ? gross : paid)}</b> כולל מע״מ</li>
          <li>{d.type === 10 ? 'אחרי השליחה תיפתח הודעת וואטסאפ ללקוח עם קישור לאישור ההצעה.' : 'אחרי השליחה תיפתח הודעת וואטסאפ ללקוח עם הקישור למסמך.'}</li>
          {d.type !== 10 && <li>מסמך מס לא ניתן למחיקה אחרי ההפקה. טעות מתקנים בחשבונית זיכוי.</li>}
        </ul>
        <label className="inline confirm"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />בדקתי את המסמך ואני מאשר/ת להפיק ולשלוח</label>
        <p className="err" role="alert">{err}</p>
        <div className="row-gap"><button className="pri" disabled={!ok || busy} onClick={send}>{busy ? 'שולח…' : 'אישור סופי ושליחה'}</button><button type="button" onClick={() => setStep('edit')}>חזרה לעריכה</button></div>
      </>}
    </Sheet>
  );
}
