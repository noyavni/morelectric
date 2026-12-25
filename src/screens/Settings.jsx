import { useEffect, useState } from 'react';
import * as store from '../store.js';
import * as lock from '../lock.js';
import { copy, useToast } from '../components.jsx';
import { DAY_NAMES, DEFAULT_HOURS, hh, slugify, waLink, uid } from '../util.js';

const TRADES = ['חשמלאי', 'אינסטלטור', 'טכנאי מזגנים', 'הנדימן', 'צבעי', 'מנעולן', 'טכנאי מכשירי חשמל', 'אחר'];
const H = Array.from({ length: 17 }, (_, i) => i + 6); // 6:00 - 22:00

export const bookingUrl = slug => `${location.origin}${location.pathname}#/book/${encodeURIComponent(slug)}`;

export default function Settings({ profile, setProfile, onSaved, onboarding, reload }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({ name: '', trade: 'חשמלאי', phone: '', slug: '', colleagues: [], ...(profile || {}), hours: { ...DEFAULT_HOURS, ...(profile?.hours || {}) } }));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const setHour = (d, i, v) => { const cur = f.hours[d] || [8, 17]; const n = [...cur]; n[i] = +v; setF({ ...f, hours: { ...f.hours, [d]: n } }); };
  const toggle = d => setF({ ...f, hours: { ...f.hours, [d]: f.hours[d] ? null : [8, 17] } });

  const save = async e => {
    e.preventDefault();
    const slug = slugify(f.slug || f.name);
    if (!f.name.trim()) { setErr('צריך שם עסק'); return; }
    for (const d of Object.keys(f.hours)) { const s = f.hours[d]; if (s && s[0] >= s[1]) { setErr(`ביום ${DAY_NAMES[d]} שעת הסיום לפני ההתחלה`); return; } }
    setErr(''); setSaving(true);
    const p = { name: f.name.trim(), trade: f.trade, phone: f.phone.trim(), slug, hours: f.hours, colleagues: f.colleagues || [] };
    try { await store.saveProfile(p); setF({ ...f, slug }); (setProfile || onSaved)(p); toast('נשמר'); }
    catch (e2) { setErr(e2.message || 'השמירה נכשלה'); }
    setSaving(false);
  };
  const url = profile?.slug ? bookingUrl(profile.slug) : '';
  const share = `היי, כאן ${(profile?.name || '').split(' ')[0]}. אפשר לבחור פה יום ושעה שנוחים לך, ואני מאשר/ת: ${url}`;

  return (
    <>
      <header className="top"><div className="bar"><div><h1>{onboarding ? 'ברוכים הבאים' : 'הגדרות'}</h1>
        <p>{onboarding ? 'עוד רגע מתחילים. כמה פרטים על העסק:' : 'פרטי העסק, שעות עבודה והקישור ללקוחות'}</p></div></div></header>
      <main>
        <div className="cols">
          <form onSubmit={save}>
            <h2>העסק</h2>
            <label htmlFor="s-name">שם העסק, כמו שהלקוחות יראו אותו</label><input id="s-name" value={f.name} onChange={set('name')} placeholder="למשל: אבי חשמל" />
            <label htmlFor="s-trade">מקצוע</label>
            <select id="s-trade" value={f.trade} onChange={set('trade')}>{TRADES.map(t => <option key={t}>{t}</option>)}</select>
            <label htmlFor="s-phone">טלפון</label><input id="s-phone" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} />
            <label htmlFor="s-slug">כתובת הקישור שלך</label>
            <input id="s-slug" dir="ltr" value={f.slug} onChange={set('slug')} placeholder={slugify(f.name) || 'avi-electric'} />
            <h2 style={{ marginTop: 28 }}>שעות עבודה</h2>
            <p className="muted small" style={{ margin: '4px 0 8px' }}>לקוחות יוכלו לבחור רק שעות בטווח הזה.</p>
            {[0, 1, 2, 3, 4, 5, 6].map(d => {
              const s = f.hours[d];
              return (
                <div className="hours-row" key={d}>
                  <label style={{ margin: 0 }} htmlFor={`on-${d}`}>{DAY_NAMES[d]}</label>
                  <input id={`on-${d}`} type="checkbox" checked={!!s} onChange={() => toggle(d)} aria-label={`עובד ביום ${DAY_NAMES[d]}`} />
                  {s ? <>
                    <select aria-label={`התחלה ביום ${DAY_NAMES[d]}`} value={s[0]} onChange={e => setHour(d, 0, e.target.value)}>{H.map(h => <option key={h} value={h}>{hh(h)}</option>)}</select>
                    <span className="muted">עד</span>
                    <select aria-label={`סיום ביום ${DAY_NAMES[d]}`} value={s[1]} onChange={e => setHour(d, 1, e.target.value)}>{H.map(h => <option key={h} value={h}>{hh(h)}</option>)}</select>
                  </> : <span className="muted" style={{ gridColumn: '3 / -1' }}>יום חופש</span>}
                </div>
              );
            })}
            {!onboarding && <>
              <h2 style={{ marginTop: 28 }}>קולגות</h2>
              <p className="muted small" style={{ margin: '4px 0 8px' }}>בעלי מקצוע שאפשר להעביר אליהם עבודה מהיומן.</p>
              <Colleagues list={f.colleagues || []} onChange={colleagues => setF({ ...f, colleagues })} />
            </>}
            <p className="err" role="alert">{err}</p>
            <button className="pri wide" type="submit" disabled={saving}>{onboarding ? 'שמירה והתחלה' : 'שמירה'}</button>
          </form>
          {!onboarding && <aside>
            <h2>הקישור ללקוחות</h2>
            <p className="muted">שלחו את הקישור ללקוחות. הם יראו רק שעות פנויות ותפוסות, ויוכלו לבקש תור.</p>
            <div className="linkbox"><code>{url}</code></div>
            <div className="row-gap">
              <button className="pri" onClick={() => copy(url, toast)}>העתקת הקישור</button>
              <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener">שיתוף בוואטסאפ</a>
              <a className="btn" href={url} target="_blank" rel="noopener">תצוגה מקדימה</a>
            </div>
            <PushSetup />
            <PasskeySetup />
            <LockSetup />
            <MorningConnect />
            <WhatsAppConnect />
            <h2 style={{ marginTop: 28 }}>חשבון</h2>
            {store.mode === 'local'
              ? <><p className="muted">מצב הדגמה. כדי שלקוחות מבחוץ יוכלו לקבוע תור, צריך לחבר שרת (Supabase).</p>
                <div className="row-gap"><button onClick={() => store.addDemoRequests(10).then(() => { reload?.(); toast('נוספו 10 בקשות לדוגמה'); })}>הוספת 10 בקשות לדוגמה</button>
                <button onClick={() => { store.resetDemo(); location.reload(); }}>איפוס נתוני הדגמה</button></div></>
              : <><DemoRequests reload={reload} /><PasswordChange /><button style={{ marginTop: 12 }} onClick={() => store.signOut()}>התנתקות</button></>}
            <p className="small muted" style={{ marginTop: 16 }}>גרסה {__BUILD__}</p>
            {profile?.phone && <p className="small muted" style={{ marginTop: 16 }}>בדיקה: <a href={waLink(profile.phone, 'בדיקה')} target="_blank" rel="noopener">שליחת הודעת וואטסאפ לעצמי</a></p>}
          </aside>}
        </div>
      </main>
    </>
  );
}

// List of colleagues with add and remove. Shared by Settings and the transfer sheet.
export function Colleagues({ list, onChange }) {
  const [n, setN] = useState({ name: '', trade: '', phone: '' });
  const [e, setE] = useState('');
  const add = () => {
    if (!n.name.trim() || n.phone.replace(/\D/g, '').length < 9) { setE('צריך שם וטלפון תקין'); return; }
    onChange([...list, { id: uid(), name: n.name.trim(), trade: n.trade.trim(), phone: n.phone.trim() }]);
    setN({ name: '', trade: '', phone: '' }); setE('');
  };
  // Pick from the phone's contacts (Chrome on Android; other browsers type it in)
  const canPick = typeof navigator !== 'undefined' && 'contacts' in navigator && typeof window !== 'undefined' && 'ContactsManager' in window;
  const pick = async () => {
    try {
      const [c] = await navigator.contacts.select(['name', 'tel'], { multiple: false });
      if (!c) return;
      const tel = String(c.tel?.[0] || '').replace(/[^\d+]/g, '').replace(/^\+972/, '0');
      setN({ ...n, name: c.name?.[0] || n.name, phone: tel || n.phone }); setE('');
    } catch { setE('לא הצלחנו לפתוח את אנשי הקשר. אפשר להקליד ידנית.'); }
  };
  return (
    <div className="colls">
      {list.map(c => (
        <div className="coll" key={c.id}>
          <div><b>{c.name}</b>{c.trade && <span className="muted"> · {c.trade}</span>}<div className="muted small" dir="ltr" style={{ textAlign: 'right' }}>{c.phone}</div></div>
          <button type="button" className="ghost" onClick={() => onChange(list.filter(x => x.id !== c.id))} aria-label={`הסרת ${c.name}`}>הסרה</button>
        </div>
      ))}
      <div className="coll-add">
        <input aria-label="שם הקולגה" placeholder="שם" value={n.name} onChange={x => setN({ ...n, name: x.target.value })} />
        <input aria-label="מקצוע" placeholder="מקצוע" value={n.trade} onChange={x => setN({ ...n, trade: x.target.value })} />
        <input aria-label="טלפון הקולגה" type="tel" inputMode="tel" placeholder="טלפון" value={n.phone} onChange={x => setN({ ...n, phone: x.target.value })} />
        <button type="button" onClick={add}>הוספה</button>
      </div>
      {canPick && <button type="button" className="ghost" onClick={pick}>📇 בחירה מאנשי הקשר בטלפון</button>}
      {e && <p className="err" role="alert">{e}</p>}
    </div>
  );
}

// Connecting Morning (Green Invoice): the API key is sent once to the server and never shown again.
// Sample requests in the real system, to try approvals and Morning documents. Marked in the note; decline them when done.
function DemoRequests({ reload }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try { const n = await store.addDemoRequests(5); reload?.(); toast(n ? `נוספו ${n} בקשות לדוגמה. הן מחכות בלשונית בקשות` : 'אין שעות פנויות בשבועיים הקרובים'); }
    catch (e) { toast(e.message || 'ההוספה נכשלה'); }
    setBusy(false);
  };
  return (
    <div style={{ marginBottom: 18 }}>
      <p className="muted small" style={{ margin: '0 0 6px' }}>לבדיקה: בקשות של לקוחות לא אמיתיים, בלי אימייל, עם הסימון "בקשה לדוגמה". בסיום דוחים אותן.</p>
      <button disabled={busy} onClick={add}>{busy ? 'מוסיף…' : 'הוספת 5 בקשות לדוגמה'}</button>
    </div>
  );
}

function PasswordChange() {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async e => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await store.changePassword(pw); setPw(''); toast('הסיסמה עודכנה'); } catch (x) { setErr(x.message || 'העדכון נכשל'); }
    setBusy(false);
  };
  return (
    <form onSubmit={save}>
      <label htmlFor="new-pw">סיסמה חדשה לכניסה</label>
      <input id="new-pw" type={show ? 'text' : 'password'} dir="ltr" autoComplete="new-password" minLength={6} required value={pw} onChange={e => setPw(e.target.value)} />
      <label className="inline" style={{ marginTop: 6 }}><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />הצגת הסיסמה</label>
      <p className="err" role="alert">{err}</p>
      <button className="pri" disabled={busy}>שמירת סיסמה</button>
    </form>
  );
}

// The approved template the automatic transfer message uses (WhatsApp Manager → Message templates, Utility, Hebrew).
export const WA_TEMPLATE = `היי {{1}}, יש לי עבודה בשבילך מ{{2}}:
מתי: {{3}}
מה צריך: {{4}}
כתובת: {{5}}
לאישור שהעבודה אצלך, או שלא מתאים: {{6}}
תודה רבה!`;

// Automatic WhatsApp through Meta's WhatsApp Business Platform. The token goes once to the server and is never shown again.
function WhatsAppConnect() {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [k, setK] = useState({ phoneId: '', token: '', template: 'job_transfer' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { store.whatsapp('status').then(setSt).catch(e => setSt({ connected: false, error: e.message })); }, []);
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await store.whatsapp('save_keys', { ...k, lang: 'he' }); setSt({ ...st, ...r, connected: true }); setK({ phoneId: '', token: '', template: 'job_transfer' }); toast('וואטסאפ אוטומטי מחובר'); }
    catch (e) { setErr(e.message || 'החיבור נכשל'); }
    setBusy(false);
  };
  const off = async () => { try { await store.whatsapp('disconnect'); setSt({ ...st, connected: false }); toast('וואטסאפ אוטומטי נותק'); } catch (e) { toast(e.message); } };
  return (
    <>
      <h2 style={{ marginTop: 28 }}>💬 וואטסאפ אוטומטי</h2>
      {st === null ? <p className="muted">בודק…</p> : st.connected ? <>
        <p><span className="qs ok">✓ מחובר</span> {st.name}{st.phone ? <> · <span dir="ltr">{st.phone}</span></> : ''}{st.demo ? ' · הדגמה' : ''}</p>
        <p className="muted small">העברות לקולגות נשלחות אוטומטית מהמספר הזה, ורואים ביומן כשההודעה נמסרה ונקראה. תבנית: <span dir="ltr">{st.template}</span></p>
        <button onClick={off}>ניתוק</button>
      </> : <>
        <p className="muted small" style={{ margin: '4px 0 8px' }}>שליחת הודעות לקולגות בלי לפתוח וואטסאפ, דרך WhatsApp Business Platform של Meta. מדביקים כאן את הפרטים מ-Meta (ההסבר המלא בקובץ ההוראות). הטוקן נשמר בשרת בלבד ולא יוצג שוב.{st.demo && ' במצב הדגמה החיבור מדומה ושום דבר לא נשלח.'}</p>
        <label htmlFor="wa-id">מזהה מספר הטלפון (Phone number ID)</label><input id="wa-id" dir="ltr" inputMode="numeric" autoComplete="off" value={k.phoneId} onChange={e => setK({ ...k, phoneId: e.target.value })} />
        <label htmlFor="wa-token">טוקן גישה קבוע (Access token)</label><input id="wa-token" type="password" dir="ltr" autoComplete="off" value={k.token} onChange={e => setK({ ...k, token: e.target.value })} />
        <label htmlFor="wa-tpl">שם התבנית המאושרת</label><input id="wa-tpl" dir="ltr" autoComplete="off" value={k.template} onChange={e => setK({ ...k, template: e.target.value })} />
        <details className="small" style={{ marginTop: 8 }}><summary>נוסח התבנית ליצירה ב-Meta</summary>
          <div className="msg">{WA_TEMPLATE}</div>
          <button type="button" className="ghost" onClick={() => copy(WA_TEMPLATE, toast)}>העתקת הנוסח</button>
        </details>
        <p className="err" role="alert">{err || st.error || ''}</p>
        <button className="pri" disabled={busy || !k.phoneId || !k.token} onClick={save}>{busy ? 'בודק…' : 'חיבור ובדיקה'}</button>
      </>}
    </>
  );
}

function MorningConnect() {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [k, setK] = useState({ id: '', secret: '', sandbox: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { store.morning('status').then(setSt).catch(e => setSt({ connected: false, error: e.message })); }, []);
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await store.morning('save_keys', k); setSt({ ...st, ...r, connected: true, sandbox: k.sandbox }); setK({ id: '', secret: '', sandbox: false }); toast('מורנינג מחובר'); }
    catch (e) { setErr(e.message || 'החיבור נכשל'); }
    setBusy(false);
  };
  const off = async () => { try { await store.morning('disconnect'); setSt({ ...st, connected: false }); toast('מורנינג נותק'); } catch (e) { toast(e.message); } };
  return (
    <>
      <h2 style={{ marginTop: 28 }}>🧾 מורנינג (חשבונית ירוקה)</h2>
      {st === null ? <p className="muted">בודק…</p> : st.connected ? <>
        <p><span className="qs ok">✓ מחובר</span>{st.sandbox ? ' · סביבת בדיקות' : ''}{st.demo ? ' · הדגמה' : ''}</p>
        <p className="muted small">הצעות מחיר מהבקשות ייווצרו ישירות במורנינג, אחרי תצוגה מקדימה ואישור שלך.</p>
        <button onClick={off}>ניתוק</button>
      </> : <>
        <p className="muted small" style={{ margin: '4px 0 8px' }}>במורנינג: הגדרות ← כלים למפתחים ← מפתחות API. יוצרים מפתח ומדביקים כאן. הסוד נשמר בשרת בלבד ולא יוצג שוב.{st.demo && ' במצב הדגמה החיבור מדומה ושום דבר לא נשלח.'}</p>
        <label htmlFor="mk-id">מזהה מפתח (ID)</label><input id="mk-id" dir="ltr" autoComplete="off" value={k.id} onChange={e => setK({ ...k, id: e.target.value })} />
        <label htmlFor="mk-secret">סוד (Secret)</label><input id="mk-secret" type="password" dir="ltr" autoComplete="off" value={k.secret} onChange={e => setK({ ...k, secret: e.target.value })} />
        <label className="inline" style={{ marginTop: 10 }}><input type="checkbox" checked={k.sandbox} onChange={e => setK({ ...k, sandbox: e.target.checked })} />מפתח של סביבת הבדיקות (sandbox)</label>
        <p className="err" role="alert">{err || st.error}</p>
        <button className="pri" disabled={busy || !k.id || !k.secret} onClick={save}>{busy ? 'בודק…' : 'חיבור ובדיקה'}</button>
      </>}
    </>
  );
}

// Push notifications to this phone or computer: new requests (again every 10 minutes until the app is opened), accepted quotes.
function PushSetup() {
  const toast = useToast();
  const [st, setSt] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { store.pushState().then(setSt).catch(() => setSt('unsupported')); }, []);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent), installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const run = async f => { setBusy(true); setErr(''); try { await f(); setSt(await store.pushState()); } catch (e) { setErr(e.message || 'משהו נכשל'); } setBusy(false); };
  return <>
    <h2 style={{ marginTop: 28 }}>התראות לטלפון</h2>
    <p className="muted">הודעה קופצת כשמגיעה בקשה חדשה, ושוב כל 10 דקות עד שנכנסים למערכת. וגם כשלקוח מאשר הצעת מחיר.</p>
    {st === null ? <p className="muted">בודק…</p>
      : st === 'unsupported' ? <p className="muted small">{ios && !installed ? 'באייפון: קודם מוסיפים את האתר למסך הבית (כפתור השיתוף ← "הוספה למסך הבית"), פותחים אותו משם, ואז מפעילים כאן.' : 'הדפדפן הזה לא תומך בהתראות. נסה ב-Chrome.'}</p>
      : st === 'denied' ? <p className="err">ההתראות חסומות בדפדפן. פותחים את הגדרות האתר (🔒 ליד הכתובת) ← התראות ← אישור, ומרעננים.</p>
      : st === 'on' ? <>
        <p><span className="qs ok">✓ פעיל במכשיר הזה</span></p>
        <div className="row-gap">
          <button disabled={busy} onClick={() => run(async () => { const r = await store.pushTest(); toast(r.sent ? 'נשלחה התראת בדיקה' : 'לא נמצא מכשיר רשום'); })}>שליחת התראת בדיקה</button>
          <button className="ghost" disabled={busy} onClick={() => run(store.pushOff)}>כיבוי במכשיר הזה</button>
        </div>
      </> : <button className="pri" disabled={busy} onClick={() => run(async () => { await store.pushOn(); toast('ההתראות הופעלו'); })}>{busy ? 'מפעיל…' : 'הפעלת התראות במכשיר הזה'}</button>}
    {err && <p className="err">{err}</p>}
  </>;
}

// Face ID / fingerprint lock for this phone
function LockSetup() {
  const toast = useToast();
  const [ok, setOk] = useState(null), [on, setOn] = useState(lock.lockOn()), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { lock.lockSupported().then(setOk); }, []);
  const enable = async () => {
    setBusy(true); setErr('');
    try { await lock.enableLock(); setOn(true); toast(`הנעילה ב-${lock.lockName} הופעלה`); }
    catch (e) { setErr(e?.name === 'NotAllowedError' ? 'הזיהוי בוטל. נסה שוב.' : e?.message || 'ההפעלה נכשלה'); }
    setBusy(false);
  };
  return <>
    <h2 style={{ marginTop: 28 }}>נעילה ב-{lock.lockName}</h2>
    <p className="muted">בכל פתיחה של המערכת, ואחרי דקה ברקע, הטלפון מזהה אותך לפני שהיומן נפתח. הזיהוי נעשה בטלפון עצמו, ושום דבר ממנו לא נשלח.</p>
    {ok === null ? <p className="muted">בודק…</p>
      : !ok ? <p className="muted small">{lock.isIOS && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone) ? 'פותחים את המערכת מהאייקון במסך הבית ומפעילים כאן.' : 'במכשיר או בדפדפן הזה אין זיהוי פנים או טביעת אצבע.'}</p>
      : on ? <>
        <p><span className="qs ok">✓ פעיל בטלפון הזה</span></p>
        <button className="ghost" onClick={() => { lock.disableLock(); setOn(false); toast('הנעילה כובתה'); }}>כיבוי הנעילה</button>
      </> : <button className="pri" disabled={busy} onClick={enable}>{busy ? 'מזהה…' : `הפעלת נעילה ב-${lock.lockName}`}</button>}
    {err && <p className="err">{err}</p>}
  </>;
}

// Sign in with Face ID / fingerprint on this phone, instead of email and password
function PasskeySetup() {
  const toast = useToast();
  const [ok, setOk] = useState(null), [on, setOn] = useState(!!store.passkeyHere()), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { lock.lockSupported().then(v => { setOk(v); if (v && !store.passkeyHere()) store.passkeyPrepare('register'); }); }, []);
  const add = async () => {
    setBusy(true); setErr('');
    try { await store.passkeyRegister(); setOn(true); toast(`הכניסה עם ${lock.lockName} הופעלה`); }
    catch (e) { store.passkeyPrepare('register'); setErr(e?.name === 'NotAllowedError' ? 'הזיהוי בוטל. נסה שוב.' : e?.name === 'InvalidStateError' ? 'בטלפון הזה כבר יש כניסה עם זיהוי.' : `ההפעלה נכשלה (${e?.name && e.name !== 'Error' ? e.name + ': ' : ''}${e?.message || 'שגיאה'})`); }
    setBusy(false);
  };
  return <>
    <h2 style={{ marginTop: 28 }}>כניסה עם {lock.lockName}</h2>
    <p className="muted">במסך הכניסה הטלפון מזהה אותך ומכניס אותך, בלי מייל וסיסמה. הזיהוי נעשה בטלפון, והשרת שומר רק מפתח ציבורי.</p>
    {ok === null ? <p className="muted">בודק…</p>
      : !ok ? <p className="muted small">{lock.isIOS && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone) ? 'פותחים את המערכת מהאייקון במסך הבית ומפעילים כאן.' : 'במכשיר או בדפדפן הזה אין זיהוי פנים או טביעת אצבע.'}</p>
      : on ? <>
        <p><span className="qs ok">✓ פעיל בטלפון הזה</span></p>
        <button className="ghost" disabled={busy} onClick={async () => { await store.passkeyRemove(); setOn(false); toast('הכניסה עם זיהוי כובתה בטלפון הזה'); }}>כיבוי בטלפון הזה</button>
      </> : <button className="pri" disabled={busy} onClick={add}>{busy ? 'מזהה…' : `הפעלת כניסה עם ${lock.lockName}`}</button>}
    {err && <p className="err">{err}</p>}
  </>;
}
