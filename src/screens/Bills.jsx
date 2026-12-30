import { useRef, useState } from 'react';
import * as store from '../store.js';
import { useToast } from '../components.jsx';
import { readInvoicePdf } from '../pdf.js';
import { dmyDay, today } from '../util.js';

// Bills that reached the mailbox without a PDF (only a link, or the file was dropped in forwarding). The Gmail script
// reports them; each one is a row of the owner's own settings: 'bill:<email id>' -> { name, topic: details, kind: open|done|skip }.
const KEY = 'bill:';
const read = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const norm = s => String(s || '').trim().toLowerCase();
export function billsOf(rules, list = []) {
  const files = new Set(list.map(x => norm(x.fileName)).filter(Boolean));
  return Object.entries(rules).filter(([k]) => k.startsWith(KEY)).map(([key, r]) => {
    const { date = '', subject = '', link = '', url = '', file = '', lost = false } = read(r.topic);
    // a dropped file that came in later with another email needs nothing more
    const arrived = !!file && files.has(norm(file));
    return { key, raw: r, name: r.name || 'ספק לא ידוע', date, subject, lost, url: /^https?:\/\/[^\s"'<>]+$/i.test(url) && hostOf(url) ? url : '', link: /^https:\/\/mail\.google\.com\//.test(link) ? link : '', arrived, state: r.kind === 'open' && arrived ? 'done' : r.kind || 'open' };
  }).sort((a, b) => b.date.localeCompare(a.date));
}
// Something from the same business close to the email's date may be this very bill, uploaded by hand.
// The email itself, through Google's account page: without it a device that is not signed in lands on Google's advertising page.
const mailUrl = link => `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(link)}`;
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const near = (b, list) => list.find(x => norm(x.supplier) === norm(b.name) && [x.date, x.emailDate].some(d => d && b.date && Math.abs(Date.parse(d) - Date.parse(b.date)) <= 10 * 864e5));

export default function Bills({ rules, list, setRules, reload, show, openFolder, filedAs }) {
  const toast = useToast(), fileRef = useRef(), target = useRef(null);
  const [busy, setBusy] = useState(''), [who, setWho] = useState(''), [old, setOld] = useState(false), [filed, setFiled] = useState('');
  const all = billsOf(rules, list), open = all.filter(b => b.state === 'open'), closed = all.filter(b => b.state !== 'open');
  const count = open.reduce((m, b) => m.set(b.name, (m.get(b.name) || 0) + 1), new Map());
  const names = [...count].sort((a, b) => b[1] - a[1]), pick = count.has(who) ? who : '';
  const rows = pick ? open.filter(b => b.name === pick) : open;
  const mark = async (b, kind) => {
    const rule = { ...b.raw, kind };
    await store.saveSupplierRules([b.key], rule); setRules(r => ({ ...r, [b.key]: rule }));
  };
  const set = async (b, kind, text) => { try { await mark(b, kind); toast(text); } catch (e) { toast(e.message || 'השמירה נכשלה'); } };
  const upload = async e => {
    const f = e.target.files[0], b = target.current; e.target.value = '';
    if (!f || !b) return;
    if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) { toast('רק קובץ PDF'); return; }
    setBusy(b.key);
    try {
      let r = {}; try { r = await readInvoicePdf(f); } catch { /* the email's date is used */ }
      const inv = await store.uploadInvoice(f, { date: r.date || b.date || today(), dateChecked: !!r.date, amount: r.amount, supplier: b.name });
      // the email did not say who sent it: the name in the document is used
      const { supplier, topic } = filedAs({ ...inv, supplier: '' }, r), name = /@|לא ידוע/.test(b.name) && supplier ? supplier : b.name;
      // filed under this name for good: the smart sort does not rename it or move it to another tab
      try { await store.saveInvoice({ id: inv.id, supplier: name, ...(topic && topic !== 'other' ? { topic } : {}), kind: 'expense', manual: true, dateChecked: true }); await mark(b, 'done'); }
      catch { toast('החשבונית נכנסה, אבל הסימון נכשל. לחצו "טופל".'); }
      setFiled(name); await reload();
    } catch (x) { toast(x.message || 'ההעלאה נכשלה'); }
    setBusy('');
  };
  return <section className="bills">
    <p className="muted small kind-note">חשבונות שהגיעו למייל בלי קובץ. הסקריפט מנסה להוריד לבד את מי שיש לו קישור, וכאן נשאר רק מה שהוא לא הצליח. פותחים את החשבונית, שומרים אותה כ-PDF ומעלים כאן. אחרי ההעלאה היא נכנסת להוצאות ויורדת מהרשימה.</p>
    <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="קובץ החשבונית" tabIndex={-1} onChange={upload} />
    {filed && <p className="bill-filed" role="status"><span>✓ החשבונית עברה להוצאות, לתיקייה <b>{filed}</b></span><button onClick={() => openFolder(filed)}>פתיחת התיקייה</button></p>}
    {names.length > 1 && <div className="chips" role="radiogroup" aria-label="ספק">
      <button role="radio" aria-checked={!pick} className={pick ? '' : 'on'} onClick={() => setWho('')}>כולם ({open.length})</button>
      {names.map(([n, c]) => <button key={n} role="radio" aria-checked={pick === n} className={pick === n ? 'on' : ''} onClick={() => setWho(n)}>{n} ({c})</button>)}
    </div>}
    {!all.length ? <div className="empty">הרשימה תתמלא אחרי שהסקריפט החדש ירוץ בגוגל.</div> : !open.length && <div className="empty">הכול טופל ✓</div>}
    <div className="list">{rows.map(b => {
      const dup = near(b, list);
      return <article className="bill" key={b.key}>
        <h3>{b.name}</h3>
        <p className="muted small">{dmyDay(b.date)} · {b.lost ? 'הקובץ נשמט בהעברה' : 'הגיע רק קישור'}{b.url && ` · ${hostOf(b.url)}`}</p>
        {b.subject && <p className="small bill-sub">{b.subject}</p>}
        {dup && <p className="small bill-dup">ייתכן שכבר במערכת: <button className="linklike" onClick={() => show(dup)}>חשבונית מ-{dmyDay(dup.date)}</button></p>}
        <div className="row-gap">
          {b.url ? <a className="btn pri" href={b.url} target="_blank" rel="noopener noreferrer">פתיחת החשבונית</a>
            : b.link && <a className="btn" href={mailUrl(b.link)} target="_blank" rel="noopener noreferrer">פתיחת המייל</a>}
          <button className={b.url ? '' : 'pri'} disabled={!!busy} onClick={() => { target.current = b; fileRef.current.click(); }}>{busy === b.key ? 'מעלה…' : 'העלאת PDF'}</button>
          <button className="ghost" disabled={!!busy} onClick={() => set(b, 'done', 'סומן כטופל')}>טופל</button>
          <button className="ghost" disabled={!!busy} onClick={() => set(b, 'skip', 'הוסר מהרשימה')}>לא רלוונטי</button>
        </div>
      </article>;
    })}</div>
    {closed.length > 0 && <>
      <button className="linklike small" aria-expanded={old} onClick={() => setOld(!old)}>טופלו ({closed.length})</button>
      {old && <ul className="inv-list">{closed.map(b => <li key={b.key}><span className="bill-old"><b>{b.name}</b><small className="muted">{dmyDay(b.date)} · {b.state === 'skip' ? 'לא רלוונטי' : b.arrived ? 'הקובץ הגיע' : 'טופל'}</small></span>{!(b.arrived && b.raw.kind === 'open') && <button className="ghost" onClick={() => set(b, 'open', 'הוחזר לרשימה')}>החזרה</button>}</li>)}</ul>}
    </>}
  </section>;
}
