// Data layer. Two backends with one API:
//  - Supabase, when VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set (real accounts, shared data)
//  - local demo, otherwise (everything in this browser's localStorage)
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_HOURS, addDays, today, overlaps, uid, freeHours, guessCategory } from './util.js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const sb = URL && KEY ? createClient(URL, KEY) : null;
export const mode = sb ? 'supabase' : 'local';

// ---------- mapping between app objects and database rows ----------
// The database keeps a day plus start and end times within it ('08:00:00'); the app works in hours (8, 9.5).
const toTime = h => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round(h % 1 * 60)).padStart(2, '0')}:00`;
const fromTime = t => { const [a, b] = String(t).split(':').map(Number); return a + (b || 0) / 60; };
const fromTimes = (day, s, e) => ({ day, start: fromTime(s), duration: fromTime(e) - fromTime(s) });
const fromRow = r => ({
  id: r.id, ...fromTimes(r.day, r.start_time, r.end_time), kind: r.kind, status: r.status, allDay: !!r.all_day,
  title: r.title || '', clientName: r.client_name || '', phone: r.phone || '', address: r.address || '', note: r.note || '',
  transferTo: r.transferred_to || null,
  price: r.price != null ? +r.price : null, priceNote: r.price_note || '', quoteStatus: r.quote_status || null, quoteToken: r.quote_token || null,
  attachments: r.attachments || [], category: r.category || null, morning: r.morning || null,
  finishedAt: r.finished_at || null, finalPrice: r.final_price != null ? +r.final_price : null, extras: r.extras || [], billedAt: r.billed_at || null, paidAt: r.paid_at || null, costs: r.costs || [],
});
const toRow = j => ({
  id: j.id, day: j.day, start_time: toTime(j.start), end_time: toTime(j.start + j.duration), kind: j.kind, status: j.status, all_day: !!j.allDay,
  title: j.title || null, client_name: j.clientName || null, phone: j.phone || null, address: j.address || null, note: j.note || null,
  transferred_to: j.transferTo || null,
  price: j.price ?? null, price_note: j.priceNote || null, quote_status: j.quoteStatus || null,
  attachments: j.attachments || [], category: j.category || null, morning: j.morning || null,
  finished_at: j.finishedAt || null, final_price: j.finalPrice ?? null, extras: j.extras || [], billed_at: j.billedAt || null, paid_at: j.paidAt || null, costs: j.costs || [],
});

// ---------- local demo backend ----------
const LS = 'yoman.app.v1';
const listeners = new Set();
// Random client requests for the demo, each in a free working hour within the next two weeks.
const FIRST = ['נועה', 'איתי', 'מיכל', 'עומר', 'שרה', 'דוד', 'ליאת', 'אורי', 'תמר', 'רועי', 'הילה', 'משה', 'ענבל', 'גיא', 'רחל', 'אבי', 'שני', 'יעל', 'עידו', 'מאיה'];
const LAST = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אזולאי', 'פרידמן', 'שפירא', 'גולן', 'בן דוד', 'אוחיון', 'קפלן', 'רוזן', 'חדד'];
const STREETS = ['הרצל', 'ויצמן', 'בן גוריון', 'רוטשילד', 'הנשיא', 'ז׳בוטינסקי', 'הדקל', 'האלה', 'הגפן', 'יעקב', 'סירקין', 'מוסקוביץ'];
const CITIES = ['רחובות', 'נס ציונה', 'יבנה', 'ראשון לציון', 'גדרה', 'מזכרת בתיה'];
// Each sample note comes with the kind of photo a client would send with it.
const NOTES = [['המפסק בלוח קופץ כל כמה ימים', 'panel'], ['שקע במטבח לא עובד', 'socket'], ['התקנת גוף תאורה בסלון', 'light'], ['הוספת שקע במרפסת', 'socket'],
  ['החלפת לוח חשמל ישן', 'panel'], ['נקודה למזגן בחדר שינה', 'socket'], ['תאורה בחצר שלא נדלקת', 'garden'], ['בדיקת חשמל לפני כניסה לדירה', 'panel'],
  ['התקנת מאוורר תקרה', 'light'], ['ריח שרוף מאחד השקעים', 'burnt'], ['הארקה לדוד שמש', 'panel'], ['החלפת מפסק פחת', 'panel'],
  ['עמדת טעינה לרכב חשמלי', 'garden'], ['נורות שמהבהבות בכל הבית', 'light'],
  ['פגישת ייעוץ לתכנון חשמל בשיפוץ מטבח', 'panel'], ['הצעת מחיר לחשמל בדירה חדשה', 'panel'], ['להתייעץ לגבי מערכת סולארית', 'garden']];
const picFor = text => (NOTES.find(n => n[0] === text) || [0,
  /שרוף/.test(text) ? 'burnt' : /חצר|טעינה/.test(text) ? 'garden' : /תאורה|גוף|מאוורר|נור/.test(text) ? 'light' : /לוח|מפסק|פחת|הארקה|בדיקת/.test(text) ? 'panel' : 'socket'])[1];
const demoAttach = note => [{ path: `demo/${picFor(note)}`, type: 'image', name: 'תמונה מהלקוח.jpg' }];
const pickOne = a => a[Math.floor(Math.random() * a.length)];
function addSamples(data, n) {
  for (let i = 0, tries = 0; i < n && tries < 200; tries++) {
    const day = addDays(today(), 1 + Math.floor(Math.random() * 14));
    const free = freeHours(data.profile, data.jobs, day); if (!free.length) continue;
    const name = `${pickOne(FIRST)} ${pickOne(LAST)}`, [note] = pickOne(NOTES);
    data.jobs.push({ id: uid(), day, start: pickOne(free), duration: 1, kind: 'request', status: 'pending', title: '', clientName: name,
      phone: `05${pickOne([0, 2, 3, 4, 8])}-555${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`,
      address: `${pickOne(STREETS)} ${1 + Math.floor(Math.random() * 60)}, ${pickOne(CITIES)}`, note, attachments: demoAttach(note), category: guessCategory(note) });
    i++;
  }
  return data;
}
function finishSamples(data) {
  const t = today(), base = { kind: 'job', status: 'approved', note: '', attachments: [], duration: 1 };
  data.jobs.push(
    { ...base, id: 'fin1', day: addDays(t, -1), start: 9, title: 'החלפת שקעים בסלון', clientName: 'מיכל גולן', phone: '052-5550163', address: 'הגפן 4, רחובות', category: 'install', price: 450, quoteStatus: 'accepted' },
    { ...base, id: 'fin2', day: addDays(t, -3), start: 11, title: 'תיקון קצר בלוח', clientName: 'אבי שפירא', phone: '054-5550119', address: 'סירקין 21, נס ציונה', category: 'fault', price: 600, quoteStatus: 'accepted',
      finishedAt: `${addDays(t, -3)}T12:10:00.000Z`, finalPrice: 680, extras: [{ name: 'ממסר פחת', qty: 1, price: 80 }] });
  data.morning = data.morning?.connected ? data.morning : { connected: true, sandbox: false }; data.finish1 = true;
}
// Billed and not paid yet, to try "מי חייב לי" with
function owedSamples(data) {
  const t = today(), add = (id, ago, title, clientName, phone, address, total, number) => data.jobs.push({ id, day: addDays(t, -ago), start: 10, duration: 2, kind: 'job', status: 'approved', note: '', attachments: [], category: 'install', title, clientName, phone, address,
    finishedAt: `${addDays(t, -ago)}T12:00:00.000Z`, billedAt: `${addDays(t, -ago)}T12:05:00.000Z`, finalPrice: total, extras: [], morning: { docs: [{ type: 305, id: `demo-${id}`, number, url: '', total, date: addDays(t, -ago) }] } });
  add('owe1', 41, 'החלפת לוח חשמל', 'גיא רוזן', '050-5550177', 'הנשיא 8, גדרה', 2400, '0981'); add('owe2', 18, 'תאורת גינה', 'הילה קפלן', '053-5550129', 'האלה 15, יבנה', 890, '0993');
  add('owe3', 5, 'נקודה למזגן', 'הילה קפלן', '053-5550129', 'האלה 15, יבנה', 350, '0998'); data.owed1 = true;
}
function loadLocal() {
  try {
    const v = JSON.parse(localStorage.getItem(LS));
    if (v && v.profile && Array.isArray(v.jobs)) {
      // One-time: send every upcoming approved client job back to the requests screen for approval again.
      if (!v.reapprove1) { const t = today(); v.jobs = v.jobs.map(j => j.kind !== 'block' && j.status === 'approved' && j.day >= t ? { ...j, status: 'pending' } : j); v.reapprove1 = true; localStorage.setItem(LS, JSON.stringify(v)); }
      // One-time: ten random client requests to try the requests screen with.
      if (!v.sample10) { addSamples(v, 10); v.sample10 = true; localStorage.setItem(LS, JSON.stringify(v)); }
      // One-time: give sample requests (and the seed ones) a photo, like a real client would send.
      if (!v.samplePics) {
        v.jobs = v.jobs.map(j => j.status === 'pending' && j.kind !== 'block' && !j.attachments?.length ? { ...j, attachments: demoAttach(j.note || j.title || '') } : j);
        v.samplePics = true; localStorage.setItem(LS, JSON.stringify(v));
      }
      // One-time: sort the existing requests into fault / installation / meeting.
      if (!v.cats) {
        v.jobs = v.jobs.map(j => j.kind !== 'block' && !j.category ? { ...j, category: guessCategory(`${j.title || ''} ${j.note || ''}`) } : j);
        v.cats = true; localStorage.setItem(LS, JSON.stringify(v));
      }
      // One-time: jobs to try "סיימתי" with, and Morning's demo connection
      if (!v.finish1) { finishSamples(v); localStorage.setItem(LS, JSON.stringify(v)); }
      if (!v.owed1) { owedSamples(v); localStorage.setItem(LS, JSON.stringify(v)); }
      return v;
    }
  } catch { /* fall through */ }
  const t = today(), work = n => { let k = t; while (n > 0) { k = addDays(k, 1); if (new Date(k + 'T12:00').getDay() !== 6) n--; } return k; }, d1 = work(1), d2 = work(2);
  const seed = addSamples({
    profile: { name: 'מור חשמל', trade: 'חשמלאי', phone: '050-5550100', slug: 'mor', hours: DEFAULT_HOURS, colleagues: [
      { id: 'c1', name: 'אלון לוי', trade: 'חשמלאי', phone: '054-5550188' },
      { id: 'c2', name: 'שירן דהן', trade: 'חשמלאית', phone: '052-5550145' },
    ] },
    jobs: [
      { id: 'ex1', day: d1, start: 8, duration: 2, kind: 'job', status: 'pending', title: 'בדיקת מערכת חשמל', clientName: 'רונית כהן', phone: '052-5550134', address: 'הרצל 12, רחובות', note: '', attachments: demoAttach('בדיקת מערכת חשמל') },
      { id: 'ex2', day: d1, start: 12, duration: 1, kind: 'block', status: 'approved', title: 'איסוף ציוד מהספק' },
      { id: 'ex3', day: d1, start: 14, duration: 1, kind: 'request', status: 'pending', clientName: 'דנה אברהם', phone: '050-5550172', address: 'ויצמן 30, רחובות', note: 'המפסק בלוח קופץ כל ערב', attachments: demoAttach('המפסק בלוח קופץ כל ערב') },
      { id: 'ex4', day: d2, start: 9, duration: 3, kind: 'job', status: 'pending', title: 'החלפת לוח חשמל', clientName: 'יוסי מזרחי', phone: '053-5550121', address: 'הדקל 7, יבנה', note: '', attachments: demoAttach('החלפת לוח חשמל') },
      { id: 'ex5', day: addDays(t, -6), start: 10, duration: 1, kind: 'job', status: 'approved', title: 'התקנת שקע במטבח', clientName: 'רונית כהן', phone: '052-5550134', address: 'הרצל 12, רחובות', note: '' },
    ],
    reapprove1: true, sample10: true, samplePics: true, cats: true,
  }, 10);
  seed.jobs = seed.jobs.map(j => j.kind !== 'block' && !j.category ? { ...j, category: guessCategory(`${j.title || ''} ${j.note || ''}`) } : j);
  finishSamples(seed); owedSamples(seed);
  return seed;
}
let local = mode === 'local' ? loadLocal() : null;
const saveLocal = () => { try { localStorage.setItem(LS, JSON.stringify(local)); } catch { /* storage full or blocked */ } listeners.forEach(f => f()); };
// Keep the first seed, so random sample requests don't change on every reload.
if (local) { try { if (!localStorage.getItem(LS)) localStorage.setItem(LS, JSON.stringify(local)); } catch { /* blocked */ } }
window.addEventListener?.('storage', e => { if (e.key === LS && mode === 'local') { local = loadLocal(); listeners.forEach(f => f()); } });

// ---------- auth ----------
export async function getUser() {
  if (!sb) return { id: 'local', email: 'demo' };
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}
export function onAuth(cb) {
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s?.user || null));
  return () => data.subscription.unsubscribe();
}
export async function sendCode(email) {
  // The email carries a sign-in link back to this page (and a code, where the email template includes {{ .Token }}).
  const back = location.origin + location.pathname;
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: back } });
  if (error) throw error;
}
export async function verifyCode(email, token) {
  const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
}
export async function signInPassword(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(/invalid/i.test(error.message) ? 'האימייל או הסיסמה לא נכונים' : error.message);
}
export async function changePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw new Error(/at least|short|weak/i.test(error.message) ? 'הסיסמה קצרה מדי: לפחות 6 תווים' : /different/i.test(error.message) ? 'זו כבר הסיסמה הנוכחית' : error.message);
}
export async function signOut() { if (sb) await sb.auth.signOut(); }

// ---------- owner: profile ----------
export async function getProfile() {
  if (!sb) return { colleagues: [], ...local.profile };
  const user = await getUser();
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  return data ? { name: data.name, trade: data.trade, phone: data.phone, slug: data.slug, hours: data.hours || DEFAULT_HOURS, colleagues: data.colleagues || [], inboxToken: data.inbox_token || '' } : null;
}
export async function saveProfile(p) {
  if (!sb) { local.profile = { ...local.profile, ...p }; saveLocal(); return; }
  const user = await getUser();
  const { error } = await sb.from('profiles').upsert({ id: user.id, name: p.name, trade: p.trade, phone: p.phone, slug: p.slug, hours: p.hours, colleagues: p.colleagues || [] });
  if (error) throw error.code === '23505' ? new Error('הכתובת הזו כבר תפוסה. נסו כתובת אחרת.') : error;
}

// ---------- owner: jobs ----------
export async function listJobs() {
  if (!sb) return local.jobs.slice();
  const { data, error } = await sb.from('jobs').select('*').or(`day.gte.${addDays(today(), -90)},finished_at.not.is.null`).order('day').order('start_time');
  if (error) throw error;
  return data.map(fromRow);
}
export async function saveJob(j) {
  const job = { id: j.id || uid(), ...j };
  if (!sb) { const i = local.jobs.findIndex(x => x.id === job.id); if (i < 0) local.jobs.push(job); else local.jobs[i] = job; saveLocal(); return job; }
  const user = await getUser();
  const row = toRow(job); if (!j.id) delete row.id;
  const { data, error } = await sb.from('jobs').upsert({ ...row, owner: user.id }).select().single();
  if (error) throw error;
  return fromRow(data);
}
export async function deleteJob(id) {
  if (!sb) { local.jobs = local.jobs.filter(j => j.id !== id); saveLocal(); return; }
  const { error } = await sb.from('jobs').delete().eq('id', id);
  if (error) throw error;
}
// Calls cb whenever the owner's jobs change (another device, or a client's request). Returns unsubscribe.
export function watchJobs(cb) {
  if (!sb) { listeners.add(cb); return () => listeners.delete(cb); }
  const ch = sb.channel('jobs').on('postgres_changes', { event: '*', schema: 'public', table: 'jobs' }, () => cb()).subscribe();
  return () => sb.removeChannel(ch);
}

// ---------- automatic WhatsApp (Meta Cloud API, through the 'whatsapp' Edge Function) ----------
// In the demo nothing is sent: the connection and the receipts are simulated.
export async function whatsapp(action, payload = {}) {
  if (!sb) {
    const w = local.whatsapp || {};
    if (action === 'status') return { connected: !!w.connected, phone: w.phone || '', name: w.name || '', template: w.template || '', demo: true };
    if (action === 'save_keys') {
      if (!/^\d{6,30}$/.test(String(payload.phoneId || '').trim()) || String(payload.token || '').trim().length < 20) throw new Error('צריך מזהה מספר טלפון (ספרות בלבד) וטוקן גישה');
      local.whatsapp = { connected: true, phone: '+972 3-555-0100', name: local.profile.name, template: payload.template || 'job_transfer' }; saveLocal();
      return { ...local.whatsapp, demo: true };
    }
    if (action === 'disconnect') { local.whatsapp = {}; saveLocal(); return { connected: false }; }
    if (!w.connected) throw new Error('וואטסאפ אוטומטי לא מחובר. מחברים בהגדרות.');
    if (action === 'send_transfer') {
      const j = local.jobs.find(x => x.id === payload.jobId); if (!j?.transferTo) throw new Error('ההעברה לא נמצאה');
      j.transferTo = { ...j.transferTo, wamid: `demo.${uid()}`, waStatus: 'sent', auto: true, sentAt: new Date().toISOString() }; saveLocal();
      // Simulated receipts, like Meta's webhook would report them
      const bump = (st, ms) => setTimeout(() => { const x = local.jobs.find(y => y.id === j.id); if (!x?.transferTo) return;
        x.transferTo = { ...x.transferTo, waStatus: st, [`${st}At`]: new Date().toISOString() }; saveLocal(); listeners.forEach(f => f()); }, ms);
      bump('delivered', 1500); bump('read', 4000);
      return { sent: true, transferTo: j.transferTo, demo: true };
    }
    throw new Error('unknown action');
  }
  const { data, error } = await sb.functions.invoke('whatsapp', { body: { action, ...payload } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ } throw new Error(msg); }
  if (data?.error) throw new Error(data.error);
  return data;
}

// ---------- colleague's link for a handed-over job (no login) ----------
const asTransfer = (j, p) => {
  const t = j.transferTo || {}, ok = t.state === 'accepted';
  return { business: p.name, ownerPhone: p.phone, colleague: t.name, day: j.day, start: j.start, duration: j.duration,
    what: j.title || j.note || '', note: j.title ? j.note || '' : '', address: j.address || '',
    clientName: ok ? j.clientName : '', clientPhone: ok ? j.phone : '', state: t.state || 'sent', status: j.status };
};
export async function publicTransfer(token) {
  if (!sb) {
    const j = local.jobs.find(x => x.transferTo?.token === token); if (!j) return null;
    if ((j.transferTo.state || 'sent') === 'sent') { j.transferTo = { ...j.transferTo, state: 'seen', seenAt: new Date().toISOString() }; saveLocal(); }
    return asTransfer(j, local.profile);
  }
  const { data, error } = await sb.rpc('public_transfer', { p_token: token });
  if (error) throw error;
  const r = data?.[0]; if (!r) return null;
  return { business: r.business, ownerPhone: r.owner_phone, colleague: r.colleague, ...fromTimes(r.day, r.start_time, r.end_time),
    what: r.what || '', note: r.note || '', address: r.address || '', clientName: r.client_name || '', clientPhone: r.client_phone || '', state: r.state || 'sent', status: r.status };
}
export async function transferRespond(token, accept, note = '') {
  if (!sb) {
    const j = local.jobs.find(x => x.transferTo?.token === token);
    if (!j || !['sent', 'seen'].includes(j.transferTo.state || 'sent') || !['pending', 'approved'].includes(j.status)) throw new Error('not open');
    j.transferTo = { ...j.transferTo, state: accept ? 'accepted' : 'declined', answeredAt: new Date().toISOString(), note: String(note).slice(0, 300), ack: false };
    if (accept) j.status = 'transferred';
    saveLocal(); listeners.forEach(f => f()); return j.transferTo.state;
  }
  const { data, error } = await sb.rpc('transfer_respond', { p_token: token, p_accept: accept, p_note: note });
  if (error) throw error;
  return data;
}

// ---------- public booking page (no login) ----------
export async function publicProfile(slug) {
  if (!sb) return local.profile.slug === slug ? { name: local.profile.name, trade: local.profile.trade, hours: local.profile.hours } : null;
  const { data, error } = await sb.rpc('public_profile', { p_slug: slug });
  if (error) throw error;
  return data?.[0] || null;
}
// Only times, never who: [{day,start,duration}]
export async function publicBusy(slug) {
  if (!sb) return local.jobs.filter(j => j.status !== 'declined' && j.status !== 'transferred').map(({ day, start, duration }) => ({ day, start, duration, status: 'approved' }));
  const { data, error } = await sb.rpc('public_busy', { p_slug: slug, p_from: today(), p_to: addDays(today(), 31) });
  if (error) throw error;
  return data.map(r => ({ ...fromTimes(r.day, r.start_time, r.end_time), status: 'approved' }));
}
export async function bookRequest(slug, r) {
  if (!sb) {
    if (overlaps(local.jobs, r.day, r.start, 1)) throw new Error('taken');
    local.jobs.push({ id: uid(), day: r.day, start: r.start, duration: 1, kind: 'request', status: 'pending', clientName: r.name, phone: r.phone, address: r.address, note: r.note, title: '', attachments: r.files || [], category: r.category || guessCategory(r.note) });
    saveLocal(); return;
  }
  const { error } = await sb.rpc('book_request', { p_slug: slug, p_day: r.day, p_start: toTime(r.start), p_end: toTime(r.start + 1), p_name: r.name, p_phone: r.phone, p_address: r.address, p_note: r.note || '', p_files: r.files || [], p_category: r.category || guessCategory(r.note) });
  if (error) throw new Error(/taken|closed/.test(error.message) ? 'taken' : error.message);
}
// ---------- public quote page (no login): the client approves or declines a price ----------
export async function publicQuote(token) {
  if (!sb) {
    const j = local.jobs.find(x => x.quoteToken === token && x.quoteStatus); if (!j) return null;
    const p = local.profile;
    return { business: p.name, trade: p.trade, phone: p.phone, day: j.day, start: j.start, duration: j.duration, clientName: (j.clientName || '').split(' ')[0],
      address: j.address, price: j.price, priceNote: j.priceNote, quoteStatus: j.quoteStatus, status: j.status };
  }
  const { data, error } = await sb.rpc('public_quote', { p_token: token });
  if (error) throw error;
  const r = data?.[0]; if (!r) return null;
  return { business: r.business, trade: r.trade, phone: r.phone, ...fromTimes(r.day, r.start_time, r.end_time), clientName: r.client_name, address: r.address,
    price: r.price != null ? +r.price : null, priceNote: r.price_note || '', quoteStatus: r.quote_status, status: r.status };
}
export async function quoteRespond(token, accept) {
  if (!sb) {
    const j = local.jobs.find(x => x.quoteToken === token);
    if (!j || j.quoteStatus !== 'sent' || !['pending', 'approved'].includes(j.status)) throw new Error('not open');
    j.quoteStatus = accept ? 'accepted' : 'declined'; saveLocal(); return j.quoteStatus;
  }
  const { data, error } = await sb.rpc('quote_respond', { p_token: token, p_accept: accept });
  if (error) throw new Error(/not open/.test(error.message) ? 'not open' : error.message);
  return data;
}
// ---------- photos and videos from clients ----------
// Supabase: a private storage bucket, viewed through short-lived links. Demo: the browser's IndexedDB.
export const FILE_LIMITS = { count: 5, imageMB: 10, videoMB: 50 };
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('yoman.files', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const idbDo = (mode, fn) => idb().then(db => new Promise((res, rej) => {
  const tx = db.transaction('files', mode); const q = fn(tx.objectStore('files'));
  tx.oncomplete = () => res(q.result); tx.onerror = () => rej(tx.error);
}));
export async function uploadFiles(slug, files) {
  const out = [];
  for (const f of files) {
    const ext = (f.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || (f.type.startsWith('video/') ? 'mp4' : 'jpg');
    const path = `${slug}/${uid()}${uid()}.${ext}`;
    if (!sb) await idbDo('readwrite', s => s.put(f, path));
    else { const { error } = await sb.storage.from('attachments').upload(path, f, { contentType: f.type }); if (error) throw error; }
    out.push({ path, type: f.type.startsWith('video/') ? 'video' : 'image', name: f.name.slice(0, 80) });
  }
  return out;
}
const urlCache = new Map();
export async function attachmentUrl(a) {
  if (urlCache.has(a.path)) return urlCache.get(a.path);
  if (a.path.startsWith('demo/')) return demoPicture(a.path.slice(5));
  let url;
  if (!sb) { const blob = await idbDo('readonly', s => s.get(a.path)); if (!blob) throw new Error('missing'); url = globalThis.URL.createObjectURL(blob); }
  else { const { data, error } = await sb.storage.from('attachments').createSignedUrl(a.path, 3600); if (error) throw error; url = data.signedUrl; setTimeout(() => urlCache.delete(a.path), 50 * 60 * 1000); }
  urlCache.set(a.path, url); return url;
}
// Random sample requests (no emails, so Morning never mails a stranger). In the real system they are saved
// like client requests, at free hours in the next two weeks; decline them when done.
export async function addDemoRequests(n = 10) {
  if (!sb) { const before = local.jobs.length; addSamples(local, n); saveLocal(); return local.jobs.length - before; }
  const [profile, jobs] = await Promise.all([getProfile(), listJobs()]);
  const data = { profile, jobs: jobs.slice() }, before = data.jobs.length;
  addSamples(data, n);
  const fresh = data.jobs.slice(before);
  for (const { id, ...j } of fresh) await saveJob({ ...j, note: `${j.note} (בקשה לדוגמה)` });
  return fresh.length;
}
export function resetDemo() { if (!sb) { localStorage.removeItem(LS); local = loadLocal(); saveLocal(); } }

// Block whole days: fills every free working hour of each day with a block. Booked jobs stay as they are.
export async function blockDays(blocks) {
  if (!sb) { local.jobs.push(...blocks.map(b => ({ id: uid(), ...b }))); saveLocal(); return; }
  const user = await getUser();
  const { error } = await sb.from('jobs').insert(blocks.map(b => { const r = toRow(b); delete r.id; return { ...r, owner: user.id }; }));
  if (error) throw error;
}
// ---------- owner: client records ----------
export async function listClients() {
  if (!sb) return Object.values(local.clients || {});
  const { data, error } = await sb.from('clients').select('*');
  if (error) throw error;
  return data.map(r => ({ key: r.phone_key, name: r.name || '', phone: r.phone || '', email: r.email || '', city: r.city || '', address: r.address || '', note: r.note || '', returning: r.is_returning, favorite: r.favorite }));
}
// Saves a client; when the phone changed, the record moves to the new number.
export async function saveClient(c, oldKey) {
  if (!sb) { local.clients = { ...(local.clients || {}) }; if (oldKey && oldKey !== c.key) delete local.clients[oldKey]; local.clients[c.key] = c; saveLocal(); return; }
  const user = await getUser();
  const { error } = await sb.from('clients').upsert({ owner: user.id, phone_key: c.key, name: c.name, phone: c.phone, email: c.email || null, city: c.city, address: c.address, note: c.note,
    is_returning: !!c.returning, favorite: !!c.favorite, updated_at: new Date().toISOString() });
  if (error) throw error;
  if (oldKey && oldKey !== c.key) await sb.from('clients').delete().eq('phone_key', oldKey);
}
// Clients from the calendar and from requests are kept by themselves. An existing record is never replaced: only empty details are filled.
export async function keepClients({ add, fill }) {
  if (!sb) {
    const all = { ...(local.clients || {}) };
    add.forEach(c => { all[c.key] ||= { city: '', email: '', note: '', returning: false, favorite: false, ...c }; });
    fill.forEach(({ key, patch }) => { all[key] = { ...all[key], ...patch }; });
    local.clients = all; saveLocal(); return;
  }
  if (add.length) {
    const user = await getUser();
    const { error } = await sb.from('clients').upsert(add.map(c => ({ owner: user.id, phone_key: c.key, name: c.name, phone: c.phone, address: c.address })), { onConflict: 'owner,phone_key', ignoreDuplicates: true });
    if (error) throw error;
  }
  for (const { key, patch } of fill) { const { error } = await sb.from('clients').update(patch).eq('phone_key', key); if (error) throw error; }
}
// Same change on many jobs at once, e.g. a client's new name or phone.
export async function updateJobs(ids, patch) {
  if (!ids.length) return;
  if (!sb) { local.jobs = local.jobs.map(j => ids.includes(j.id) ? { ...j, ...patch } : j); saveLocal(); return; }
  const row = {}; if ('clientName' in patch) row.client_name = patch.clientName; if ('phone' in patch) row.phone = patch.phone; if ('address' in patch) row.address = patch.address;
  const { error } = await sb.from('jobs').update(row).in('id', ids);
  if (error) throw error;
}
// ---------- Morning (Green Invoice) ----------
// Real calls go through the 'morning' Edge Function, which holds the API keys. In the demo nothing is sent
// anywhere: the connection is pretend and the preview is drawn by the app.
export async function morning(action, payload = {}) {
  if (!sb) {
    const m = local.morning || {};
    if (action === 'status') return { connected: !!m.connected, sandbox: !!m.sandbox, demo: true };
    if (action === 'save_keys') { if (!payload.id || !payload.secret) throw new Error('צריך מזהה מפתח וסוד'); local.morning = { connected: true, sandbox: !!payload.sandbox }; saveLocal(); return { connected: true, demo: true }; }
    if (action === 'disconnect') { local.morning = {}; saveLocal(); return { connected: false }; }
    if (!m.connected) throw new Error('מורנינג לא מחובר. מחברים בהגדרות.');
    if (action === 'preview') return { demo: true };
    if (action === 'create') { local.morningSeq = (local.morningSeq || 1000) + 1; saveLocal(); return { id: uid(), number: String(local.morningSeq), url: '', demo: true }; }
  }
  const { data, error } = await sb.functions.invoke('morning', { body: { action, ...payload } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ } throw new Error(msg); }
  if (data?.error) throw new Error(data.error);
  return data;
}
// ---------- invoices (forwarded by email or uploaded), sent to the accountant month by month ----------
// The private forwarding address: the inbound address with the owner's token after a '+'.
export function inboxAddress(profile) {
  const base = import.meta.env.VITE_INBOUND_EMAIL; // e.g. abc123@inbound.postmarkapp.com
  if (!sb || !base || !profile?.inboxToken) return '';
  const [user, domain] = base.split('@'); return `${user}+${profile.inboxToken}@${domain}`;
}
const invFromRow = r => ({ id: r.id, date: r.invoice_date, dateChecked: r.date_checked, supplier: (r.supplier || '').replace(/\\+"?/g, '"'), subject: r.subject || '', amount: r.amount != null ? +r.amount : null,
  path: r.file_path, fileName: r.file_name || '', source: r.source, receivedAt: r.received_at, topic: r.topic || '', sender: r.sender || '', kind: r.kind || '', manual: !!r.manual, emailDate: r.email_date || '', taxId: r.tax_id || '', logos: (r.logo_hash || '').split(',').filter(Boolean), usage: r.usage || null, paidAt: r.paid_at || '' });
const DEMO_INV = [['חשמל ישיר בע״מ', 'Hashmal Yashir Ltd', 1250, -38], ['פז דלק', 'Paz Fuel', 420, -33], ['סלקום', 'Cellcom', 89.9, -29], ['אוניברסל כלים', 'Universal Tools', 760, -24],
  ['ביטוח ישיר', 'Direct Insurance', 310, -20], ['חשמל ישיר בע״מ', 'Hashmal Yashir Ltd', 2180, -12], ['פז דלק', 'Paz Fuel', 455, -6], ['סלקום', 'Cellcom', 89.9, -2]];
async function seedDemoInvoices() {
  const { demoPdf } = await import('./pdf.js');
  const list = [];
  for (const [he, en, amount, ago] of DEMO_INV) {
    const day = addDays(today(), ago), [y, m, d] = day.split('-'), id = uid(), path = `inv/${id}.pdf`;
    const no = String(10000 + Math.floor(Math.random() * 89999));
    const cn = String(510000000 + [...en].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 9999999);
    await idbDo('readwrite', s => s.put(demoPdf([`${en}`, `Company No. ${cn}`, `Tax invoice no. ${no}`, `Date: ${d}/${m}/${y}`, `To: Mor Electric`, `Total: ${amount.toFixed(2)} ILS`], en), path));
    // As if it just came from the email: the date is the email's (a day later) until the PDF is read.
    list.push({ id, date: addDays(day, 1), dateChecked: false, supplier: he, subject: `חשבונית מס ${no}`, amount: null, path, fileName: `invoice-${no}.pdf`, source: 'email', receivedAt: new Date().toISOString() });
  }
  { // a scanned-looking invoice with no name and no company number in its text: known only by Paz's logo
    const day = addDays(today(), -1), [y, m, d] = day.split('-'), id = uid(), path = `inv/${id}.pdf`;
    await idbDo('readwrite', s => s.put(demoPdf(['Station 4471', `Receipt / tax invoice`, `Date: ${d}/${m}/${y}`, `Pump 3`, `Total: 382.40 ILS`], 'Paz Fuel'), path));
    list.push({ id, date: addDays(day, 1), dateChecked: false, supplier: '', subject: 'מסמך מצורף', amount: null, path, fileName: 'scan_0042.pdf', source: 'email', receivedAt: new Date().toISOString() });
  }
  // Bills: a Cellcom bill that was filed under Partner by mistake, an electricity bill and a water bill forwarded from the owner's own address
  for (const [lines, seed, supplier, extra] of [
    [['Cellcom Israel Ltd', 'Monthly invoice', 'Customer No. 1234567', 'Billing period 11/10 - 10/11', 'Package 4 lines + 500GB', 'Total: 189.90 ILS', 'www.cellcom.co.il'], 'Cellcom', 'Partner', { manual: true, topic: 'phone', kind: 'expense' }],
    [['Israel Electric Corporation', 'Electricity bill', 'Contract No. 346123987', 'Billing period 01/09 - 31/10', 'Meter reading 45,812 kWh', 'Consumption 622 kWh', 'Total: 402.31 ILS', 'www.iec.co.il'], 'IEC', 'owner@example.com', {}],
    [['Mei Sharon water corporation', 'Water bill', 'Billing period 09-10', 'Meter 1,288', 'Consumption 18 m3', 'Total: 245.10 ILS', 'www.mei-sharon.co.il'], 'MeiSharon', 'owner@example.com', {}],
  ]) {
    const day = addDays(today(), -6), [y, m, d] = day.split('-'), id = uid(), path = `inv/${id}.pdf`;
    await idbDo('readwrite', s => s.put(demoPdf([...lines.slice(0, 2), `Date: ${d}/${m}/${y}`, ...lines.slice(2)], seed), path));
    list.push({ id, date: day, dateChecked: false, supplier, sender: supplier.includes('@') ? supplier : '', subject: 'Fwd: חשבון', amount: null, path, fileName: `${seed.toLowerCase()}_bill.pdf`, source: 'email', receivedAt: new Date().toISOString(), ...extra });
  }
  // materials invoices of one supplier with item lines, for comparing invoices (sample items and prices)
  for (const [no, ago, items] of [
    ['88231', -9, [['62101141016', 'ABB SN201M C16+N 10kA', 4, 62], ['2CSR255080R1165', 'ABB RCBO 16A 30mA', 2, 189, 0], ['NYY325', 'Cable NYY 3x2.5', 100, 5.1, 15], ['LG8015', 'Socket double', 12, 14.9]]],
    ['87410', -48, [['62101141016', 'ABB SN201M C16+N 10kA', 6, 57.5], ['NYY325', 'Cable NYY 3x2.5', 50, 5.4], ['LG8015', 'Socket double', 10, 16.5], ['2CSR255080R1165', 'ABB RCBO 16A 30mA', 3, 151.2]]],
    ['86002', -95, [['62101141016', 'ABB SN201M C16+N 10kA', 3, 55], ['NYY325', 'Cable NYY 3x2.5', 100, 4.8], ['TP1920', 'Insulation tape 19mm', 20, 3.2]]],
  ]) {
    const day = addDays(today(), ago), [y, m, d] = day.split('-'), id = uid(), path = `inv/${id}.pdf`;
    const net = items.reduce((s, [, , q, u]) => s + q * u, 0), vat = Math.round(net * 18) / 100, total = +(net + vat).toFixed(2);
    await idbDo('readwrite', s => s.put(demoPdf(['Hashmal Yashir Ltd', `Tax invoice no. ${no}`, `Date: ${d}/${m}/${y}`, 'SKU  Item  Qty  Price  Disc %  Total',
      ...items.map(([k, n, q, u, off]) => `${k}  ${n}  ${q}  ${(u / (1 - (off ?? 20) / 100)).toFixed(2)}  ${off ?? 20}  ${(q * u).toFixed(2)}`), `Before VAT: ${net.toFixed(2)}`, `VAT 18%: ${vat.toFixed(2)}`, `Total: ${total.toFixed(2)} ILS`], 'Hashmal Yashir Ltd'), path));
    list.push({ id, date: day, dateChecked: true, supplier: 'חשמל ישיר בע״מ', subject: `חשבונית מס ${no}`, amount: total, path, fileName: `invoice-${no}.pdf`, source: 'email', receivedAt: new Date().toISOString(), kind: 'expense', manual: true, topic: 'materials' });
  }
  // Documents the owner issued in חשבונית ירוקה (a copy reaches their email): income
  for (const [no, amount, ago, client, quote] of [[20014, 1800, -15, 'דנה לוי'], [20015, 650, -4, 'משה כהן'], [1007, 2400, -3, 'יוסי אברהם', true]]) {
    const day = addDays(today(), ago), [y, m, d] = day.split('-'), id = uid(), path = `inv/${id}.pdf`;
    await idbDo('readwrite', s => s.put(demoPdf(['MOR ELECTRIC', quote ? `Quotation no. ${no}` : `Tax invoice / receipt no. ${no}`, `Date: ${d}/${m}/${y}`, `To: ${client}`, `Total: ${amount.toFixed(2)} ILS`], 'MOR ELECTRIC'), path));
    list.push({ id, date: day, dateChecked: false, supplier: 'MOR ELECTRIC', subject: quote ? `הצעת מחיר ${no} מאת MOR ELECTRIC` : `חשבונית מס / קבלה ${no} מאת MOR ELECTRIC`, sender: 'no-reply@greeninvoice.co.il', amount: null, path, fileName: `${no}.pdf`, source: 'email', receivedAt: new Date().toISOString() });
  }
  return list;
}
let seeding = null;
// Delivery notes are kept with the invoices' files but are not invoices: only their own screen gets them.
export const listInvoices = async () => (await listFiles()).filter(x => x.kind !== 'delivery');
export const listNotes = async () => (await listFiles()).filter(x => x.kind === 'delivery');
async function listFiles() {
  if (!sb) {
    // newer sample invoices replace the older samples; files uploaded in the demo stay
    if (local.invoicesSeeded !== 3) await (seeding ||= (async () => {  // two screens can ask at once: seeded only once
      const fresh = await seedDemoInvoices(), now = Date.now();
      fresh.slice(0, 2).forEach(x => { x.receivedAt = new Date(now + 1000).toISOString(); });  // two of them show as new
      local.supplierRules = { ...(local.supplierRules || {}), 'invoices:seen': { name: new Date(now).toISOString() },
        ...Object.fromEntries([['מעיינות השרון', 8, 'חשבון המים שלך ממתין'], ['ארנונה', 20, 'החשבון שלך מהמועצה ממתין'], ["סלקום אנרג'י", 12, 'פירוט חשבון חשמל'], ["סלקום אנרג'י", 43, 'פירוט חשבון חשמל'], ['סלקום', 16, 'חשבונית לתקופה', 'bill-demo.pdf']]
          .map(([name, ago, subject, file], i) => [`bill:demo${i}`, { name, kind: 'open', topic: JSON.stringify({ date: addDays(today(), -ago), subject, lost: !!file, file: file || '', link: 'https://mail.google.com/mail/', ...(file ? {} : { url: `https://example.com/bill/${i}` }) }) }])) };
      local.invoices = [...(local.invoices || []).filter(x => x.source === 'upload'), ...fresh]; local.invoicesSeeded = 3; delete local.prices; saveLocal();
    })());
    return (local.invoices || []).slice();
  }
  const { data, error } = await sb.from('invoices').select('*').order('invoice_date');
  if (error) throw error;
  return data.map(invFromRow);
}
export async function sentMonths() {
  if (!sb) return local.sentMonths || [];
  const { data, error } = await sb.from('invoice_months').select('month');
  if (error) throw error;
  return data.map(r => r.month);
}
export async function setMonthSent(month, sent) {
  if (!sb) { local.sentMonths = (local.sentMonths || []).filter(m => m !== month).concat(sent ? [month] : []); saveLocal(); return; }
  const user = await getUser();
  const { error } = sent ? await sb.from('invoice_months').upsert({ owner: user.id, month }) : await sb.from('invoice_months').delete().eq('month', month);
  if (error) throw error;
}
export async function saveInvoice(inv) {
  if (!sb) { local.invoices = (local.invoices || []).map(x => x.id === inv.id ? { ...x, ...inv } : x); saveLocal(); return; }
  const row = {}; if ('date' in inv) row.invoice_date = inv.date; if ('dateChecked' in inv) row.date_checked = inv.dateChecked;
  if ('supplier' in inv) row.supplier = inv.supplier; if ('amount' in inv) row.amount = inv.amount; if ('topic' in inv) row.topic = inv.topic || null; if ('kind' in inv) row.kind = inv.kind || null; if ('manual' in inv) row.manual = !!inv.manual; if ('taxId' in inv) row.tax_id = inv.taxId || null; if ('logos' in inv) row.logo_hash = (inv.logos || []).join(',') || null; if ('usage' in inv) row.usage = inv.usage || null;
  let { error } = await sb.from('invoices').update(row).eq('id', inv.id);
  // schema.sql not re-run yet: keep what the older table has room for
  if (error && /usage/.test(error.message)) { delete row.usage; ({ error } = Object.keys(row).length ? await sb.from('invoices').update(row).eq('id', inv.id) : { error: null }); }
  if (error && /kind|manual|sender|topic|tax_id|logo_hash/.test(error.message)) { ['kind', 'manual', 'topic', 'tax_id', 'logo_hash'].forEach(k => delete row[k]); ({ error } = Object.keys(row).length ? await sb.from('invoices').update(row).eq('id', inv.id) : { error: null }); }
  if (error) throw error;
}
// Marks invoices as paid on a day, or as not paid (day = null).
export async function setPaid(items, day) {
  const ids = items.map(x => x.id);
  if (!sb) { local.invoices = (local.invoices || []).map(x => (ids.includes(x.id) ? { ...x, paidAt: day || '' } : x)); saveLocal(); return; }
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await sb.from('invoices').update({ paid_at: day || null }).in('id', ids.slice(i, i + 200));
    if (error) throw new Error(/paid_at/.test(error.message) ? 'סימון תשלומים עוד לא הופעל במסד הנתונים (paid.sql)' : error.message);
  }
}
export async function deleteInvoice(inv) {
  if (!sb) { local.invoices = (local.invoices || []).filter(x => x.id !== inv.id); saveLocal(); idbDo('readwrite', s => s.delete(inv.path)).catch(() => {}); return; }
  await sb.storage.from('invoices').remove([inv.path]);
  const { error } = await sb.from('invoices').delete().eq('id', inv.id);
  if (error) throw error;
}
// Deletes every invoice dated before `day` (YYYY-MM-DD), with its file. Returns how many were deleted.
export async function deleteInvoicesBefore(day) {
  if (!sb) {
    const old = (local.invoices || []).filter(x => x.date < day);
    local.invoices = (local.invoices || []).filter(x => x.date >= day); saveLocal();
    old.forEach(x => idbDo('readwrite', st => st.delete(x.path)).catch(() => {}));
    return old.length;
  }
  const { data, error } = await sb.from('invoices').select('id,file_path').lt('invoice_date', day);
  if (error) throw error;
  for (let i = 0; i < data.length; i += 100) await sb.storage.from('invoices').remove(data.slice(i, i + 100).map(r => r.file_path).filter(Boolean));
  for (let i = 0; i < data.length; i += 200) {
    const r = await sb.from('invoices').delete().in('id', data.slice(i, i + 200).map(x => x.id));
    if (r.error) throw r.error;
  }
  return data.length;
}
// Several invoices at once (a supplier, a topic, a month), with their files.
export async function deleteInvoices(items) {
  if (!items.length) return 0;
  if (!sb) {
    const ids = new Set(items.map(x => x.id));
    local.invoices = (local.invoices || []).filter(x => !ids.has(x.id)); saveLocal();
    items.forEach(x => idbDo('readwrite', st => st.delete(x.path)).catch(() => {}));
    return items.length;
  }
  for (let i = 0; i < items.length; i += 100) await sb.storage.from('invoices').remove(items.slice(i, i + 100).map(x => x.path).filter(Boolean));
  for (let i = 0; i < items.length; i += 200) {
    const { error } = await sb.from('invoices').delete().in('id', items.slice(i, i + 200).map(x => x.id));
    if (error) throw error;
  }
  return items.length;
}
export async function uploadInvoice(file, meta) {
  const id = uid();
  if (!sb) {
    const path = `inv/${id}.pdf`; await idbDo('readwrite', s => s.put(file, path));
    const inv = { id, date: meta.date, dateChecked: !!meta.dateChecked, supplier: meta.supplier || '', subject: meta.subject || '', ...(meta.kind ? { kind: meta.kind } : {}), amount: meta.amount ?? null, path, fileName: file.name, source: 'upload', receivedAt: new Date().toISOString() };
    local.invoices = [...(local.invoices || []), inv]; saveLocal(); return inv;
  }
  const user = await getUser(), path = `${user.id}/${id}.pdf`;
  const up = await sb.storage.from('invoices').upload(path, file, { contentType: 'application/pdf' }); if (up.error) throw up.error;
  const { data, error } = await sb.from('invoices').insert({ owner: user.id, invoice_date: meta.date, date_checked: !!meta.dateChecked, supplier: meta.supplier || null,
    amount: meta.amount ?? null, file_path: path, file_name: file.name.slice(0, 120), source: 'upload', ...(meta.kind ? { kind: meta.kind } : {}), ...(meta.subject ? { subject: meta.subject } : {}) }).select().single();
  if (error) throw error;
  return invFromRow(data);
}
// The owner's private key for the Gmail script. Made here if the profile has none yet.
export async function ensureInboxToken() {
  if (!sb) return 'demo-key-0000000000000000';
  const user = await getUser();
  const { data: cur, error: e1 } = await sb.from('profiles').select('inbox_token').eq('id', user.id).maybeSingle();
  if (e1) throw new Error(/inbox_token/.test(e1.message) ? 'צריך להריץ שוב את schema.sql ב-Supabase' : e1.message);
  if (cur?.inbox_token) return cur.inbox_token;
  const t = (globalThis.crypto?.randomUUID?.() || `${uid()}${uid()}${uid()}`).replace(/-/g, '');
  const { error } = await sb.from('profiles').update({ inbox_token: t }).eq('id', user.id);
  if (error) throw error;
  return t;
}
// The supplier list: { key: { name, topic, kind } }
export async function listSupplierRules() {
  if (!sb) { await seeding; return { ...(local.supplierRules || {}) }; }
  const { data, error } = await sb.from('supplier_rules').select('key,name,topic,kind');
  if (error) return {}; // table not created yet (schema.sql not re-run): work without it
  return Object.fromEntries(data.map(r => [r.key, { name: r.name || '', topic: r.topic || '', kind: r.kind || '' }]));
}
export async function saveSupplierRules(keys, rule) {
  if (!keys.length) return;
  if (!sb) { local.supplierRules = { ...(local.supplierRules || {}), ...Object.fromEntries(keys.map(k => [k, rule])) }; saveLocal(); return; }
  const user = await getUser();
  const { error } = await sb.from('supplier_rules').upsert(keys.map(key => ({ owner: user.id, key, name: rule.name || null, topic: rule.topic || null, kind: rule.kind || null, updated_at: new Date().toISOString() })));
  if (error) throw new Error(/supplier_rules/.test(error.message) ? 'צריך להריץ שוב את schema.sql ב-Supabase' : error.message);
}
// Where the Gmail script sends invoices
export const importUrl = () => sb ? `${URL}/functions/v1/invoices-import` : 'https://<הפרויקט>.supabase.co/functions/v1/invoices-import';
export async function invoiceBlob(inv) {
  if (!sb) { const b = await idbDo('readonly', s => s.get(inv.path)); if (!b) throw new Error('הקובץ חסר'); return b; }
  const { data, error } = await sb.storage.from('invoices').download(inv.path);
  if (error) throw error;
  return data;
}
export async function deleteJobs(ids) {
  if (!sb) { local.jobs = local.jobs.filter(j => !ids.includes(j.id)); saveLocal(); return; }
  const { error } = await sb.from('jobs').delete().in('id', ids);
  if (error) throw error;
}

// Demo photos, drawn on the spot so the demo needs no image files.
const picCache = {};
function demoPicture(kind) {
  if (picCache[kind]) return picCache[kind];
  const c = document.createElement('canvas'); c.width = 640; c.height = 480;
  const g = c.getContext('2d'), rr = (x, y, w, h, r, fill) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
  const wall = g.createLinearGradient(0, 0, 640, 480); wall.addColorStop(0, '#e9e3d8'); wall.addColorStop(1, '#cfc6b6');
  g.fillStyle = wall; g.fillRect(0, 0, 640, 480);
  if (kind === 'socket' || kind === 'burnt') {
    rr(210, 130, 220, 220, 22, '#f7f6f2'); g.strokeStyle = '#bdb6aa'; g.lineWidth = 3; g.stroke();
    rr(250, 170, 140, 140, 70, '#ecebe6');
    g.fillStyle = '#3a3a3a'; [[290, 240], [350, 240]].forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); });
    if (kind === 'burnt') { const b = g.createRadialGradient(320, 220, 5, 320, 220, 110); b.addColorStop(0, 'rgba(30,20,10,.85)'); b.addColorStop(.6, 'rgba(60,40,20,.35)'); b.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = b; g.fillRect(200, 110, 240, 240); }
  } else if (kind === 'panel') {
    rr(150, 60, 340, 380, 12, '#d8d8d4'); rr(170, 80, 300, 340, 8, '#f2f2ef');
    for (let r = 0; r < 3; r++) for (let i = 0; i < 8; i++) {
      rr(185 + i * 35, 105 + r * 105, 28, 70, 4, '#fafafa'); g.strokeStyle = '#999'; g.lineWidth = 1.5; g.stroke();
      rr(191 + i * 35, (r === 1 && i === 3 ? 145 : 115) + r * 105, 16, 22, 3, r === 1 && i === 3 ? '#c0392b' : '#555');
    }
  } else if (kind === 'light') {
    g.fillStyle = '#f4efe6'; g.fillRect(0, 0, 640, 70); g.strokeStyle = '#555'; g.lineWidth = 3; g.beginPath(); g.moveTo(320, 70); g.lineTo(320, 200); g.stroke();
    g.fillStyle = '#2a2a2a'; g.beginPath(); g.moveTo(230, 290); g.lineTo(410, 290); g.lineTo(360, 200); g.lineTo(280, 200); g.closePath(); g.fill();
    const l = g.createRadialGradient(320, 300, 5, 320, 300, 200); l.addColorStop(0, 'rgba(255,230,150,.9)'); l.addColorStop(1, 'rgba(255,230,150,0)'); g.fillStyle = l; g.fillRect(100, 280, 440, 200);
    g.fillStyle = '#c47a3a'; g.beginPath(); g.arc(320, 295, 16, 0, 7); g.fill();
  } else {
    const sky = g.createLinearGradient(0, 0, 0, 480); sky.addColorStop(0, '#1f2a3a'); sky.addColorStop(1, '#3c4a3a'); g.fillStyle = sky; g.fillRect(0, 0, 640, 480);
    g.fillStyle = '#4c6b3c'; g.fillRect(0, 360, 640, 120);
    [[160, 0], [320, 1], [480, 0]].forEach(([x, on]) => { g.fillStyle = '#222'; g.fillRect(x - 6, 250, 12, 115); rr(x - 22, 220, 44, 34, 6, on ? '#ffe39a' : '#5d5d5d');
      if (on) { const l = g.createRadialGradient(x, 237, 5, x, 237, 90); l.addColorStop(0, 'rgba(255,227,154,.6)'); l.addColorStop(1, 'rgba(255,227,154,0)'); g.fillStyle = l; g.fillRect(x - 90, 150, 180, 180); } });
  }
  return (picCache[kind] = c.toDataURL('image/jpeg', 0.85));
}

// ---------- push notifications (new requests, accepted quotes) ----------
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = b => { const s = atob((b + '='.repeat((4 - b.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
async function pushCall(action) {
  const { data, error } = await sb.functions.invoke('push', { body: { action } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ } throw new Error(/not found|404/i.test(msg) ? 'צריך קודם להעלות את הפונקציה push ל-Supabase' : msg); }
  if (data?.error) throw new Error(data.error);
  return data;
}
export async function pushState() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}
export async function pushOn() {
  if (!sb) throw new Error('בהדגמה אין התראות אמיתיות');
  if (await Notification.requestPermission() !== 'granted') throw new Error('ההתראות נחסמו. אפשר לאשר אותן בהגדרות הדפדפן של האתר.');
  const reg = await navigator.serviceWorker.register('./sw.js'); await navigator.serviceWorker.ready;
  const { key } = await pushCall('key');
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  const { data: { user } } = await sb.auth.getUser();
  const { error } = await sb.from('push_subs').upsert({ endpoint: sub.endpoint, owner: user.id, sub: sub.toJSON() });
  if (error) throw new Error(/push_subs/.test(error.message) ? 'צריך קודם להריץ את push.sql ב-Supabase' : error.message);
}
export async function pushOff() {
  const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (sb) await sb.from('push_subs').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}
export const pushTest = () => pushCall('test');
// "the owner saw the app": stops the repeated new-request notifications
export async function touchSeen() {
  if (!sb) return;
  const { data: { user } } = await sb.auth.getUser(); if (!user) return;
  await sb.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', user.id);  // fails quietly before push.sql
}

// ---------- sign in with Face ID / fingerprint (passkeys) ----------
const PK = 'mor-passkey';  // this phone's passkey id, to show it on and to remove it
async function passkeyCall(action, payload = {}) {
  const { data, error } = await sb.functions.invoke('passkey', { body: { action, ...payload } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ } throw new Error(/not found|404|Failed to send/i.test(msg) && !/מפתח/.test(msg) ? 'הכניסה עם Face ID עוד לא הופעלה בשרת' : msg); }
  if (data?.error) throw new Error(data.error);
  return data;
}
export const passkeyHere = () => localStorage.getItem(PK);
export const passkeyForget = () => localStorage.removeItem(PK);
// iPhone opens Face ID only straight after a tap: the server's challenge is fetched beforehand, so the tap goes
// directly to the phone. A challenge is good for 5 minutes; a fresh one is fetched after 4.
const ready = { login: null, register: null };
async function prepared(kind) {
  const r = ready[kind]; ready[kind] = null;
  if (r && Date.now() - r.at < 4 * 60 * 1000) return r.options;
  return passkeyCall(kind === 'login' ? 'login-options' : 'register-options');
}
export async function passkeyPrepare(kind) {
  if (!sb) return;
  try { ready[kind] = { at: Date.now(), options: await passkeyCall(kind === 'login' ? 'login-options' : 'register-options') }; } catch { ready[kind] = null; }
}
export async function passkeyRegister() {
  if (!sb) throw new Error('בהדגמה אין כניסה אמיתית');
  const optionsJSON = { ...(await prepared('register')), hints: ['client-device'] };
  let response;
  try { response = await startRegistration({ optionsJSON }); }
  catch (e) { if (e?.name === 'InvalidStateError') { localStorage.setItem(PK, 'any'); return; } throw e; }  // this phone already has a key
  const { id } = await passkeyCall('register', { response });
  localStorage.setItem(PK, id);
}
export async function passkeyRemove() {
  const id = passkeyHere(); localStorage.removeItem(PK);
  if (id && sb) await passkeyCall('remove', { id }).catch(() => {});
}
export async function passkeyLogin() {
  if (!sb) throw new Error('בהדגמה אין כניסה אמיתית');
  const id = passkeyHere();
  // only this phone's own key, over its own Face ID: no QR code or key from another device
  const optionsJSON = { ...(await prepared('login')), hints: ['client-device'] };
  if (id && id !== 'any') optionsJSON.allowCredentials = [{ id, type: 'public-key', transports: ['internal'] }];
  let response;
  try { response = await startAuthentication({ optionsJSON }); }
  finally { passkeyPrepare('login'); }  // ready for another try
  const { token_hash } = await passkeyCall('login', { response });
  const { error } = await sb.auth.verifyOtp({ token_hash, type: 'magiclink' });
  if (error) throw new Error(error.message);
  localStorage.setItem(PK, response.id);
}

// ---------- comparing items between invoices ----------
export const skuKey = s => String(s || '').toUpperCase().replace(/[\s\-./]/g, '');

// ---------- item pictures (price list) ----------
// Each photo is one private file named after the item, so no table is needed.
const photoName = key => btoa(String.fromCharCode(...new TextEncoder().encode(key.slice(0, 150)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.jpg';
const photoKey = name => { try { return new TextDecoder().decode(Uint8Array.from(atob(name.replace(/\.jpg$/, '').replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))); } catch { return ''; } };
const noBucket = e => new Error(/bucket not found/i.test(e.message || '') ? 'שמירת תמונות עוד לא הופעלה במסד הנתונים (items.sql)' : e.message);
export async function itemPhotos() {
  if (!sb) { const out = {}; for (const k of local.itemPhotos || []) { const b = await idbDo('readonly', s => s.get(`item/${photoName(k)}`)); if (b) out[k] = globalThis.URL.createObjectURL(b); } return out; }
  const user = await getUser(), names = [];
  for (let at = 0; ; at += 1000) { const { data, error } = await sb.storage.from('items').list(user.id, { limit: 1000, offset: at }); if (error) throw noBucket(error); names.push(...data.map(x => x.name)); if (data.length < 1000) break; }
  if (!names.length) return {};
  const { data, error } = await sb.storage.from('items').createSignedUrls(names.map(n => `${user.id}/${n}`), 86400); if (error) throw noBucket(error);
  return Object.fromEntries(data.map((x, i) => [photoKey(names[i]), x.signedUrl]).filter(x => x[0] && x[1]));
}
export async function saveItemPhoto(key, blob) {
  if (!sb) { await idbDo('readwrite', s => s.put(blob, `item/${photoName(key)}`)); local.itemPhotos = [...new Set([...(local.itemPhotos || []), key])]; saveLocal(); return globalThis.URL.createObjectURL(blob); }
  const user = await getUser(), { error } = await sb.storage.from('items').upload(`${user.id}/${photoName(key)}`, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw noBucket(error); return globalThis.URL.createObjectURL(blob);
}
export async function deleteItemPhoto(key) {
  if (!sb) { await idbDo('readwrite', s => s.delete(`item/${photoName(key)}`)); local.itemPhotos = (local.itemPhotos || []).filter(k => k !== key); saveLocal(); return; }
  const user = await getUser(), { error } = await sb.storage.from('items').remove([`${user.id}/${photoName(key)}`]); if (error) throw noBucket(error);
}
