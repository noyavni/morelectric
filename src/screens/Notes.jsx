import { useEffect, useMemo, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast, SupplierTabs, copy } from '../components.jsx';
import { money } from '../util.js';
import { notesOf, billsWithNotes, checkMonths, num } from '../notes.js';
import { useGoods, readGoodsFile } from '../goods.js';
import { followed, isCredit } from './Invoices.jsx';

// Delivery notes against the supplier's monthly invoice. The files are read on the device; nothing goes to outside services.
const DONE = 'notes:done', dm = d => (d ? d.slice(5).split('-').reverse().join('.') : ''), monthName = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
const NONE = [];

export default function Notes({ profile }) {
  const toast = useToast(), [all, setAll] = useState(null);
  useEffect(() => { Promise.all([store.listInvoices(), store.listSupplierRules(), store.listNotes()]).then(([l, r, n]) => setAll({ l, r, n })).catch(e => { toast(e.message); setAll({ l: [], r: {}, n: [] }); }); }, []); // eslint-disable-line
  return <>
    <header className="top"><div className="bar"><div><h1>תעודות משלוח</h1><p>בדיקה מול החשבונית החודשית של הספק</p></div></div></header>
    <main><SupplierTabs on="notes" />{all ? <Check all={all} setAll={setAll} profile={profile} /> : <div className="center muted">טוען…</div>}</main>
  </>;
}

function Check({ all, setAll, profile }) {
  const toast = useToast(), [pick, setPick] = useState(''), [up, setUp] = useState(''), [open, setOpen] = useState(''), [msg, setMsg] = useState(false), [view, setView] = useState(null);
  const store_ = useMemo(() => followed(all.l, all.r), [all.l, all.r]);
  const invoices = useMemo(() => store_.items.filter(x => !isCredit(x)), [store_]);
  const files = useMemo(() => [...all.n, ...invoices], [all.n, invoices]);
  const { docs, left, keep } = useGoods(files);
  const { notes, bad, copies } = useMemo(() => notesOf(all.n, docs), [all.n, docs]);
  const months = useMemo(() => checkMonths(notes, billsWithNotes(invoices, docs)), [notes, invoices, docs]);
  const done = new Set((all.r[DONE]?.topic || '').split('\n').filter(Boolean)), isOpen = i => !done.has(i.id);
  const mark = async i => {
    const s = new Set(done); s.has(i.id) ? s.delete(i.id) : s.add(i.id); const topic = [...s].join('\n'), old = all.r;
    setAll(a => ({ ...a, r: { ...a.r, [DONE]: { topic } } }));
    try { await store.saveSupplierRules([DONE], { name: '', topic, kind: '' }); } catch (e) { setAll(a => ({ ...a, r: old })); toast(e.message || 'השמירה נכשלה'); }
  };
  const upload = async e => {
    const list = [...(e.target.files || [])]; e.target.value = '';
    const pdfs = list.filter(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name)), no = [], have = new Set(notes.map(n => n.no)); let ok = 0, dup = 0, n = 0, month = '';
    if (list.length > pdfs.length) no.push('קבצים שאינם PDF');
    for (const f of pdfs) {
      setUp(`מעלה ${++n} מתוך ${pdfs.length}…`);
      try {
        const d = await readGoodsFile(f), nos = [...new Set(d.pages.filter(p => p.lines.length).map(p => p.no).filter(Boolean))], date = d.pages.find(p => p.date)?.date;
        if (d.invoice) { no.push(`${f.name} הוא חשבונית`); continue; }
        if (nos.length && nos.every(x => have.has(x))) { dup++; continue; }
        const x = await store.uploadInvoice(f, { kind: 'delivery', supplier: store_.name, subject: `תעודת משלוח ${nos.join(', ')}`.trim().slice(0, 200), date: date || new Date().toLocaleDateString('en-CA'), dateChecked: true });
        nos.forEach(x => have.add(x)); keep(x.id, d); setAll(a => ({ ...a, n: [...a.n, x] })); ok++; month = date?.slice(0, 7) || month;
      } catch (x) { no.push(`${f.name}: ${x.message || 'ההעלאה נכשלה'}`); }
    }
    setUp(''); if (month) setPick(month);
    toast([ok && (ok === 1 ? 'תעודה אחת הועלתה' : `${ok} קבצים הועלו`), dup && `${dup} כבר היו במערכת`, no.length && `לא הועלו: ${no.join(', ')}`].filter(Boolean).join(' · ') || 'לא נבחרו קבצים');
  };
  const show = async f => { try { setView({ f, url: URL.createObjectURL(await store.invoiceBlob(f)) }); } catch (x) { toast(x.message); } };
  const hide = () => { if (view) URL.revokeObjectURL(view.url); setView(null); };
  const remove = async f => { try { await store.deleteInvoices([f]); setAll(a => ({ ...a, n: a.n.filter(x => x.id !== f.id) })); toast('התעודה נמחקה'); } catch (x) { toast(x.message || 'המחיקה נכשלה'); } };

  const m = months.find(x => x.month === pick) || months.find(x => x.issues.some(isOpen)) || months.find(x => x.notes.some(n => n.file)) || months[0];
  const billed = m?.bills.length > 0, uploaded = m ? m.notes.length : 0, got = m ? m.notes.filter(n => n.bill).length : 0, issues = m?.issues || NONE, openOnes = issues.filter(isOpen);
  const ask = openOnes.filter(i => i.sum > 0.009), sum = ask.reduce((t, i) => t + i.sum, 0), under = -openOnes.reduce((t, i) => t + Math.min(0, i.sum), 0);
  const credits = m ? store_.items.filter(x => isCredit(x) && x.date.slice(0, 7) === m.month) : NONE;
  const state = x => { const n = x.issues.filter(isOpen).length; return !x.bills.length ? ['wait', 'ממתין לחשבונית'] : !x.notes.length ? ['wait', 'אין תעודות'] : n ? ['bad', n === 1 ? 'חריגה אחת' : `${n} חריגות`] : x.missing.length ? ['wait', x.missing.length === 1 ? 'חסרה תעודה' : `חסרות ${x.missing.length} תעודות`] : ['ok', x.issues.length ? 'הכול טופל' : 'הכול תואם']; };
  const say = v => (typeof v === 'number' ? money(v) : v);
  const letter = m && [`שלום, בדקתי את חשבונית ${m.bills.map(b => b.no).filter(Boolean).join(', ')} מול תעודות המשלוח של ${monthName(m.month)} ומצאתי אי התאמות:`, '',
    ...ask.map((i, n) => `${n + 1}. תעודה ${i.note}${i.item ? `, ${i.item}` : ''}${i.sku ? ` (מק"ט ${i.sku})` : ''}: ${i.text || `בתעודה ${say(i.was)}, בחשבונית ${say(i.now)}`}. הפרש ${money(i.sum)} כולל מע"מ`), '',
    `סך הכול לזיכוי: ${money(sum)} כולל מע"מ. אשמח לזיכוי.`, `תודה${profile?.name ? `, ${profile.name}` : ''}`].join('\n');

  return <section className="dn">
    <input type="file" multiple accept="application/pdf,.pdf" className="sr-only" id="dn-up" onChange={upload} disabled={!!up || !store_.name} />
    <label htmlFor="dn-up" className="btn file-btn">{up || 'העלאת תעודות משלוח (PDF)'}</label>
    <p className="muted small">{store_.name ? `הבדיקה היא מול החשבוניות של ${store_.name}. אפשר לבחור כמה קבצים יחד.` : 'עדיין אין חשבוניות של ספק להשוות אליהן.'}</p>
    {left > 0 && <p className="cmp-wait" role="status">קורא קבצים… נשארו {left}</p>}
    {bad.map(b => <div className="card dn-issue" key={b.file.id}><h3><span>{b.file.fileName}</span><b className="wait">לא נקרא</b></h3><p>{b.why}</p><div className="row-gap"><button onClick={() => show(b.file)}>פתיחה</button><Remove go={() => remove(b.file)} /></div></div>)}
    {copies.map(f => <div className="card dn-issue" key={f.id}><h3><span>{f.fileName}</span><b className="wait">עותק נוסף</b></h3><p>התעודה כבר במערכת ונספרת פעם אחת</p><div className="row-gap"><Remove go={() => remove(f)} /></div></div>)}
    {months.length > 0 && <div className="dn-months" role="group" aria-label="חודש">{months.map(x => { const [c, t] = state(x); return <button key={x.month} aria-pressed={x === m} className={x === m ? 'on' : ''} onClick={() => { setPick(x.month); setMsg(false); setOpen(''); }}>{monthName(x.month)}<small className={c}>{t}</small></button>; })}</div>}
    {!months.length && !left && store_.name && <p className="muted">עדיין אין חשבונית חודשית שמפרטת תעודות משלוח.</p>}
    {m && <>
      <div className="card dn-sum">
        {!billed ? <><b className="wait">ממתין לחשבונית</b><p>כשהחשבונית של {monthName(m.month)} תיכנס, הבדיקה תרוץ לבד.</p></>
          : !uploaded ? <><b className="wait">עוד לא הועלו תעודות</b><p>אחרי ההעלאה כל תעודה תיבדק מול החשבונית</p></>
          : sum > 0.009 ? <><b className="bad">{money(sum)} לזיכוי</b><p>חויבת ביותר ממה שכתוב בתעודות, כולל מע"מ{under > 0.009 && `. מנגד, חויבת בפחות ב-${money(under)}`}</p></>
          : under > 0.009 ? <><b className="wait">{money(under)} פחות מהתעודות</b><p>חויבת בפחות ממה שקיבלת, כולל מע"מ</p></>
          : openOnes.length ? <><b className="wait">{openOnes.length === 1 ? 'דבר אחד לבדיקה' : `${openOnes.length} דברים לבדיקה`}</b><p>אין הפרש כספי פתוח</p></>
          : m.missing.length ? <><b className="wait">התעודות שהועלו תואמות</b><p>{m.missing.length === 1 ? 'תעודה אחת עוד לא הועלתה' : `${m.missing.length} תעודות עוד לא הועלו`}, ולכן הבדיקה חלקית</p></>
          : <><b className="ok">{issues.length ? 'הכול טופל' : 'הכול תואם'}</b><p>{issues.length ? 'כל החריגות סומנו כטופלו' : 'כל התעודות מתאימות לחשבונית'}</p></>}
        <dl>{m.bills.map(b => <div key={b.inv.id}><dt>חשבונית {b.no}</dt><dd>{b.inv.amount == null ? 'בלי סכום' : money(b.inv.amount)}</dd></div>)}
          {billed && <div><dt>תעודות בחשבונית</dt><dd>{got} מתוך {got + m.missing.length} הועלו</dd></div>}
          {credits.length > 0 && <div><dt>זיכויים שהתקבלו</dt><dd>{money(credits.reduce((t, x) => t + Math.abs(x.amount || 0), 0))}</dd></div>}</dl>
      </div>
      {uploaded > 0 && issues.length > 0 && <><h2>חריגות</h2>{issues.map(i => <div className={`card dn-issue${isOpen(i) ? '' : ' done'}`} key={i.id}>
        <h3><span>{i.type}</span>{Math.abs(i.sum) > 0.009 && <b className={i.sum > 0 ? 'bad' : 'wait'}>{money(Math.abs(i.sum))}</b>}</h3>
        <p>{[i.item, i.text, i.note && `תעודה ${i.note}`].filter(Boolean).join(' · ')}</p>
        {i.was != null && <div className="dn-vs"><div>בתעודה<b>{say(i.was)}</b></div><div>בחשבונית<b>{say(i.now)}</b></div></div>}
        <div className="row-gap"><button onClick={() => mark(i)}>{isOpen(i) ? 'טופל' : 'החזרה לבדיקה'}</button></div></div>)}</>}
      {ask.length > 0 && <div className="card">{!msg ? <button className="pri" onClick={() => setMsg(true)}>הכנת הודעה לספק לבקשת זיכוי</button>
        : <><label htmlFor="dn-msg">הודעה לספק</label><textarea id="dn-msg" readOnly value={letter} /><button className="pri" onClick={() => copy(letter, toast)}>העתקה</button></>}</div>}
      {uploaded > 0 && <h2>התעודות של {monthName(m.month)}</h2>}
      {m.notes.map(n => { const mine = issues.filter(i => i.note === n.no), on = open === n.no, keys = [...new Set([...n.items.keys(), ...(n.billed?.items.keys() || [])])];
        return <div className="dn-note" key={n.no}><button className="ghost" aria-expanded={on} onClick={() => setOpen(on ? '' : n.no)}><span><b>{n.no}</b><small className="muted">{[dm(n.date), n.place].filter(Boolean).join(' · ')}</small></span>
          <b className={!billed ? 'wait' : !n.bill ? 'wait' : mine.some(isOpen) ? 'bad' : 'ok'}>{!billed ? 'ממתינה' : !n.bill ? 'לא חויבה' : mine.some(isOpen) ? (mine.length === 1 ? 'חריגה אחת' : `${mine.length} חריגות`) : mine.length ? 'טופלה' : 'תואמת'}</b></button>
          {on && <><table><thead><tr><th>פריט</th><th>בתעודה</th><th>בחשבונית</th></tr></thead><tbody>{keys.map(k => { const d = n.items.get(k), b = n.billed?.items.get(k), any = b || d; return <tr key={k}><td>{any.desc || 'פריט'}{any.sku && <small>מק"ט <span dir="ltr">{any.sku}</span></small>}</td>
            <td>{d ? num(d.qty) : 'אין'}{d?.price > 0 && <small>{money(d.price)}</small>}</td><td className={mine.some(i => i.id.split('|')[2] === k) ? 'bad' : ''}>{b ? num(b.qty) : n.bill ? 'אין' : ''}{b?.price > 0 && <small>{money(b.price)}</small>}</td></tr>; })}</tbody></table>
            <div className="row-gap"><button onClick={() => show(n.file)}>פתיחת התעודה</button><Remove go={() => remove(n.file)} /></div></>}
        </div>; })}
      {uploaded > 0 && m.missing.length > 0 && <><h2>תעודות שעוד לא הועלו</h2>{m.missing.map(x => <div className="dn-note" key={x.no}><button className="ghost" disabled><span><b>{x.no}</b><small className="muted">{x.place}</small></span><b className="wait">{money(x.sum)}</b></button></div>)}</>}
    </>}
    <Sheet open={!!view} onClose={hide} label="תעודת משלוח">{view && <><h2>{view.f.fileName}</h2><iframe className="pdf" title={view.f.fileName} src={view.url} /><div className="row-gap"><a className="btn" href={view.url} download={view.f.fileName || 'note.pdf'}>הורדה</a><button onClick={hide}>סגירה</button></div></>}</Sheet>
  </section>;
}

// A second click confirms; nothing is deleted by one tap.
function Remove({ go }) {
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 5000); return () => clearTimeout(t); }, [sure]);
  return <button className="danger" onClick={() => (sure ? go() : setSure(true))}>{sure ? 'למחוק את התעודה?' : 'מחיקה'}</button>;
}
