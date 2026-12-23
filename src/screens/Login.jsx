import { useState } from 'react';
import * as store from '../store.js';
import { Logo } from '../components.jsx';

export default function Login() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [byLink, setByLink] = useState(false);
  const [sent, setSent] = useState(false);
  // A sign-in link that failed (expired, already used) comes back with the reason in the address
  const [err, setErr] = useState(() => {
    const q = new URLSearchParams(location.hash.replace(/^#\/?/, '') + '&' + location.search.slice(1));
    return q.get('error_description') ? 'הקישור לא עבד או שפג תוקפו. שלחו קישור חדש.' : '';
  });
  const [busy, setBusy] = useState(false);
  const run = fn => async e => { e.preventDefault(); setErr(''); setBusy(true); try { await fn(); } catch (x) { setErr(/rate limit/i.test(x.message || '') ? 'נשלחו יותר מדי מיילים בשעה האחרונה. נסו שוב מאוחר יותר, או היכנסו עם סיסמה.' : x.message || 'משהו השתבש, נסו שוב'); } setBusy(false); };
  return (
    <div className="center">
      <Logo className="logo" />
      <h1 style={{ fontSize: 34 }}>היומן שלך</h1>
      <p className="muted">יומן עבודות ותורים לבעלי מקצוע עצמאיים.</p>
      {!byLink ? (
        <form onSubmit={run(() => store.signInPassword(email.trim(), password))}>
          <label htmlFor="p-email">אימייל</label>
          <input id="p-email" type="email" dir="ltr" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
          <label htmlFor="p-pass">סיסמה</label>
          <input id="p-pass" type="password" dir="ltr" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
          <p className="err" role="alert">{err}</p>
          <button className="pri wide" disabled={busy}>כניסה</button>
          <button type="button" className="ghost wide" onClick={() => { setErr(''); setByLink(true); }}>כניסה עם קישור במייל</button>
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
