import { useState } from 'react';
import * as store from '../store.js';
import { Sheet, copy, useToast } from '../components.jsx';
import { debtText, money, phoneKey, telLink, today, waLink } from '../util.js';
import MorningDoc, { docName, docsOf } from './MorningDoc.jsx';
import { finishState } from './FinishJob.jsx';

// "מי חייב לי": clients who were billed and haven't paid. Built from the jobs: the final price, less receipts and credit notes.
const r2 = n => Math.round(n * 100) / 100;
const localDay = iso => (iso.length > 10 ? new Date(iso).toLocaleDateString('en-CA') : iso);
const daysSince = d => Math.max(0, Math.round((new Date(`${today()}T12:00`) - new Date(`${localDay(d)}T12:00`)) / 864e5));
const daysText = n => (n === 0 ? 'מהיום' : n === 1 ? 'יום אחד' : n === 2 ? 'יומיים' : `${n} ימים`);
const agoText = n => (n === 0 ? 'היום' : n === 1 ? 'אתמול' : `לפני ${daysText(n)}`);
const dm = d => { const [, m, x] = localDay(d).split('-'); return `${+x}.${+m}`; };

// What is still owed on one job, or null. An invoice made before "סיימתי" existed counts too.
export function owedOn(j) {
  if (j.kind === 'block' || j.paidAt) return null;
  const docs = docsOf(j), of = t => docs.filter(d => Number(d.type) === t), sum = xs => xs.reduce((t, d) => t + (Number(d.total) || 0), 0);
  if (of(320).length) return null;  // an invoice-receipt: paid when it was made
  const doc = [...of(305), ...of(300)].pop();
  const total = j.billedAt && j.finalPrice != null ? j.finalPrice : doc ? Number(doc.total) || 0 : 0, left = r2(total - sum(of(400)) - sum(of(330)));
  if (!(left > 0)) return null;
  const since = doc?.date || j.billedAt;
  return { job: j, left, total, part: left < total, since, days: daysSince(since), doc };
}
export function debtors(jobs) {
  const by = new Map();
  for (const j of jobs) { const o = owedOn(j); if (!o) continue; const k = phoneKey(j.phone) || j.clientName || j.id, c = by.get(k) || { key: k, name: j.clientName || j.title || 'לקוח', phone: j.phone, items: [] }; c.items.push(o); by.set(k, c); }
  return [...by.values()].map(c => { const items = c.items.sort((a, b) => b.days - a.days), last = items.map(o => o.job.morning?.reminded || '').sort().pop(); return { ...c, items, total: r2(items.reduce((t, o) => t + o.left, 0)), days: items[0].days, reminded: last || null }; })
    .sort((a, b) => b.days - a.days || b.total - a.total);
}

// One line at the top of the calendar that leads here.
export function OwedLine({ jobs }) {
  const list = debtors(jobs); if (!list.length) return null;
  return <a className="owed-line" href="#/clients/owed"><span>חייבים לך <b>{money(r2(list.reduce((t, c) => t + c.total, 0)))}</b> · {list.length === 1 ? 'לקוח אחד' : `${list.length} לקוחות`}</span><span aria-hidden="true">‹</span></a>;
}

export default function Owed({ jobs, clients, profile, reload }) {
  const [remind, setRemind] = useState(null), [pay, setPay] = useState(null), [doc, setDoc] = useState(null), [msg, setMsg] = useState(null);
  const list = debtors(jobs), total = r2(list.reduce((t, c) => t + c.total, 0)), late = list.filter(c => c.days >= 30);
  const open = jobs.filter(j => finishState(j) === 'open');
  return <section className="owed" aria-label="מי חייב לי">
    {list.length > 0 && <div className="owed-sum"><div><small>סה"כ חייבים לך</small><b>{money(total)}</b></div><div><small>לקוחות</small><b>{list.length}</b></div>{late.length > 0 && <div className="late"><small>מעל 30 יום</small><b>{money(r2(late.reduce((t, c) => t + c.total, 0)))}</b></div>}</div>}
    {!list.length && <div className="empty">אף אחד לא חייב לך כרגע. עבודה שחויבה ועוד לא שולמה תופיע כאן.</div>}
    {open.length > 0 && <p className="owed-open"><a href="#/">{open.length === 1 ? 'עוד עבודה אחת הסתיימה ולא חויבה' : `עוד ${open.length} עבודות הסתיימו ולא חויבו`} ({money(r2(open.reduce((t, j) => t + (j.finalPrice || 0), 0)))})</a></p>}
    <ul>{list.map(c => <li key={c.key} className={c.days >= 30 ? 'late' : c.days >= 14 ? 'mid' : ''}>
      <div className="owed-head"><div><h3>{c.name}</h3><span className="owed-days">{daysText(c.days)}</span></div><b>{money(c.total)}</b></div>
      <ul className="owed-jobs">{c.items.map(o => <li key={o.job.id}><span>{o.job.title || o.job.note || 'עבודה'}<small className="muted"> · {dm(o.since)}{o.doc && ` · ${docName(o.doc.type)} ${o.doc.number}`}{o.part && ` · שולמו ${money(r2(o.total - o.left))} מתוך ${money(o.total)}`}</small></span>{c.items.length > 1 && <span>{money(o.left)}</span>}</li>)}</ul>
      {c.reminded && <p className="muted small">תזכורת אחרונה: {agoText(daysSince(c.reminded))}</p>}
      <div className="owed-acts"><button className="pri" onClick={() => setRemind(c)}>תזכורת</button><button onClick={() => setPay(c)}>שילם</button>{c.phone && <a className="btn" href={telLink(c.phone)} aria-label={`חיוג ל${c.name}`}>חיוג</a>}</div>
    </li>)}</ul>
    <Remind client={remind} profile={profile} onClose={() => setRemind(null)} reload={reload} />
    <Paid client={pay && (list.find(c => c.key === pay.key) || null)} onClose={() => setPay(null)} reload={reload} receipt={o => { setPay(null); setDoc({ job: o.job, who: clients.find(c => c.key === phoneKey(o.job.phone)) || {}, price: o.left, type: 400 }); }} />
    <MorningDoc req={doc} profile={profile} reload={reload} onClose={() => setDoc(null)} onMessage={setMsg} />
    <Send msg={msg} onClose={() => setMsg(null)} />
  </section>;
}

// The reminder is ready to send and can be changed first; sending it keeps the date.
function Remind({ client, profile, onClose, reload }) {
  const toast = useToast();
  const sent = async () => {
    try { const now = new Date().toISOString(); for (const o of client.items) await store.saveJob({ ...o.job, morning: { ...(o.job.morning || {}), reminded: now } }); reload(); }
    catch { toast('ההודעה נפתחה, אבל תאריך התזכורת לא נשמר'); }
    onClose();
  };
  return <Send msg={client && { title: `תזכורת ל${client.name}`, phone: client.phone, text: debtText(profile, client) }} onClose={onClose} onSent={sent} />;
}
function Send({ msg, onClose, onSent }) {
  const toast = useToast(), [edit, setEdit] = useState({ of: '', text: '' });
  const text = msg && edit.of === msg.text ? edit.text : msg?.text || '';
  return <Sheet open={!!msg} onClose={onClose} label="הודעה ללקוח">{msg && <>
    <h3>{msg.title}</h3>
    <label htmlFor="owed-text">אפשר לשנות לפני השליחה</label><textarea id="owed-text" rows="8" value={text} onChange={e => setEdit({ of: msg.text, text: e.target.value })} />
    <div className="row-gap">{msg.phone ? <a className="btn pri" href={waLink(msg.phone, text)} target="_blank" rel="noopener" onClick={() => onSent?.()}>שליחה בוואטסאפ</a> : <span className="muted">אין מספר טלפון ללקוח הזה.</span>}
      <button onClick={() => copy(text, toast)}>העתקה</button><button className="ghost" onClick={onClose}>סגירה</button></div></>}</Sheet>;
}

// Money came in: a receipt in Morning (it also closes the invoice there), or only a mark here.
function Paid({ client, onClose, reload, receipt }) {
  const toast = useToast(), [busy, setBusy] = useState('');
  const mark = async o => {
    setBusy(o.job.id);
    try { await store.saveJob({ ...o.job, paidAt: today() }); reload(); toast('סומן כשולם'); if (client.items.length < 2) onClose(); } catch (e) { toast(e.message || 'השמירה נכשלה'); }
    setBusy('');
  };
  return <Sheet open={!!client} onClose={onClose} label="סימון תשלום">{client && <>
    <h3>{client.name} שילם/ה?</h3>
    <ul className="owed-pay">{client.items.map(o => <li key={o.job.id}><p><b>{o.job.title || o.job.note || 'עבודה'}</b> · {money(o.left)}</p>
      <div className="row-gap"><button className="pri" onClick={() => receipt(o)}>הפקת קבלה במורנינג</button><button disabled={!!busy} onClick={() => mark(o)}>רק סימון כשולם</button></div></li>)}</ul>
    <p className="muted small">שולם רק חלק? מפיקים קבלה על הסכום שהתקבל, והיתרה תישאר ברשימה.</p>
    <button className="ghost" onClick={onClose}>סגירה</button></>}</Sheet>;
}
