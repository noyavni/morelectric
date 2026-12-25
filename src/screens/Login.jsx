import { useEffect, useRef, useState } from 'react';
import { lockName, lockSupported } from '../lock.js';
import * as store from '../store.js';
import { Logo } from '../components.jsx';

export default function Login() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [byLink, setByLink] = useState(false);
  const [face, setFace] = useState(() => !!store.passkeyHere());  // Face ID first when this phone has a key; email and password only if it does not work
  const [sent, setSent] = useState(false);
  // A sign-in link that failed (expired, already used) comes back with the reason in the address
  const [err, setErr] = useState(() => {
    const q = new URLSearchParams(location.hash.replace(/^#\/?/, '') + '&' + location.search.slice(1));
    return q.get('error_description') ? 'הקישור לא עבד או שפג תוקפו. שלחו קישור חדש.' : '';
  });
  const [busy, setBusy] = useState(false);
  const emailRef = useRef(null), formRef = useRef(null);
  const toPassword = msg => { setFace(false); setErr(msg || ''); setTimeout(() => emailRef.current?.focus(), 50); };
  const faceLogin = async auto => {
    setErr(''); setBusy(true); const t0 = Date.now();
    try { await store.passkeyLogin(); sessionStorage.removeItem('mor-offer-face'); }
    catch (x) {
      // an automatic try the phone refused at once (no tap yet) is not a failed face: wait for the tap
      if (auto === true && Date.now() - t0 < 1500) { setBusy(false); return; }
      // the phone has no key for this site after all (it offered a QR code or a security key, and was closed):
      // forget it here, so the next visit goes straight to email and password and offers Face ID again
      if (x?.name === 'NotAllowedError') store.passkeyForget();
      const why = x?.name === 'NotAllowedError' ? '' : ` (${x?.name && x.name !== 'Error' ? x.name + ': ' : ''}${x?.message || 'שגיאה'})`;
      toPassword(store.passkeyHere() ? `לא זיהינו אותך. אפשר להיכנס עם מייל וסיסמה.${why}` : `בטלפון הזה עוד אין כניסה עם ${lockName}. נכנסים פעם אחת עם מייל וסיסמה, ומיד אחר כך נציע להפעיל.${why}`);
    }
    setBusy(false);
  };
  // Face ID right after the loading screen; a phone without it goes straight to email and password
  useEffect(() => {
    let t;
    lockSupported().then(async ok => {
      if (!ok) return toPassword();
      // no key on this phone yet: email and password once, then the app offers Face ID
      if (!store.passkeyHere()) return toPassword(`בפעם הראשונה בטלפון הזה נכנסים עם מייל וסיסמה. מיד אחר כך נציע להפעיל כניסה עם ${lockName}.`);
      await store.passkeyPrepare('login');
      t = setInterval(() => { if (!document.getElementById('splash')) { clearInterval(t); faceLogin(true); } }, 150);
    });
    return () => clearInterval(t);
  }, []); // eslint-disable-line
  const run = fn => async e => { e.preventDefault(); setErr(''); setBusy(true); try { await fn(); } catch (x) { setErr(/rate limit/i.test(x.message || '') ? 'נשלחו יותר מדי מיילים בשעה האחרונה. נסו שוב מאוחר יותר, או היכנסו עם סיסמה.' : x.message || 'משהו השתבש, נסו שוב'); } setBusy(false); };
  return (
    <div className="center">
      <Logo className="logo" />
      <h1 style={{ fontSize: 34 }}>היומן שלך</h1>
      <p className="muted">יומן עבודות ותורים לבעלי מקצוע עצמאיים.</p>
      {face ? (
        <div className="face-only">
          <button type="button" className="faceid wide" disabled={busy} onClick={() => faceLogin()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5a3.5 3.5 0 0 0 5 0"/></svg>
            {busy ? 'מזהה…' : `כניסה עם ${lockName}`}
          </button>
          <button type="button" className="ghost wide small" onClick={() => toPassword()}>כניסה עם מייל וסיסמה</button>
        </div>
      ) : !byLink ? (
        <form ref={formRef} method="post" action="#" name="login" onSubmit={run(async () => { await store.signInPassword(email.trim(), password); sessionStorage.setItem('mor-offer-face', '1'); })}>

          <label htmlFor="p-email">אימייל</label>
          <input ref={emailRef} id="p-email" name="username" type="email" dir="ltr" autoComplete="username" autoCapitalize="none" required value={email} onChange={e => setEmail(e.target.value)} />
          <label htmlFor="p-pass">סיסמה</label>
          <input id="p-pass" name="password" type="password" dir="ltr" autoComplete="current-password" required value={password}
            onChange={e => {
              const v = e.target.value; setPassword(v);
              // filled by the phone's saved passwords (Face ID): sign in at once
              if (!password && v.length >= 6 && (email || emailRef.current?.value)) setTimeout(() => formRef.current?.requestSubmit(), 150);
            }} />
          <p className="err" role="alert">{err}</p>
          <button className="pri wide" disabled={busy}>כניסה</button>
          <button type="button" className="ghost wide" onClick={() => { setErr(''); setByLink(true); }}>כניסה עם קישור במייל</button>
          {store.passkeyHere() && <button type="button" className="ghost wide small" onClick={() => { setErr(''); setFace(true); faceLogin(); }}>ניסיון חוזר עם {lockName}</button>}
        </form>
      ) : !sent ? (
        <form onSubmit={run(async () => { await store.sendCode(email.trim()); setSent(true); })}>
          <label htmlFor="l-email">אימייל</label>
          <input id="l-email" type="email" dir="ltr" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
          <p className="err" role="alert">{err}</p>
          <button className="pri wide" disabled={busy}>שליחת קישור כניסה</button>
          <button type="button" className="ghost wide" onClick={() => { setErr(''); setByLink(false); }}>כניסה עם סיסמה</button>
        </form>
      ) : (
        <form onSubmit={run(() => store.verifyCode(email.trim(), code.trim()))}>
          <p>שלחנו מייל ל־<b dir="ltr">{email}</b></p>
          <p className="muted">פתחו אותו ולחצו על הקישור שבו, ותיכנסו ישר ליומן. לא הגיע? כדאי לבדוק גם בספאם.</p>
          <label htmlFor="l-code">או הקלידו את הקוד מהמייל, אם יש בו קוד</label>
          <input id="l-code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required value={code} onChange={e => setCode(e.target.value)} />
          <p className="err" role="alert">{err}</p>
          <button className="pri wide" disabled={busy}>כניסה</button>
          <button type="button" className="ghost wide" onClick={() => setSent(false)}>שינוי אימייל</button>
        </form>
      )}
    </div>
  );
}
