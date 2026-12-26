import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { Sheet, MessageSheet, useToast, Logo, copy, Attachments, DayTabs } from '../components.jsx';
import MorningDoc, { MorningDocs } from './MorningDoc.jsx';
import { FinishPanel, FinishSheet, FINISH_LABEL, Unbilled, canFinish, docFor, finishState } from './FinishJob.jsx';
import { OwedLine } from './Owed.jsx';
import { CostSheet, ProfitPanel } from './Profit.jsx';
import { Colleagues } from './Settings.jsx';
import { DAY_NAMES, addDays, today, parseDay, dayLabel, hh, durText, hoursFor, holding, isPast, overlaps, room, freeHours, confirmText, reminderText, waLink, colleagueText, transferClientText, transferUrl, transferState, transferLabel, TRANSFER_STATES, uid, money, phoneKey, catIcon, categoryOf } from '../util.js';

export default function Calendar({ profile, jobs, clients = [], reload, setProfile }) {
  const favs = new Set(clients.filter(c => c.favorite).map(c => c.key));
  const [from, setFrom] = useState(today());
  const [sel, setSel] = useState(today());
  const [add, setAdd] = useState(null);      // hour clicked for a new item
  const [open, setOpen] = useState(null);    // job being viewed
  const [msg, setMsg] = useState(null);
  const [md, setMd] = useState(null); // job getting a Morning document (invoice, receipt…)
  const [costs, setCosts] = useState(null);
  const [fin, setFin] = useState(null); // job being closed with "סיימתי"
  const [blockDay, setBlockDay] = useState(false);
  const [transfer, setTransfer] = useState(null); // job being handed to a colleague
  const toast = useToast();
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));

  // Start on the first day that still has working hours left.
  useEffect(() => {
    for (let i = 0; i < 14; i++) { const k = addDays(today(), i), sp = hoursFor(profile, k); if (sp && !isPast(k, sp[1] - 1)) { setSel(k); return; } }
  }, [profile]);

  const dayJobs = holding(jobs).filter(j => j.day === sel).sort((a, b) => a.start - b.start);
  const span = hoursFor(profile, sel);
  const dayBlocks = dayJobs.filter(j => j.allDay);
  const canBlockDay = span && !isPast(sel, span[1] - 1) && freeHours(profile, jobs, sel).length > 0;
  // One-tap block / unblock of a single hour.
  const quickBlock = async h => {
    try { await store.saveJob({ day: sel, start: h, duration: 1, kind: 'block', status: 'approved', title: 'חסום' }); reload(); toast(`${hh(h)} נחסמה ללקוחות`); }
    catch (e) { toast(e.message || 'החסימה נכשלה'); }
  };
  const quickUnblock = async j => {
    try { await store.deleteJob(j.id); reload(); toast(j.duration > 1 ? `${hh(j.start)}–${hh(j.start + j.duration)} פנויות שוב` : `${hh(j.start)} פנויה שוב`); }
    catch (e) { toast(e.message || 'הפעולה נכשלה'); }
  };
  const unblockDay = async () => {
    try { await store.deleteJobs(dayBlocks.map(j => j.id)); reload(); toast('החסימה הוסרה. השעות פנויות שוב ללקוחות.'); }
    catch (e) { toast(e.message || 'הפעולה נכשלה'); }
  };
  const bill = (j, payType) => setMd(docFor(j, clients.find(c => c.key === phoneKey(j.phone)) || {}, payType));
  const tomorrow = addDays(today(), 1);
  const remind = jobs.filter(j => j.day === tomorrow && j.status === 'approved' && j.kind !== 'block' && j.phone).sort((a, b) => a.start - b.start);

  // Build the agenda: working hours plus anything booked outside them.
  const rows = [];
  if (span || dayJobs.length) {
    let h = Math.min(span ? span[0] : 24, ...dayJobs.map(j => j.start));
    const end = Math.max(span ? span[1] : 0, ...dayJobs.map(j => j.start + j.duration));
    while (h < end) {
      const j = dayJobs.find(x => x.start <= h && h < x.start + x.duration);
      if (j) { rows.push({ job: j }); h = Math.max(h + 1, j.start + j.duration); }
      else { const inside = span && h >= span[0] && h < span[1]; rows.push({ free: h, inside }); h++; }
    }
  }

  return (
    <>
      <header className="top">
        <div className="bar">
          <div><h1>{profile.name}</h1><p>{dayJobs.filter(j => j.kind !== 'block').length ? `${dayJobs.filter(j => j.kind !== 'block').length} עבודות ב${dayLabel(sel)}` : dayLabel(sel)}</p></div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="icon-btn" aria-label="שבוע קודם" onClick={() => setFrom(addDays(from, -7))}>›</button>
            <button className="icon-btn" onClick={() => { setFrom(today()); setSel(today()); }}>היום</button>
            <button className="icon-btn" aria-label="שבוע הבא" onClick={() => setFrom(addDays(from, 7))}>‹</button>
          </div>
        </div>
        <div className="strip">
          {days.map(k => {
            const d = parseDay(k), sp = hoursFor(profile, k), list = holding(jobs).filter(j => j.day === k);
            const used = list.reduce((t, j) => t + j.duration, 0), pend = list.filter(j => j.status === 'pending').length;
            return (
              <button key={k} className={k === sel ? 'on' : ''} aria-pressed={k === sel} onClick={() => setSel(k)}>
                <small>{k === today() ? 'היום' : DAY_NAMES[d.getDay()]}</small>
                <b>{d.getDate()}.{d.getMonth() + 1}</b>
                <span className="load"><i style={{ width: sp ? `${Math.min(100, used / (sp[1] - sp[0]) * 100)}%` : 0 }} /></span>
              </button>
            );
          })}
        </div>
      </header>
      <main>
        <DayTabs on="calendar" />
        <Unbilled jobs={jobs} onBill={j => bill(j)} onFinish={setFin} onOpen={setOpen} reload={reload} />
        <OwedLine jobs={jobs} />
        <TransferAnswers jobs={jobs} profile={profile} reload={reload} onMessage={setMsg} onTransfer={setTransfer} />
        <div className="cols">
          <section aria-label="סדר היום">
            {(dayBlocks.length > 0 || canBlockDay) && (
              <div className="daybar">
                {dayBlocks.length > 0
                  ? <><span><b>היום חסום ללקוחות</b>{dayBlocks[0].title ? ` · ${dayBlocks[0].title}` : ''}</span><button onClick={unblockDay}>ביטול חסימת היום</button></>
                  : <><span className="muted">צריך את כל היום?</span><button onClick={() => setBlockDay(true)}>חסימת יום שלם</button></>}
              </div>
            )}
            {!rows.length && <div className="off">{DAY_NAMES[parseDay(sel).getDay()]} מוגדר כיום חופש. אפשר לשנות בהגדרות.</div>}
            {rows.map(r => r.job ? (
              <div className="hrow" key={r.job.id}>
                <div className="t">{hh(r.job.start)}<small>עד {hh(r.job.start + r.job.duration)}</small></div>
                {r.job.kind === 'block' ? (
                  <div className="slot">
                    <JobCard job={r.job} onOpen={() => setOpen(r.job)} />
                    <button className="quick" onClick={() => quickUnblock(r.job)} aria-label={`שחרור החסימה ב-${hh(r.job.start)}`}>שחרור</button>
                  </div>
                ) : (
                  <div className="slot">
                    <JobCard job={r.job} fav={favs.has(phoneKey(r.job.phone))} onOpen={() => r.job.status === 'pending' ? (location.hash = '#/requests') : setOpen(r.job)} />
                    {canFinish(r.job) ? <button className="quick finish" onClick={() => setFin(r.job)} aria-label={`סיימתי את העבודה ב-${hh(r.job.start)}`}>✓<br />סיימתי</button>
                      : !r.job.finishedAt && <button className="quick" onClick={() => setTransfer(r.job)} aria-label={`העברת העבודה ב-${hh(r.job.start)} לקולגה`}>העברה</button>}
                  </div>
                )}
              </div>
            ) : (
              <div className="hrow" key={r.free}>
                <div className={`t ${isPast(sel, r.free) ? 'past' : ''}`}>{hh(r.free)}</div>
                {isPast(sel, r.free) ? <p className="muted" style={{ margin: '8px 0' }}>עבר</p>
                  : <div className="slot">
                      <button className="free" onClick={() => setAdd(r.free)}>{r.inside ? 'פנוי · הוספה' : 'מחוץ לשעות · הוספה'}</button>
                      {r.inside && <button className="quick" onClick={() => quickBlock(r.free)} aria-label={`חסימת ${hh(r.free)}`}>חסימה</button>}
                    </div>}
              </div>
            ))}
          </section>
          <aside>
            <div className="section-title"><h2>תזכורות למחר</h2></div>
            {remind.length ? remind.map(j => (
              <div className="card" key={j.id}>
                <b>{hh(j.start)} · {j.clientName || j.title}</b>
                <div className="msg">{reminderText(profile, j)}</div>
                <a className="btn pri" href={waLink(j.phone, reminderText(profile, j))} target="_blank" rel="noopener">שליחה בוואטסאפ</a>
              </div>
            )) : <div className="empty">אין מחר עבודות מאושרות עם טלפון.</div>}
            <div className="brand"><Logo /></div>
          </aside>
        </div>
      </main>
      <AddSheet hour={add} day={sel} profile={profile} jobs={jobs} onClose={() => setAdd(null)} reload={reload} />
      <JobSheet job={open} profile={profile} jobs={jobs} onClose={() => setOpen(null)} reload={reload} onMessage={setMsg} onCosts={j => { setOpen(null); setCosts(j); }} onFinish={j => { setOpen(null); setFin(j); }} onBill={j => { setOpen(null); bill(j); }} onTransfer={j => { setOpen(null); setTransfer(j); }}
        onMorning={j => { setOpen(null); setMd({ job: j, who: clients.find(c => c.key === phoneKey(j.phone)) || {}, price: j.price, priceNote: j.priceNote, type: 320 }); }} />
      <CostSheet job={costs} jobs={jobs} onClose={() => setCosts(null)} reload={reload} />
      <FinishSheet job={fin} profile={profile} jobs={jobs} onClose={() => setFin(null)} reload={reload} onBill={bill} />
      <MorningDoc req={md} profile={profile} reload={reload} onClose={() => setMd(null)} onMessage={setMsg} />
      <TransferSheet job={transfer} profile={profile} setProfile={setProfile} onClose={() => setTransfer(null)} reload={reload} />
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      <BlockDaysSheet open={blockDay} from={sel} profile={profile} jobs={jobs} onClose={() => setBlockDay(false)} reload={reload} />
    </>
  );
}

export function JobCard({ job, onOpen, fav }) {
  const cls = job.kind === 'block' ? 'block' : job.status === 'pending' ? 'pending' : job.finishedAt ? `fin-${finishState(job)}` : '';
  const tag = job.kind === 'block' ? 'חסום' : job.status === 'pending' ? 'ממתין לאישור' : job.finishedAt ? FINISH_LABEL[finishState(job)] : 'מאושר';
  return (
    <button className={`job ${cls}`} onClick={onOpen}>
      <h3>{fav && <span aria-label="לקוח מועדף">⭐ </span>}{job.kind !== 'block' && <span aria-hidden="true">{catIcon(categoryOf(job))} </span>}{job.title || job.note || (job.kind === 'block' ? 'זמן חסום' : 'פנייה מלקוח')}<span className="tag">{tag}</span></h3>
      {(job.clientName || job.phone) && <p>{[job.clientName, job.phone].filter(Boolean).join(' · ')}</p>}
      {job.address && <p>{job.address}</p>}
      {job.attachments?.length > 0 && <p>📎 {job.attachments.length === 1 ? (job.attachments[0].type === 'video' ? 'סרטון מצורף' : 'תמונה מצורפת') : `${job.attachments.length} קבצים מצורפים`}</p>}
      {transferState(job) && <p className={`tr-line tr-${transferState(job)}`}>↗ {job.transferTo.name}: {transferLabel(job)}</p>}
      {job.price != null && job.quoteStatus && <p>{money(job.price)} · {job.quoteStatus === 'accepted' ? 'הלקוח אישר' : job.quoteStatus === 'declined' ? 'הלקוח דחה' : 'ממתין ללקוח'}</p>}
    </button>
  );
}

function AddSheet({ hour, day, profile, jobs, onClose, reload }) {
  const toast = useToast();
  const [f, setF] = useState({});
  useEffect(() => { if (hour !== null) setF({ kind: 'job', title: '', clientName: '', phone: '', address: '', duration: 1 }); }, [hour]);
  if (hour === null) return <Sheet open={false} onClose={onClose} />;
  const max = Math.max(1, room({ hours: { [parseDay(day).getDay()]: [hour, 24] } }, jobs, day, hour));
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const save = async e => {
    e.preventDefault();
    const duration = +f.duration;
    if (overlaps(jobs, day, hour, duration)) { toast('השעות האלה כבר תפוסות'); return; }
    try {
      await store.saveJob({ day, start: hour, duration, kind: f.kind, status: 'approved', title: f.title.trim() || (f.kind === 'block' ? 'זמן חסום' : 'עבודה'),
        ...(f.kind === 'job' ? { clientName: f.clientName.trim(), phone: f.phone.trim(), address: f.address.trim() } : {}) });
      reload(); onClose(); toast('נוסף ליומן. השעות האלה כבר לא פנויות ללקוחות.');
    } catch (err) { toast(err.message || 'השמירה נכשלה'); }
  };
  return (
    <Sheet open onClose={onClose} label="הוספה ליומן">
      <form onSubmit={save}>
        <h3>הוספה ליומן</h3>
        <p className="muted" style={{ margin: '4px 0 0' }}>{dayLabel(day)}, משעה {hh(hour)}</p>
        <div className="seg" role="radiogroup">
          <label><input type="radio" name="kind" checked={f.kind === 'job'} onChange={() => setF({ ...f, kind: 'job' })} />עבודה</label>
          <label><input type="radio" name="kind" checked={f.kind === 'block'} onChange={() => setF({ ...f, kind: 'block' })} />חסימת זמן</label>
        </div>
        <label htmlFor="a-title">{f.kind === 'block' ? 'סיבה' : 'מה עושים'}</label>
        <input id="a-title" value={f.title || ''} onChange={set('title')} placeholder={f.kind === 'block' ? 'למשל: זמן אישי' : 'למשל: החלפת שקעים'} />
        {f.kind === 'job' && <>
          <label htmlFor="a-name">שם לקוח</label><input id="a-name" value={f.clientName || ''} onChange={set('clientName')} autoComplete="off" />
          <label htmlFor="a-phone">טלפון</label><input id="a-phone" type="tel" inputMode="tel" value={f.phone || ''} onChange={set('phone')} />
          <label htmlFor="a-addr">כתובת</label><input id="a-addr" value={f.address || ''} onChange={set('address')} />
        </>}
        <label htmlFor="a-dur">משך</label>
        <select id="a-dur" value={f.duration || 1} onChange={set('duration')}>
          {Array.from({ length: Math.min(max, 12) }, (_, i) => i + 1).map(n => <option key={n} value={n}>{durText(n)}, עד {hh(hour + n)}</option>)}
        </select>
        <div className="row-gap"><button className="pri" type="submit">שמירה</button><button type="button" onClick={onClose}>ביטול</button></div>
      </form>
    </Sheet>
  );
}

export function JobSheet({ job, profile, jobs, onClose, reload, onMessage, onTransfer, onMorning, onFinish, onBill, onCosts }) {
  const toast = useToast();
  if (!job) return <Sheet open={false} onClose={onClose} />;
  const remove = async () => {
    try { await store.deleteJob(job.id); reload(); onClose(); toast(job.kind === 'block' ? 'החסימה הוסרה' : 'העבודה בוטלה והשעה התפנתה'); }
    catch (e) { toast(e.message || 'המחיקה נכשלה'); }
  };
  const isBlock = job.kind === 'block';
  return (
    <Sheet open onClose={onClose} label="פרטי עבודה">
      <h3>{job.title || (isBlock ? 'זמן חסום' : 'עבודה')}</h3>
      <p className="muted" style={{ margin: '4px 0 10px' }}>{dayLabel(job.day)}, {hh(job.start)} עד {hh(job.start + job.duration)}</p>
      {job.clientName && <p style={{ margin: '2px 0' }}><b>{job.clientName}</b></p>}
      {job.phone && <p style={{ margin: '2px 0' }} dir="ltr" className="muted">{job.phone}</p>}
      {job.address && <p style={{ margin: '2px 0' }}>{job.address}</p>}
      {job.note && <div className="msg">״{job.note}״</div>}
      <Attachments list={job.attachments} />
      <MorningDocs job={job} />
      <FinishPanel job={job} reload={reload} onClose={onClose} />
      <ProfitPanel job={job} onCosts={onCosts} />
      <TransferPanel job={job} profile={profile} reload={reload} onMessage={m => { onClose(); onMessage(m); }} onTransfer={onTransfer} />
      {!isBlock && job.status === 'approved' && !job.finishedAt && <button className="pri fin-next" onClick={() => onFinish(job)}>✓ סיימתי</button>}
      {finishState(job) === 'open' && <button className="pri fin-next" onClick={() => onBill(job)}>הפקת חשבונית</button>}
      <div className="row-gap">
        {job.phone && <button className={job.finishedAt || isPast(job.day, job.start) ? '' : 'pri'} onClick={() => { onClose(); onMessage({ title: `הודעה ל${job.clientName || 'לקוח'}`, text: job.day === addDays(today(), 1) ? reminderText(profile, job) : confirmText(profile, job), phone: job.phone }); }}>הודעה ללקוח</button>}
        {!isBlock && <button className="morning-btn" onClick={() => onMorning(job)}>🧾 חשבונית / קבלה</button>}
        {!isBlock && !job.finishedAt && !['sent', 'seen'].includes(transferState(job)) && <button onClick={() => onTransfer(job)}>העברה לקולגה</button>}
        {job.address && <a className="btn" href={`https://waze.com/ul?q=${encodeURIComponent(job.address)}`} target="_blank" rel="noopener">ניווט</a>}
        <button className="danger" onClick={remove}>{isBlock ? 'הסרת החסימה' : 'ביטול העבודה'}</button>
        <button className="ghost" onClick={onClose}>סגירה</button>
      </div>
    </Sheet>
  );
}

// Block one day or a run of days (vacation, sick day). Fills the free working hours with blocks;
// jobs already booked stay, and pending requests in the range are listed so they can be handled.
function BlockDaysSheet({ open, from, profile, jobs, onClose, reload }) {
  const toast = useToast();
  const [until, setUntil] = useState(from);
  const [reason, setReason] = useState('יום חופש');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setUntil(from); setReason('יום חופש'); setBusy(false); } }, [open, from]);
  if (!open) return <Sheet open={false} onClose={onClose} />;
  const options = Array.from({ length: 45 }, (_, i) => addDays(from, i)).filter(k => hoursFor(profile, k));
  const range = options.filter(k => k <= until);
  const booked = holding(jobs).filter(j => range.includes(j.day) && j.kind !== 'block');
  const pending = booked.filter(j => j.status === 'pending');
  const save = async e => {
    e.preventDefault(); setBusy(true);
    const blocks = [];
    for (const k of range) {
      const free = freeHours(profile, jobs, k);
      for (let i = 0; i < free.length; i++) {
        let n = 1; while (free[i + n] === free[i] + n) n++;
        blocks.push({ day: k, start: free[i], duration: n, kind: 'block', status: 'approved', allDay: true, title: reason.trim() || 'יום חסום' });
        i += n - 1;
      }
    }
    try { if (blocks.length) await store.blockDays(blocks); reload(); onClose(); toast(range.length > 1 ? `${range.length} ימים נחסמו ללקוחות` : 'היום נחסם ללקוחות'); }
    catch (err) { toast(err.message || 'החסימה נכשלה'); setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} label="חסימת ימים">
      <form onSubmit={save}>
        <h3>חסימת ימים שלמים</h3>
        <p className="muted" style={{ margin: '4px 0 0' }}>לקוחות לא יוכלו לבקש תור בימים האלה.</p>
        <p style={{ margin: '14px 0 0' }}><b>מ{dayLabel(from)}</b></p>
        <label htmlFor="bd-until">עד יום (כולל)</label>
        <select id="bd-until" value={until} onChange={e => setUntil(e.target.value)}>
          {options.map(k => <option key={k} value={k}>{dayLabel(k)}</option>)}
        </select>
        <label htmlFor="bd-reason">סיבה (רק אתה רואה)</label>
        <input id="bd-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="למשל: חופשה, מילואים" />
        {booked.length > 0 && <p className="small" style={{ color: 'var(--copper)', margin: '12px 0 0' }}>
          {booked.length === 1 ? 'עבודה אחת כבר קבועה' : `${booked.length} עבודות כבר קבועות`} בטווח הזה ונשארות ביומן.
          {pending.length > 0 && <> מתוכן {pending.length} ממתינות לאישור: <a href="#/requests">לבקשות</a>.</>}
        </p>}
        <div className="row-gap"><button className="pri" disabled={busy}>חסימת {range.length === 1 ? 'היום' : `${range.length} ימים`}</button><button type="button" onClick={onClose}>ביטול</button></div>
      </form>
    </Sheet>
  );
}

// Hand a booked job to a colleague: pick or add a colleague, confirm, then send two ready messages:
// the job details to the colleague and the colleague's details to the client.
const firstOf = n => String(n || '').trim().split(/\s+/)[0];
const when = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1} ${d.toTimeString().slice(0, 5)}`; };

// The hand-over of one job: where it stands, and what to do next.
function TransferPanel({ job, profile, reload, onMessage, onTransfer }) {
  const toast = useToast();
  const st = transferState(job); if (!st) return null;
  const t = job.transferTo;
  const cancel = async () => {
    try { await store.saveJob({ ...job, transferTo: null, status: job.status === 'transferred' ? 'approved' : job.status }); reload(); toast('ההעברה בוטלה. העבודה נשארת אצלך'); }
    catch (e) { toast(e.message || 'הביטול נכשל'); }
  };
  const resend = colleagueText(profile, job, t, transferUrl(t.token));
  return (
    <div className={`tr-panel tr-${st}`}>
      <b>↗ העברה ל{t.name}: {transferLabel(job)}</b>
      <ol className="tr-steps">
        <li className="on">נשלח{t.auto ? ' אוטומטית' : ''}{t.sentAt ? ` · ${when(t.sentAt)}` : ''}</li>
        {t.auto && <li className={['delivered', 'read'].includes(t.waStatus) || st !== 'sent' ? 'on' : ''}>נמסר{t.deliveredAt ? ` · ${when(t.deliveredAt)}` : ''}</li>}
        {t.auto && <li className={t.waStatus === 'read' || st !== 'sent' ? 'on' : ''}>נקרא{t.readAt ? ` · ${when(t.readAt)}` : ''}</li>}
        <li className={st !== 'sent' ? 'on' : ''}>ההודעה נפתחה{t.seenAt ? ` · ${when(t.seenAt)}` : ''}</li>
        <li className={st === 'accepted' || st === 'declined' ? 'on' : ''}>{st === 'declined' ? 'לא יכול' : 'אישר'}{t.answeredAt ? ` · ${when(t.answeredAt)}` : ''}</li>
      </ol>
      {t.waStatus === 'failed' && <p className="err">וואטסאפ לא הצליח למסור את ההודעה{t.waError ? `: ${t.waError}` : ''}. אפשר לשלוח ידנית.</p>}
      {t.note && <p className="msg">״{t.note}״</p>}
      <div className="row-gap" style={{ marginTop: 6 }}>
        {st === 'accepted' && job.phone && <button className="pri" onClick={() => onMessage({ title: `עדכון ל${job.clientName || 'לקוח'}`, text: transferClientText(profile, job, t), phone: job.phone })}>הודעה ללקוח על {firstOf(t.name)}</button>}
        {(st === 'sent' || st === 'seen') && <a className="btn" href={waLink(t.phone, resend)} target="_blank" rel="noopener">תזכורת ל{firstOf(t.name)}</a>}
        {st === 'declined' && <button onClick={() => onTransfer(job)}>העברה לקולגה אחר</button>}
        {st !== 'accepted' && <button className="ghost" onClick={cancel}>{st === 'declined' ? 'העבודה נשארת אצלי' : 'ביטול ההעברה'}</button>}
      </div>
    </div>
  );
}

// Answers from colleagues that the owner hasn't seen yet, at the top of the calendar.
export function TransferAnswers({ jobs, profile, reload, onMessage, onTransfer }) {
  const toast = useToast();
  const list = jobs.filter(j => ['accepted', 'declined'].includes(transferState(j)) && !j.transferTo.ack);
  if (!list.length) return null;
  const ack = async (j, patch = {}) => {
    try { await store.saveJob({ ...j, ...patch, transferTo: patch.transferTo === null ? null : { ...j.transferTo, ack: true } }); reload(); }
    catch (e) { toast(e.message || 'השמירה נכשלה'); }
  };
  return (
    <section className="tr-answers" aria-label="תשובות על העברות">
      {list.map(j => { const t = j.transferTo, ok = t.state === 'accepted'; return (
        <div key={j.id} className={`tr-panel tr-${t.state}`} role="status">
          <b>{ok ? `✓ ${t.name} אישר את העבודה` : `✗ ${t.name} לא יכול לקחת את העבודה`}</b>
          <p className="small" style={{ margin: '2px 0' }}>{j.title || j.note || 'עבודה'} · {dayLabel(j.day)}, {hh(j.start)}{j.clientName ? ` · ${j.clientName}` : ''}</p>
          {t.note && <p className="msg">״{t.note}״</p>}
          <div className="row-gap" style={{ marginTop: 6 }}>
            {ok && j.phone && <button className="pri" onClick={() => { ack(j); onMessage({ title: `עדכון ל${j.clientName || 'לקוח'}`, text: transferClientText(profile, j, t), phone: j.phone }); }}>הודעה ללקוח על {firstOf(t.name)}</button>}
            {!ok && <button className="pri" onClick={() => { ack(j, { transferTo: null }); onTransfer({ ...j, transferTo: null }); }}>העברה לקולגה אחר</button>}
            {!ok && <button onClick={() => ack(j, { transferTo: null })}>העבודה נשארת אצלי</button>}
            {ok && <button className="ghost" onClick={() => ack(j)}>הבנתי</button>}
          </div>
        </div>); })}
    </section>
  );
}

export function TransferSheet({ job, profile, setProfile, onClose, reload }) {
  const toast = useToast();
  const [pick, setPick] = useState(null);
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState(null); // { job, colleague }
  const [sent, setSent] = useState({});
  const [busy, setBusy] = useState(false);
  const [wa, setWa] = useState(null); // automatic WhatsApp: { connected }
  useEffect(() => { if (job) { setPick(null); setAdding(false); setDone(null); setSent({}); setBusy(false); store.whatsapp('status').then(setWa).catch(() => setWa({ connected: false })); } }, [job]);
  if (!job && !done) return <Sheet open={false} onClose={onClose} />;
  const list = profile.colleagues || [];
  const chosen = list.find(c => c.id === pick);
  const saveList = async colleagues => {
    const p = { ...profile, colleagues };
    try { await store.saveProfile(p); setProfile?.(p); const added = colleagues.find(c => !list.some(x => x.id === c.id)); if (added) { setPick(added.id); setAdding(false); } }
    catch (e) { toast(e.message || 'השמירה נכשלה'); }
  };
  const confirm = async () => {
    if (!chosen) return;
    setBusy(true);
    const c = { name: chosen.name, trade: chosen.trade, phone: chosen.phone };
    const token = globalThis.crypto?.randomUUID?.() || `${uid()}${uid()}`;
    const t = { ...c, token, state: 'sent', sentAt: new Date().toISOString() };
    try {
      const saved = await store.saveJob({ ...job, transferTo: t });
      let auto = null, autoErr = '';
      if (wa?.connected) {
        try { auto = await store.whatsapp('send_transfer', { jobId: saved.id, link: transferUrl(token) }); }
        catch (e) { autoErr = e.message || 'השליחה האוטומטית נכשלה'; }
      }
      reload(); setDone({ job: { ...job, ...saved, transferTo: auto?.transferTo || t }, colleague: auto?.transferTo || t, auto: !!auto, autoErr });
    }
    catch (e) { toast(e.message || 'ההעברה נכשלה'); setBusy(false); }
  };
  const close = () => { setDone(null); onClose(); };

  if (done) {
    const { job: j, colleague: c } = done;
    const text = colleagueText(profile, j, c, transferUrl(c.token));
    if (done.auto) return (
      <Sheet open onClose={close} label="העברה לקולגה">
        <h3>✓ הבקשה נשלחה ל{c.name} בוואטסאפ</h3>
        <p className="muted" style={{ margin: '4px 0 0' }}>{dayLabel(j.day)}, {hh(j.start)}. ההודעה יצאה אוטומטית עם קישור לאישור. ביומן יופיע כשהיא תימסר, כשתיקרא וכשתגיע תשובה. עד האישור השעה נשארת שמורה אצלך.</p>
        <div className="row-gap"><button className="pri" onClick={close}>סיום</button></div>
      </Sheet>
    );
    return (
      <Sheet open onClose={close} label="העברה לקולגה">
        <h3>נשאר לשלוח ל{c.name}</h3>
        {done.autoErr && <p className="err">השליחה האוטומטית לא הצליחה: {done.autoErr}. אפשר לשלוח ידנית:</p>}
        <p className="muted" style={{ margin: '4px 0 0' }}>{dayLabel(j.day)}, {hh(j.start)}. בהודעה יש קישור לאישור. כשהקישור ייפתח וכשתגיע תשובה, זה יופיע ביומן. עד האישור השעה נשארת שמורה אצלך.</p>
        <div className="card" style={{ marginTop: 12 }}>
          <b>{sent.c ? '✓ ' : ''}הודעה ל{c.name}</b>
          <div className="msg">{text}</div>
          <div className="row-gap" style={{ marginTop: 8 }}>
            <a className={`btn ${sent.c ? '' : 'pri'}`} href={waLink(c.phone, text)} target="_blank" rel="noopener" onClick={() => setSent(s => ({ ...s, c: true }))}>{sent.c ? 'נשלח · שוב' : 'שליחה בוואטסאפ'}</a>
            <button type="button" onClick={() => copy(text, toast)}>העתקה</button>
          </div>
        </div>
        <p className="small muted">פרטי הלקוח לא מופיעים בהודעה. הם יופיעו בקישור אחרי האישור, ואז מעדכנים גם את הלקוח.</p>
        <div className="row-gap"><button className="ghost" onClick={close}>סיום</button></div>
      </Sheet>
    );
  }
  return (
    <Sheet open onClose={onClose} label="העברת עבודה לקולגה">
      <h3>העברה לקולגה</h3>
      <p className="muted" style={{ margin: '4px 0 0' }}>{job.title || job.note || 'עבודה'} · {dayLabel(job.day)}, {hh(job.start)}{job.clientName ? ` · ${job.clientName}` : ''}</p>
      {list.length > 0 && <div className="picklist" role="radiogroup" aria-label="קולגות">
        {list.map(c => (
          <label key={c.id} className={pick === c.id ? 'on' : ''}>
            <input type="radio" name="coll" checked={pick === c.id} onChange={() => setPick(c.id)} />
            <span><b>{c.name}</b>{c.trade && <span className="muted"> · {c.trade}</span>}</span>
            <span className="muted small" dir="ltr">{c.phone}</span>
          </label>
        ))}
      </div>}
      {!list.length && <p style={{ margin: '14px 0 4px' }}>עוד אין קולגות. אפשר להוסיף כאן, והם יישמרו להבא.</p>}
      {(adding || !list.length)
        ? <div style={{ marginTop: 10 }}><Colleagues list={list} onChange={saveList} /></div>
        : <button type="button" className="ghost" style={{ marginTop: 8 }} onClick={() => setAdding(true)}>+ קולגה חדש/ה</button>}
      <p className="muted small" style={{ margin: '12px 0 0' }}>{wa?.connected ? 'הודעה עם פרטי העבודה וקישור לאישור תישלח אוטומטית בוואטסאפ.' : 'תוכן הודעה לקולגה עם פרטי העבודה וקישור לאישור.'} השעה תתפנה ביומן שלך רק כשהעבודה תאושר, ואז מעדכנים את הלקוח.</p>
      <div className="row-gap">
        <button className="pri" disabled={!chosen || busy} onClick={confirm}>{chosen ? `שליחת בקשה ל${chosen.name}` : 'בחרו קולגה'}</button>
        <button type="button" onClick={onClose}>ביטול</button>
      </div>
    </Sheet>
  );
}
