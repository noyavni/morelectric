import { useCallback, useEffect, useRef, useState } from 'react';
import * as store from '../store.js';
import { LogoMark } from '../components.jsx';
import { DAY_NAMES, addDays, today, parseDay, dayLabel, hh, hoursFor, isPast, overlaps, freeHours, CATEGORIES } from '../util.js';

// The page a client opens from the professional's link. No login, sees only free and taken hours.
export default function Booking({ slug }) {
  const [pro, setPro] = useState(undefined);
  const [busy, setBusy] = useState([]);
  const [day, setDay] = useState(null);
  const [hour, setHour] = useState(null);
  const [f, setF] = useState({ name: '', phone: '', address: '', note: '', category: '' });
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(null);
  const [files, setFiles] = useState([]); // [{file, url}]
  const [stage, setStage] = useState('');
  const filesRef = useRef(files); filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach(x => URL.revokeObjectURL(x.url)), []);

  const loadBusy = useCallback(() => store.publicBusy(slug).then(setBusy).catch(e => console.error('busy', e)), [slug]);
  useEffect(() => { store.publicProfile(slug).then(setPro).catch(() => setPro(null)); loadBusy(); }, [slug, loadBusy]);
  useEffect(() => { const t = setInterval(loadBusy, 30000); const off = store.mode === 'local' ? store.watchJobs(loadBusy) : null; return () => { clearInterval(t); off?.(); }; }, [loadBusy]);

  const days = Array.from({ length: 21 }, (_, i) => addDays(today(), i)).filter(k => hoursFor(pro, k));
  const counts = Object.fromEntries(days.map(k => [k, pro ? freeHours(pro, busy, k).length : 0]));
  useEffect(() => { if (pro && (!day || !counts[day])) setDay(days.find(k => counts[k]) || days[0] || null); }, [pro, busy]); // eslint-disable-line
  useEffect(() => { if (hour !== null && day && overlaps(busy, day, hour, 1)) { setHour(null); setErr('השעה שבחרתם נתפסה הרגע. בחרו שעה אחרת.'); } }, [busy]); // eslint-disable-line

  if (pro === undefined) return <div className="center muted">טוען…</div>;
  if (!pro) return <div className="center"><h1>הקישור לא נמצא</h1><p className="muted">כדאי לבדוק עם בעל המקצוע שהקישור נכון.</p></div>;

  const span = day ? hoursFor(pro, day) : null;
  const slots = span ? Array.from({ length: span[1] - span[0] }, (_, i) => span[0] + i).filter(h => !isPast(day, h)) : [];
  const set = k => e => setF({ ...f, [k]: e.target.value });

  const addFiles = e => {
    const L = store.FILE_LIMITS, picked = [...e.target.files]; e.target.value = '';
    const ok = [], bad = [];
    for (const f of picked) {
      const video = f.type.startsWith('video/'), image = f.type.startsWith('image/');
      if (!video && !image) bad.push(`${f.name}: רק תמונה או סרטון`);
      else if (f.size > (video ? L.videoMB : L.imageMB) * 1048576) bad.push(`${f.name}: גדול מ-${video ? L.videoMB : L.imageMB}MB`);
      else if (files.length + ok.length >= L.count) { bad.push(`אפשר עד ${L.count} קבצים`); break; }
      else ok.push({ file: f, url: URL.createObjectURL(f) });
    }
    setFiles([...files, ...ok]); setErr(bad.join(' · '));
  };
  const removeFile = i => { URL.revokeObjectURL(files[i].url); setFiles(files.filter((_, k) => k !== i)); };
  const submit = async e => {
    e.preventDefault();
    const miss = [hour === null && 'שעה', !f.name.trim() && 'שם', f.phone.replace(/\D/g, '').length < 9 && 'טלפון תקין', !f.address.trim() && 'כתובת'].filter(Boolean);
    if (miss.length) { setErr(`חסר: ${miss.join(', ')}`); return; }
    setErr(''); setSending(true);
    try {
      let uploaded = [];
      if (files.length) { setStage('מעלה קבצים…'); uploaded = await store.uploadFiles(slug, files.map(x => x.file)); }
      setStage('שולח…');
      await store.bookRequest(slug, { day, start: hour, name: f.name.trim(), phone: f.phone.trim(), address: f.address.trim(), note: f.note.trim(), files: uploaded, category: f.category || null });
      files.forEach(x => URL.revokeObjectURL(x.url)); setFiles([]);
      setDone({ day, hour }); setHour(null); setF({ name: '', phone: '', address: '', note: '', category: '' }); loadBusy();
    } catch (x) {
      setErr(x.message === 'taken' ? 'השעה הזו נתפסה הרגע. בחרו שעה אחרת.' : /size|large|exceed/i.test(x.message || '') ? 'אחד הקבצים גדול מדי.' : 'השליחה נכשלה. נסו שוב.'); loadBusy();
    }
    setSending(false); setStage('');
  };

  return (
    <div className="booking">
      <header className="top">
        <div className="bar"><div className="who"><LogoMark size={46} /><div><h1>{pro.name}</h1><p>{pro.trade ? `${pro.trade} · ` : ''}בחרו יום ושעה פנויים</p></div></div></div>
        <div className="strip">
          {days.map(k => { const d = parseDay(k); return (
            <button key={k} className={k === day ? 'on' : ''} aria-pressed={k === day} disabled={!counts[k]} onClick={() => { setDay(k); setHour(null); setErr(''); }}>
              <small>{k === today() ? 'היום' : DAY_NAMES[d.getDay()]}</small><b>{d.getDate()}.{d.getMonth() + 1}</b><small>{counts[k] ? `${counts[k]} פנויות` : 'מלא'}</small>
            </button>); })}
        </div>
      </header>
      <main>
        {done ? (
          <div className="done" role="status">
            <h2>הבקשה נשלחה</h2>
            <p style={{ fontSize: 20, margin: '8px 0' }}><b>{dayLabel(done.day)}, {hh(done.hour)}</b></p>
            <p>השעה שמורה עבורכם עד ש{pro.name} יאשר. אחרי האישור תקבלו הודעה בוואטסאפ.</p>
            <button onClick={() => setDone(null)}>בקשה נוספת</button>
          </div>
        ) : (
          <div className="cols">
            <section>
              <h2>{day ? dayLabel(day) : 'אין ימים פנויים'}</h2>
              <p className="muted" style={{ margin: '4px 0 12px' }}>שעות פנויות במסגרת. שעות תפוסות מחוקות.</p>
              <div className="hours">
                {slots.map(h => overlaps(busy, day, h, 1)
                  ? <button key={h} className="tk" disabled>{hh(h)}<small>תפוס</small></button>
                  : <button key={h} className={h === hour ? 'on' : 'av'} aria-pressed={h === hour} onClick={() => { setHour(h); setErr(''); }}>{hh(h)}<small>{h === hour ? 'נבחר' : 'פנוי'}</small></button>)}
              </div>
              {day && !slots.length && <div className="empty">אין שעות פנויות ביום הזה</div>}
            </section>
            <section>
              <div className="sum" aria-live="polite"><div>המועד שבחרתם</div><div className="big">{hour === null ? 'עוד לא נבחרה שעה' : `${dayLabel(day)}, ${hh(hour)}`}</div><p>התור נקבע סופית רק אחרי אישור של בעל המקצוע.</p></div>
              <form onSubmit={submit} noValidate>
                <label htmlFor="b-name">שם מלא</label><input id="b-name" autoComplete="name" value={f.name} onChange={set('name')} />
                <label htmlFor="b-phone">טלפון</label><input id="b-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="050-0000000" value={f.phone} onChange={set('phone')} />
                <label htmlFor="b-addr">כתובת</label><input id="b-addr" autoComplete="street-address" value={f.address} onChange={set('address')} />
                <fieldset className="plain"><legend>סוג הפנייה</legend>
                  <div className="seg">
                    {CATEGORIES.map(([k, t, ic]) => <label key={k}><input type="radio" name="b-cat" value={k} checked={f.category === k} onChange={() => setF({ ...f, category: k })} />{ic} {t}</label>)}
                  </div>
                </fieldset>
                <label htmlFor="b-note">מה צריך לעשות?</label><textarea id="b-note" rows="3" placeholder="למשל: שקע שלא עובד במטבח" value={f.note} onChange={set('note')} />
                <div className="lbl">תמונה או סרטון (לא חובה)</div>
                <p className="muted small" style={{ margin: '0 0 8px' }}>צילום של הבעיה עוזר להבין מה צריך ולהגיע מוכנים. עד {store.FILE_LIMITS.count} קבצים.</p>
                {files.length > 0 && <div className="thumbs">
                  {files.map((x, i) => (
                    <div className="thumb" key={x.url}>
                      {x.file.type.startsWith('video/') ? <><video src={x.url} muted preload="metadata" /><span className="play" aria-hidden="true">▶</span></> : <img src={x.url} alt="" />}
                      <button type="button" className="x" onClick={() => removeFile(i)} aria-label={`הסרת ${x.file.name}`}>×</button>
                    </div>
                  ))}
                </div>}
                {files.length < store.FILE_LIMITS.count && <>
                  <input id="b-files" className="sr-only" type="file" accept="image/*,video/*" multiple onChange={addFiles} />
                  <label htmlFor="b-files" className="btn file-btn">📷 הוספת תמונה / סרטון</label>
                </>}
                <p className="err" role="alert">{err}</p>
                <button className="pri wide" disabled={sending}>{sending ? (stage || 'שולח…') : 'שליחת בקשה'}</button>
              </form>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
