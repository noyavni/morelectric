import { useEffect, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast } from '../components.jsx';
import Owed, { debtors } from './Owed.jsx';
import { dayLabel, hh, today, waLink, telLink, buildClients, phoneKey, cityOf } from '../util.js';

// Clients come from the calendar (grouped by phone), with what the owner saved about each one on top:
// edited details, city, a private note, and the returning / favorite marks. Favorites come first.
export default function Clients({ jobs, clients: saved, reload, profile, sub }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);
  const [only, setOnly] = useState('all');
  const all = buildClients(jobs, saved).sort((a, b) => (b.favorite - a.favorite) || (b.jobs[0]?.day || '').localeCompare(a.jobs[0]?.day || ''));
  const s = q.trim();
  const list = all
    .filter(c => only === 'all' || (only === 'fav' ? c.favorite : c.returning))
    .filter(c => !s || c.name.includes(s) || c.city.includes(s) || (c.address || '').includes(s) || phoneKey(c.phone).includes(s.replace(/\D/g, '') || '§'));
  const toggleFav = async c => {
    try { await store.saveClient(record(c, { favorite: !c.favorite })); reload(); toast(c.favorite ? `${c.name} הוסר/ה מהמועדפים` : `${c.name} סומן/ה כלקוח מועדף`); }
    catch (e) { toast(e.message || 'השמירה נכשלה'); }
  };
  const owing = debtors(jobs).length;
  const counts = { fav: all.filter(c => c.favorite).length, ret: all.filter(c => c.returning).length };
  return (
    <>
      <header className="top"><div className="bar"><div><h1>לקוחות</h1><p>{all.length} לקוחות{counts.fav ? ` · ${counts.fav} מועדפים` : ''}</p></div></div></header>
      <main>
        <div className="seg-nav" role="tablist"><a role="tab" aria-selected={sub !== 'owed'} className={sub !== 'owed' ? 'on' : ''} href="#/clients">כל הלקוחות</a><a role="tab" aria-selected={sub === 'owed'} className={sub === 'owed' ? 'on' : ''} href="#/clients/owed">מי חייב לי{owing > 0 && ` (${owing})`}</a></div>
        {sub === 'owed' ? <Owed jobs={jobs} clients={saved} profile={profile} reload={reload} /> : <>
        <label htmlFor="cq" className="muted" style={{ marginTop: 0 }}>חיפוש לפי שם, עיר, טלפון או כתובת</label>
        <input id="cq" type="search" value={q} onChange={e => setQ(e.target.value)} />
        <div className="chips" role="radiogroup" aria-label="סינון">
          {[['all', 'כולם'], ['fav', `⭐ מועדפים (${counts.fav})`], ['ret', `↻ חוזרים (${counts.ret})`]].map(([k, t]) =>
            <button key={k} role="radio" aria-checked={only === k} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>{t}</button>)}
        </div>
        <div className="list">
          {list.map(c => {
            const next = c.jobs.filter(j => j.day >= today() && j.status !== 'transferred').at(-1);
            return (
              <div className={`client ${c.favorite ? 'fav' : ''}`} key={c.key}>
                <button className="ghost who" onClick={() => setOpen(open === c.key ? null : c.key)} aria-expanded={open === c.key}>
                  <h3>{c.name || 'ללא שם'}{c.city && <span className="city"> · {c.city}</span>}</h3>
                  <span className="badges">
                    {c.favorite && <span className="badge-fav">⭐ מועדף</span>}
                    {c.returning && <span className="badge-ret">↻ חוזר</span>}
                    <span className="muted small">{c.jobs.length ? `${c.jobs.length} ${c.jobs.length === 1 ? 'עבודה' : 'עבודות'}${next ? ` · הבאה: ${dayLabel(next.day)}` : ` · אחרונה: ${dayLabel(c.jobs[0].day)}`}` : 'אין עבודות ביומן'}</span>
                  </span>
                </button>
                <div className="acts">
                  <button className={`star ${c.favorite ? 'on' : ''}`} onClick={() => toggleFav(c)} aria-pressed={c.favorite} aria-label={c.favorite ? `הסרת ${c.name} מהמועדפים` : `סימון ${c.name} כמועדף`}>{c.favorite ? '★' : '☆'}</button>
                  {c.phone ? <><a className="btn" href={telLink(c.phone)} aria-label={`חיוג ל${c.name}`}>חיוג</a>
                  <a className="btn" href={waLink(c.phone, `היי ${c.name.split(' ')[0] || ''}, `)} target="_blank" rel="noopener">וואטסאפ</a></> : <button onClick={() => setEdit(c)}>הוספת טלפון</button>}
                </div>
                {open === c.key && (
                  <div className="hist">
                    <div className="det">
                      <p className="small" style={{ margin: 0 }}>{c.phone ? <span dir="ltr">{c.phone}</span> : 'אין טלפון'}{c.address ? ` · ${c.address}` : ''}</p>
                      <button onClick={() => setEdit(c)}>עריכת פרטים</button>
                    </div>
                    {c.note && <p className="note">📝 {c.note}</p>}
                    {c.jobs.map(j => <div key={j.id}><span>{j.title || j.note || 'פנייה'}</span><span className="muted" style={{ whiteSpace: 'nowrap' }}>{dayLabel(j.day)}, {hh(j.start)}{j.status === 'pending' ? ' · ממתין' : ''}{j.status === 'transferred' ? ` · הועבר ל${j.transferTo?.name || 'קולגה'}` : ''}</span></div>)}
                  </div>
                )}
              </div>
            );
          })}
          {!list.length && <div className="empty">{s || only !== 'all' ? 'לא נמצאו לקוחות' : 'כל לקוח ששולח בקשה או נכנס ליומן יישמר כאן לבד'}</div>}
        </div></>}
      </main>
      <EditClient client={edit} onClose={() => setEdit(null)} reload={reload} />
    </>
  );
}

// The fields kept in the client record.
// The city is saved only when it differs from the one in the address, so a new address updates it.
const record = (c, patch = {}) => ({ key: c.key, name: c.name, phone: c.phone, city: c.city && c.city !== cityOf(c.address) ? c.city : '', address: c.address, email: c.email || '', note: c.note, returning: c.returning, favorite: c.favorite, ...patch });

function EditClient({ client, onClose, reload }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (client) { setF(record(client)); setErr(''); setBusy(false); } }, [client]);
  if (!client || !f) return <Sheet open={false} onClose={onClose} />;
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async e => {
    e.preventDefault();
    const key = phoneKey(f.phone);
    if (!f.name.trim()) { setErr('צריך שם'); return; }
    if (key.length < 9) { setErr('צריך טלפון תקין'); return; }
    setBusy(true);
    const c = { ...f, key, name: f.name.trim(), phone: f.phone.trim(), city: f.city.trim(), address: f.address.trim(), note: f.note.trim() };
    try {
      await store.saveClient(c, client.key);
      // Name and phone change on all of the client's jobs; the address only on upcoming ones.
      const ids = client.jobs.map(j => j.id);
      if (c.name !== client.name || c.phone !== client.phone) await store.updateJobs(ids, { clientName: c.name, phone: c.phone });
      if (c.address !== client.address) await store.updateJobs(client.jobs.filter(j => j.day >= today()).map(j => j.id), { address: c.address });
      reload(); onClose(); toast('הפרטים עודכנו');
    } catch (x) { setErr(x.message || 'השמירה נכשלה'); setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} label="עריכת לקוח">
      <form onSubmit={save}>
        <h3>עריכת פרטי לקוח</h3>
        <label htmlFor="e-name">שם</label><input id="e-name" value={f.name} onChange={set('name')} />
        <label htmlFor="e-phone">טלפון</label><input id="e-phone" type="tel" inputMode="tel" dir="ltr" style={{ textAlign: 'right' }} value={f.phone} onChange={set('phone')} />
        <label htmlFor="e-email">אימייל</label><input id="e-email" type="email" dir="ltr" style={{ textAlign: 'right' }} value={f.email || ''} onChange={set('email')} placeholder="לא חובה" />
        <label htmlFor="e-addr">כתובת</label><input id="e-addr" value={f.address} onChange={set('address')} placeholder="רחוב ומספר, עיר" />
        <label htmlFor="e-city">עיר</label><input id="e-city" value={f.city} onChange={set('city')} placeholder={cityOf(f.address) || 'למשל: רחובות'} />
        <label htmlFor="e-note">הערה (רק אתה רואה)</label><textarea id="e-note" rows="2" value={f.note} onChange={set('note')} placeholder="למשל: קוד לשער 1234, יש כלב" />
        <div className="checks">
          <label><input type="checkbox" checked={!!f.favorite} onChange={set('favorite')} />⭐ לקוח מועדף <span className="muted small">(מקבל עדיפות ומופיע ראשון)</span></label>
          <label><input type="checkbox" checked={!!f.returning} onChange={set('returning')} />↻ לקוח חוזר</label>
        </div>
        <p className="err" role="alert">{err}</p>
        <div className="row-gap"><button className="pri" disabled={busy}>שמירה</button><button type="button" onClick={onClose}>ביטול</button></div>
      </form>
    </Sheet>
  );
}
