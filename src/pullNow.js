import * as store from './store.js';

// "Pull invoices now": wakes the owner's own Google script, which is also what runs by itself every day at 20:00.
// The script answers at a private address of its own, and only to the owner's key. The address is kept with the owner's settings.
export const PULL_KEY = 'gmail:run';
export const isPullUrl = u => /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/.test(u);
const wait = ms => new Promise(r => setTimeout(r, ms));

// A plain-text POST: Google's answer can be read from the site without a pre-check request.
async function call(url, key, more = {}) {
  const r = await fetch(url, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key, ...more }) });
  return r.json();
}
export async function checkPull(url, key) {
  let r; try { r = await call(url, key); } catch { throw new Error('הסקריפט לא ענה. בודקים שב-Deploy נבחר Who has access: Anyone, ושהודבקה הכתובת שמסתיימת ב-/exec.'); }
  if (r.error) throw new Error('המפתח בסקריפט לא תואם. מעתיקים שוב את הקוד מכאן, שומרים, ועושים Deploy חדש.');
  return r;
}
// Runs until the script has gone over every email. A long run outlives the request (a phone drops it after a minute), so it is followed by asking how it is going.
export async function pullNow(url, key, onStep, stopped = () => false) {
  await checkPull(url, key);
  let r = await call(url, key, { run: true }).catch(() => ({ busy: true }));
  const until = Date.now() + 25 * 60_000;
  while ((r.busy || r.more) && Date.now() < until && !stopped()) {
    onStep?.(); await wait(store.mode === 'local' ? 300 : 10_000);
    r = await call(url, key).catch(() => ({ busy: true }));
  }
  if (r.stop) throw new Error(r.stop);
  return r;
}
