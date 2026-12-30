// True inside a framed preview, such as the demo shown inside Claude.
export const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
export const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

// Dates are kept as local 'YYYY-MM-DD' strings; never toISOString (it shifts to UTC).
export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseDay = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
export const today = () => dayKey(new Date());
export const hh = h => `${Math.floor(h)}:${h % 1 ? '30' : '00'}`;
export const dayLabel = k => { const d = parseDay(k); return `יום ${DAY_NAMES[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`; };
export const shortDay = k => { const d = parseDay(k); return `${d.getDate()}.${d.getMonth() + 1}`; };
export const durText = n => (n === 1 ? 'שעה' : n === 2 ? 'שעתיים' : `${n} שעות`);

export const DEFAULT_HOURS = { 0: [8, 18], 1: [8, 18], 2: [8, 18], 3: [8, 18], 4: [8, 18], 5: [8, 13], 6: null };
export const hoursFor = (profile, k) => (profile?.hours || DEFAULT_HOURS)[parseDay(k).getDay()] || null;

// Jobs that hold time: everything except declined requests.
// Declined requests and jobs handed to a colleague no longer take up the owner's time.
export const holding = jobs => jobs.filter(j => j.status !== 'declined' && j.status !== 'transferred');
export const overlaps = (jobs, day, start, dur, skipId) =>
  holding(jobs).some(j => (skipId == null || j.id !== skipId) && j.day === day && start < j.start + j.duration && j.start < start + dur);
export const isPast = (day, h) => { const n = new Date(); return day < today() || (day === today() && h <= n.getHours()); };

export function freeHours(profile, jobs, day, skipId) {
  const span = hoursFor(profile, day); if (!span) return [];
  const out = [];
  for (let h = span[0]; h < span[1]; h++) if (!isPast(day, h) && !overlaps(jobs, day, h, 1, skipId)) out.push(h);
  return out;
}
// How many whole hours fit from `start` before the next taken hour or the end of the day.
export function room(profile, jobs, day, start, skipId) {
  const span = hoursFor(profile, day); if (!span) return 0;
  let n = 0; while (start + n < span[1] && !overlaps(jobs, day, start + n, 1, skipId)) n++;
  return n;
}

export const waLink = (phone, text) => `https://wa.me/972${String(phone || '').replace(/\D/g, '').replace(/^0/, '')}?text=${encodeURIComponent(text)}`;
// Waze with the address already in it. On a phone the app itself is opened, not its web page.
const onPhone = () => /iPhone|iPad|Android/i.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const wazeWeb = address => `https://www.waze.com/ul?q=${encodeURIComponent(String(address || '').trim())}&navigate=yes`;
export const wazeLink = address => (onPhone() ? wazeWeb(address).replace('https://www.waze.com/ul', 'waze://') : wazeWeb(address));
export const telLink = phone => `tel:${String(phone || '').replace(/[^\d+]/g, '')}`;

// Messages to clients: short, warm, first names, the way you'd text someone yourself.
const firstName = n => (n || '').trim().split(/\s+/)[0] || '';
const hi = j => (firstName(j.clientName) ? `היי ${firstName(j.clientName)}` : 'היי');
const sign = p => firstName(p.name);
const at = j => (j.address ? ` ב${j.address}` : '');
const whenWord = k => (k === today() ? 'היום' : k === addDays(today(), 1) ? 'מחר' : `ב${dayLabel(k)}`);
export const dmyDay = k => (k ? k.slice(0, 10).split('-').reverse().join('.') : '');
export const money = n => `₪${Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;
const agreed = j => (j.price != null && j.quoteStatus === 'accepted' ? `\nהמחיר כמו שסיכמנו: ${money(j.price)}` : '');
export const confirmText = (p, j) => `${hi(j)}, קבענו! נתראה ${whenWord(j.day)} ב-${hh(j.start)}${at(j)}.${agreed(j)}\nאם משהו משתנה, פשוט לכתוב לי כאן.\n${sign(p)}`;
// Price offer sent with a private link where the client approves it.
export const quoteText = (p, j, url) => `${hi(j)}, תודה על הפנייה!\nלגבי ${j.title || j.note || 'העבודה'} ${whenWord(j.day)} ב-${hh(j.start)}:\nהמחיר: ${money(j.price)}${j.priceNote ? `\n${j.priceNote}` : ''}${j.morning?.url ? `\nההצעה המלאה: ${j.morning.url}` : ''}\nלאישור ההצעה: ${url}\n${sign(p)}`;
// Handing a job to a colleague: one message to the colleague with the job, one to the client with the colleague.
const until = j => `${hh(j.start)} עד ${hh(j.start + j.duration)}`;
// To the colleague: the job without the client's details, and a private link to accept or decline.
// The client's name and phone show on that page once they accept.
export const colleagueText = (p, j, c, link) => [
  `היי ${firstName(c.name)}, יש לי עבודה בשבילך:`,
  `${whenWord(j.day)}, ${until(j)}`.replace(/^ב/, ''),
  j.title || j.note ? `מה צריך: ${j.title || j.note}` : '',
  j.address ? `כתובת: ${j.address}` : '',
  j.title && j.note ? `הערה של הלקוח: ${j.note}` : '',
  link ? `לאישור שהעבודה אצלך (או שלא מתאים), בלחיצה כאן:\n${link}` : '',
  `תודה רבה!\n${sign(p)}`,
].filter(Boolean).join('\n');
export const transferUrl = token => `${location.origin}${location.pathname}#/transfer/${encodeURIComponent(token)}`;
// Where a hand-over stands: sent → seen (the colleague opened the link) → accepted / declined
export const transferState = j => j?.transferTo?.token ? (j.transferTo.state || 'sent') : null;
export const TRANSFER_STATES = { sent: 'נשלח, עוד לא נפתח', seen: 'ראה את ההודעה, עוד לא ענה', accepted: 'אישר', declined: 'לא יכול' };
// With automatic WhatsApp, Meta also reports delivered and read
export const transferLabel = j => {
  const st = transferState(j), wa = j?.transferTo?.waStatus;
  if (st === 'seen') return 'פתח את הקישור, עוד לא ענה';
  if (st === 'sent' && wa === 'failed') return 'השליחה בוואטסאפ נכשלה';
  if (st === 'sent' && wa === 'read') return 'קרא את ההודעה, עוד לא ענה';
  if (st === 'sent' && wa === 'delivered') return 'ההודעה נמסרה, עוד לא נקראה';
  return TRANSFER_STATES[st] || '';
};
export const transferClientText = (p, j, c) => `${hi(j)}, עדכון קטן: העבודה ${whenWord(j.day)} ב-${hh(j.start)}${at(j)} תתבצע על ידי ${c.name}${c.trade ? ` (${c.trade})` : ''}. המועד נשאר כמו שקבענו.\nהטלפון: ${c.phone}\nאם יש שאלות, אפשר לכתוב לי או ישירות ל${firstName(c.name)}.\n${sign(p)}`;
export const onWayText = (p, j) => `${hi(j)}, אני בדרך אליך. נתראה בקרוב!\n${sign(p)}`;
export const reminderText = (p, j) => `${hi(j)}, רק תזכורת קטנה: נתראה מחר ב-${hh(j.start)}${at(j)}.\nאם משהו השתנה, לכתוב לי ונסתדר.\n${sign(p)}`;

// A payment reminder for everything one client owes: gentle at first, clearer after two weeks and after a month.
export function debtText(p, c) {
  const n = c.items.length, first = firstName(c.name), day = o => { const [, m, d] = (o.since.length > 10 ? new Date(o.since).toLocaleDateString('en-CA') : o.since).split('-'); return `${+d}.${+m}`; };
  const what = o => o.job.title || o.job.note || 'העבודה', inv = o => (o.doc?.url ? `\n${o.doc.url}` : '');
  const open = c.days >= 30 ? 'התשלום הבא עדיין פתוח אצלי כבר יותר מחודש:' : c.days >= 14 ? 'רציתי להזכיר שהתשלום הבא עדיין פתוח:' : 'רק תזכורת קטנה לגבי תשלום:';
  const lines = c.items.map(o => `${what(o)} (${day(o)}): ${money(o.left)}${inv(o)}`).join('\n');
  return `היי${first ? ` ${first}` : ''}, מה שלומך?\n${open}\n${lines}${n > 1 ? `\nסה"כ: ${money(c.total)}` : ''}\n${c.days >= 30 ? 'אשמח לדעת מתי אפשר להסדיר את זה.' : 'אשמח אם אפשר להסדיר כשנוח.'} אם כבר שולם, אפשר להתעלם.\n${sign(p)}`;
}

// Clients are matched by phone digits. The city is the part after the last comma of the address.
export const phoneKey = p => String(p || '').replace(/\D/g, '').replace(/^972/, '0');
export const cityOf = a => { const parts = String(a || '').split(',').map(x => x.trim()).filter(Boolean); return parts.length > 1 ? parts.at(-1) : ''; };
// A client is known by the phone number. Without one, by the name: under the same-named client if there is exactly one.
function clientKeys(jobs, saved) {
  const byName = new Map(), add = (name, key) => { const n = (name || '').trim(); if (n && key) byName.set(n, (byName.get(n) || new Set()).add(key)); };
  saved.forEach(c => add(c.name, phoneKey(c.phone))); jobs.forEach(j => j.kind !== 'block' && add(j.clientName, phoneKey(j.phone)));
  return j => {
    const k = phoneKey(j.phone), n = (j.clientName || '').trim(); if (k || !n) return k;
    const same = byName.get(n); return same?.size === 1 ? [...same][0] : `name:${n}`;
  };
}
// Everyone in the calendar or in a request who has no record yet (also when the request was declined), and saved
// records with a detail still missing. What the owner wrote is never replaced.
export function clientsToSave(jobs, saved = []) {
  const keyOf = clientKeys(jobs, saved), rec = new Map(saved.map(c => [c.key, c])), found = new Map();
  for (const j of [...jobs].sort((a, b) => a.day.localeCompare(b.day))) {
    const key = j.kind === 'block' ? '' : keyOf(j); if (!key) continue;
    const c = found.get(key) || { key, name: '', phone: '', address: '' };
    if (j.clientName) c.name = j.clientName.trim(); if (j.phone) c.phone = j.phone.trim(); if (j.address) c.address = j.address.trim();
    found.set(key, c);
  }
  const add = [], fill = [];
  for (const c of found.values()) {
    const r = rec.get(c.key); if (!r) { add.push(c); continue; }
    const patch = Object.fromEntries(['name', 'phone', 'address'].filter(k => !r[k] && c[k]).map(k => [k, c[k]]));
    if (Object.keys(patch).length) fill.push({ key: c.key, patch });
  }
  return { add, fill };
}
// One list of clients: built from the calendar, with what the owner saved about each one on top.
export function buildClients(jobs, saved = []) {
  const rec = new Map(saved.map(c => [c.key, c]));
  const map = new Map(), keyOf = clientKeys(jobs, saved);
  for (const j of jobs) {
    const k = j.kind === 'block' || j.status === 'declined' ? '' : keyOf(j);
    if (!k) continue;
    const c = map.get(k) || { key: k, name: j.clientName, phone: j.phone, address: j.address, jobs: [] };
    c.jobs.push(j); if (j.phone) c.phone = j.phone; if (j.clientName) c.name = j.clientName; if (j.address) c.address = j.address;
    map.set(k, c);
  }
  for (const r of saved) if (!map.has(r.key)) map.set(r.key, { key: r.key, jobs: [] });
  return [...map.values()].map(c => {
    const r = rec.get(c.key) || {};
    const jobsSorted = c.jobs.sort((a, b) => b.day.localeCompare(a.day) || b.start - a.start);
    const address = r.address || c.address || '';
    return { ...c, jobs: jobsSorted, name: r.name || c.name || '', phone: r.phone || c.phone || '', address, city: r.city || cityOf(address),
      note: r.note || '', email: r.email || '', returning: !!r.returning, favorite: !!r.favorite, saved: !!rec.get(c.key) };
  });
}
// Request types. A request without one is guessed from the client's words.
export const CATEGORIES = [['fault', 'תקלה', '🔧'], ['install', 'התקנה', '🔌'], ['meeting', 'פגישה', '🤝']];
export const catName = k => (CATEGORIES.find(c => c[0] === k) || [])[1] || 'ללא סוג';
export const catIcon = k => (CATEGORIES.find(c => c[0] === k) || [])[2] || '•';
export function guessCategory(text) {
  const t = String(text || '');
  if (/לא עובד|לא נדלק|קופץ|שרוף|מהבהב|תקלה|נפל|קצר|ריח|ניצוץ|תקוע|נשרף|הפסקת/.test(t)) return 'fault';
  if (/פגישה|ייעוץ|יעוץ|הצעת מחיר|בדיקת|בדיקה|סקר|תכנון|לפני כניסה|להתייעץ/.test(t)) return 'meeting';
  if (/התקנ|הוספ|החלפ|נקודה|עמדת|חיבור|הארקה|הזזת|תאורה|שקע/.test(t)) return 'install';
  return 'fault';
}
export const categoryOf = j => j.category || guessCategory(`${j.title || ''} ${j.note || ''}`);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const slugify = s => (s || '').trim().toLowerCase().replace(/[^a-z0-9֐-׿]+/g, '-').replace(/^-|-$/g, '') || uid();

// Topics for invoices and other PDFs from the email: guessed from the sender, subject and file name; can be changed by hand.
export const INV_TOPICS = [
  ['utilities', 'חשמל, מים וארנונה', '💡', /ארנונה|עיריית|עירייה|מועצה מקומית|מועצה אזורית|שובר תשלום|חברת החשמל|חברת חשמל לישראל|iec\.co|israel electric|מעיינות השרון|mei[- ]?sharon|תאגיד מים|תאגיד המים|מי שבע|מי אביבים|מי כרמל|הגיחון|מי רעננה|מי הרצליה|water/i],
  ['materials', 'ציוד וחומרים', '🧰', /חשמל|כבל|ציוד|חומר|כלים|תאור|אלקטר|ברגים|electric|supply|tools|hardware/i],
  ['vehicle', 'רכב ודלק', '🚐', /דלק|פז|סונול|דור אלון|delek|sonol|paz|ten |רכב|מוסך|ליסינג|leasing|כביש 6|חניה|parking|פנגו|pango|cellopark|צמיג/i],
  ['phone', 'טלפון ואינטרנט', '📱', /בזק|פרטנר|סלקום|הוט|hot|partner|cellcom|bezeq|גולן|golan|פלאפון|pelephone|019|012|אינטרנט|internet|סלולר/i],
  ['insurance', 'ביטוח', '🛡️', /ביטוח|insurance|הראל|מגדל|כלל |הפניקס|מנורה|איילון|harel|migdal|phoenix/i],
  ['software', 'תוכנות ומנויים', '💻', /google|microsoft|apple|adobe|zoom|canva|מנוי|subscription|icount|wix|supabase|openai|anthropic/i],
  ['services', 'שירותים מקצועיים', '💼', /רואה חשבון|רו"ח|רו״ח|עורך דין|עו"ד|עו״ד|יועץ|ייעוץ|הנהלת חשבונות|accountant|lawyer|consult/i],
  ['tax', 'מיסים ורשויות', '🏛️', /מע"?מ|מס הכנסה|ביטוח לאומי|עירי|ארנונה|רשות|אגרה|קנס/i],
  ['bank', 'בנק ותשלומים', '🏦', /בנק|bank|אשראי|ויזה|visa|ישראכרט|isracard|מקס|max|paypal|ביט|bit |תשלום/i],
  ['other', 'אחר', '📄', null],
];
// Words that show up inside the documents themselves (the lines, not only the sender), per topic.
const TOPIC_WORDS = {
  materials: ['כבל', 'כבלים', 'חוט', 'מפסק', 'שקע', 'שקעים', 'לוח חשמל', 'ממסר', 'מאמ"ת', 'מא"ז', 'פחת', 'צינור', 'צנרת', 'קופסא', 'קופסת', 'תעלה', 'נורה', 'נורות', 'גוף תאורה', 'LED', 'שנאי', 'מהדק', 'ברגים', 'דיבלים', 'מקדחה', 'מברגה', 'מטר', 'יח\'', 'NYY', 'XLPE', 'אלקטרה', 'חשמל ישיר', 'אלקו', 'הום סנטר', 'ACE', 'טמבור', 'Schneider', 'ABB', 'Legrand', 'Gewiss', 'Hager'],
  vehicle: ['דור אלון', 'סונול', 'פז ', 'Ten ', 'ליטר', 'בנזין', 'סולר', 'דלק', 'תחנת', 'משאבה', 'רישוי', 'טסט', 'מוסך', 'צמיגים', 'שמן מנוע', 'ליסינג', 'כביש 6', 'חניה', 'חניון', 'מספר רכב', 'רכב'],
  phone: ['קו', 'חבילת', 'גלישה', 'GB', 'סלולר', 'אינטרנט', 'סיבים', 'נתב', 'שיחות', 'מנוי חודשי', 'טלפון'],
  insurance: ['פוליסה', 'פרמיה', 'מבוטח', 'ביטוח', 'השתתפות עצמית', 'צד ג'],
  software: ['רישיון', 'license', 'subscription', 'מנוי', 'cloud', 'storage', 'monthly', 'annual'],
  services: ['ייעוץ', 'שעות עבודה', 'הנהלת חשבונות', 'דוח שנתי', 'רואה חשבון', 'שכר טרחה', 'עורך דין', 'הכנת דוחות'],
  tax: ['שומה', 'מקדמה', 'מקדמות', 'מע"מ', 'ארנונה', 'אגרה', 'קנס', 'ביטוח לאומי', 'מס הכנסה'],
  bank: ['עמלה', 'עמלת', 'ריבית', 'כרטיס אשראי', 'דמי ניהול חשבון', 'הלוואה'],
};
const lc = s => String(s || '').toLowerCase();

// Bills of the electricity, water and phone companies: who sent it (the company named most in the text, not the email's sender)
// and what was used (kWh, cubic meters).
export const BRANDS = [
  ['חברת החשמל', 'utilities', /חברת החשמל|חברת חשמל לישראל|iec\.co\.il|israel electric/gi],
  ['מעיינות השרון', 'utilities', /מעיינות השרון|mei[- ]?sharon/gi],
  // electricity suppliers that share a name with a phone company: their own entry, checked before the phone company
  ['סלקום אנרג\'י', 'utilities', /סלקום אנרג['׳]?י|סלקום energy|cellcom energy/gi],
  ['בזק אנרג\'י', 'utilities', /בזק אנרג['׳]?י|bezeq energy/gi],
  ['אלקטרה פאוור', 'utilities', /אלקטרה פאוור|electra power/gi],
  ['סלקום', 'phone', /סלקום|cellcom/gi],
  ['Partner', 'phone', /פרטנר תקשורת|חברת פרטנר|פרטנר בע["״]?מ|פרטנר|partner communications|partner/gi],
  ['בזק', 'phone', /בזק|bezeq/gi],
  ['פלאפון', 'phone', /פלאפון|pelephone/gi],
  ['HOT', 'phone', /(?<![a-z])hot(?![a-z])|הוט מובייל|הוט טלקום/gi],
  ['גולן טלקום', 'phone', /גולן טלקום|golan telecom/gi],
  ['הום סימיקארד', 'phone', /סימיקארד|simicard/gi],
];
export const isBrand = s => BRANDS.some(b => b[0] === s);
// The company numbers (ח.פ) of the big companies: a document that carries one is theirs, whatever else it says
export const BRAND_IDS = { '520044314': 'Partner', '511930125': 'סלקום', '520031931': 'בזק', '520000472': 'חברת החשמל' };
const BRAND_TOPIC = Object.fromEntries(BRANDS.map(([n, t]) => [n, t]));
// The company's full registered name: written even once, the document is theirs
const BRAND_FULL = [
  ['Partner', /פרטנר תקשורת|חברת פרטנר|פרטנר בע["״]?מ|partner communications/i],
  ['סלקום', /סלקום ישראל|cellcom israel/i],
  ['בזק', /בזק החברה הישראלית|בזק בע["״]?מ/i],
  ['חברת החשמל', /חברת החשמל לישראל|israel electric/i],
];
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';
const UNITS = [
  ['kwh', 'קוט["״\'׳]?ש|קווט["״\'׳]?ש|קילו[- ]?וואט(?:[- ]?שעה)?|kwh'],
  ['m3', 'מ["״\'׳]ק|מטר מעוקב|מטרים מעוקבים|קוב|m3|m³'],
];
function readUsage(t) {
  const usage = {};
  for (const [k, unit] of UNITS) {
    const num = m => Number(m[1].replace(/,/g, ''));
    const ok = v => v > 0 && v < 1e6;
    // "צריכה ... 622 קוט"ש" says it outright
    const said = [...t.matchAll(new RegExp(`(?:צריכ|consumption|usage)[^\\d]{0,25}${NUM}\\s*(?:${unit})(?![a-zא-ת])`, 'gi'))].map(num).filter(ok);
    if (said.length) { usage[k] = Math.max(...said); continue; }
    // otherwise the biggest amount next to the unit, leaving out meter readings
    let best = 0;
    for (const re of [new RegExp(`${NUM}\\s*(?:${unit})(?![a-zא-ת])`, 'gi'), new RegExp(`(?:${unit})\\s*:?\\s*${NUM}`, 'gi')]) for (const m of t.matchAll(re)) {
      const before = t.slice(Math.max(0, m.index - 14), m.index);  // only the words right before it
      if (/קריא|מונה|מצב|reading|meter/i.test(before)) continue;
      const v = num(m);
      if (ok(v) && v > best) best = v;
    }
    if (best) usage[k] = best;
  }
  return Object.keys(usage).length ? usage : null;
}
export function readBill(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  // its company number decides first
  for (const [id, name] of Object.entries(BRAND_IDS)) {
    const re = new RegExp(id.split('').join('[\\s-]?'));
    if (re.test(t) && !/אנרג|energy/i.test(t)) return { brand: name, topic: BRAND_TOPIC[name], usage: readUsage(t), byId: id };
  }
  let brand = null, second = 0;
  if (!/אנרג|energy/i.test(t)) for (const [name, re] of BRAND_FULL) if (re.test(t)) return { brand: name, topic: BRAND_TOPIC[name], usage: readUsage(t), full: true };
  // "סלקום אנרג'י" also says "סלקום": the words of an electricity supplier's name are not counted again for the phone company
  let rest = t;
  for (const [, topic, re] of BRANDS) if (topic === 'utilities') rest = rest.replace(re, ' ');
  for (const [name, topic, re] of BRANDS) {
    const n = ((topic === 'utilities' ? t : rest).match(re) || []).length;
    if (!n) continue;
    if (!brand || n > brand.n) { second = brand ? brand.n : 0; brand = { name, topic, n }; } else if (n > second) second = n;
  }
  // a clear winner only: named at least twice, and more than any other company
  if (brand && (brand.n < 2 || brand.n === second)) brand = null;
  // an electricity supplier named even once, in a bill that counts kilowatt-hours, is that supplier
  const energy = BRANDS.find(([name, topic, re]) => topic === 'utilities' && / אנרג|פאוור/.test(name) && (t.match(re) || []).length);
  if (energy && /קוט["״'׳]?ש|קילו[- ]?וואט|kwh|חשבון חשמל/i.test(t)) brand = { name: energy[0], topic: 'utilities', n: 99 };
  const usage = readUsage(t) || {};
  // the company's own bill, not a document that only mentions it ("תיאום עם חברת החשמל")
  const billish = brand && (brand.topic === 'utilities'
    ? !!(usage.kwh || usage.m3) || /חשבון (?:חשמל|מים)|תקופת (?:החשבון|חיוב)|מספר חוזה|חשבון חוזה|מס' חוזה|מספר צרכן|מונה|billing period|contract no|meter/i.test(t)
    : /מנוי|חבילת|מספר לקוח|חשבונית (?:החודשית|חודשית)|לתקופה|חיוב חודשי|קווים|גלישה|שיחות|customer no|monthly (?:bill|invoice)|package|billing period/i.test(t));
  if (!billish) brand = null;
  const topic = brand ? brand.topic : usage.kwh || usage.m3 ? 'utilities' : '';
  return { brand: brand?.name || '', topic, usage: Object.keys(usage).length ? usage : null };
}
// Phone and internet cost about the same every month; an electricity bill changes and is higher.
// Within one phone company's files, a bill far above its usual monthly amount is the company's electricity bill (סלקום → סלקום אנרג'י).
export const ENERGY_OF = { 'סלקום': 'סלקום אנרג\'י', 'בזק': 'בזק אנרג\'י' };
export function energyByAmount(list) {
  const out = [];
  for (const [phone, energy] of Object.entries(ENERGY_OF)) {
    const items = list.filter(x => x.supplier === phone && x.amount > 0 && !x.usage?.kwh);
    if (items.length < 3) continue;
    const a = items.map(x => x.amount).sort((p, q) => p - q), usual = a[Math.floor(a.length / 2)];
    for (const x of items) if (x.amount > usual * 1.6 && x.amount - usual > 80) out.push({ id: x.id, supplier: energy, topic: 'utilities', kind: 'expense', usual, amount: x.amount });
  }
  return out;
}
export const usageText = u => [u?.kwh && `⚡ ${Math.round(u.kwh).toLocaleString('he-IL')} קוט"ש`, u?.m3 && `💧 ${u.m3.toLocaleString('he-IL')} מ"ק`].filter(Boolean).join(' · ');
// Reads the text of a document and decides: topic, income or expense, and (when the sender is vague) the supplier's name.
export function classifyDoc(text, inv, ownerNames = [], ownerIds = []) {
  const t = String(text || '').replace(/\s+/g, ' '), low = lc(t);
  const meta = `${inv.supplier || ''} ${inv.subject || ''} ${inv.fileName || ''}`;
  // topic: the sender's name counts most, then words in the document
  const score = {};
  const vagueMeta = /greeninvoice|morning|חשבונית ירוקה|לא ידוע/i.test(inv.supplier || '');
  if (!vagueMeta) for (const [k, , , re] of INV_TOPICS) if (re) { if (re.test(meta)) score[k] = (score[k] || 0) + 6; }
  for (const [k, words] of Object.entries(TOPIC_WORDS)) for (const w of words) {
    const n = low.split(lc(w)).length - 1; if (n) score[k] = (score[k] || 0) + Math.min(n, 3);
  }
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  const topic = best && best[1] >= 2 ? best[0] : 'other';
  // income or expense: who issued it. The issuer is at the top; the customer follows "לכבוד" / "To".
  const owners = ownerNames.map(lc).filter(n => n.length >= 3), mine = new Set(ownerIds.map(normTaxId).filter(Boolean));
  const head = low.slice(0, 250);
  const esc = n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const TO = '(לכבוד|עבור|שם הלקוח|לקוח|(?<![a-z])(?:bill )?to(?![a-z]))\\s*:?\\s*';
  const toOwner = owners.some(n => new RegExp(`${TO}[^\\d]{0,25}${esc(n)}`).test(low));
  // every business number in the document, in order, and whether it follows "לכבוד" (the customer's)
  const idRe = /([א-תA-Za-z"'״.& -]{0,40}?)\s*(?:בע"מ|בע״מ|Ltd\.?)?\s*[-,|]?\s*(?:ח\.?\s?פ\.?|ע\.?\s?מ\.?|ח"פ|ע"מ|ח״פ|ע״מ|עוסק מורשה|מס' עוסק|מספר עוסק|Company No\.?|Reg\.? No\.?|VAT No\.?|עוסק פטור|ע\.?\s?פ\.?|ע"פ|מספר ע\.?מ\.?|מס\.? עוסק מורשה|עוסק מס'?|תיק עוסק)(?:\s*\/\s*(?:ע\.?\s?מ\.?|ח\.?\s?פ\.?|ע"מ|ח"פ))?\s*(?:מס'?|מספר)?\s*:?\s*(\d[\d\s-]{6,12}\d)/gi;
  const found = []; let mm, lastEnd = 0;
  while ((mm = idRe.exec(t))) {
    const id = normTaxId(mm[2]); if (!id) continue;
    // only the words since the previous number count: "לכבוד" there means this number is the customer's
    const before = lc(t.slice(Math.max(lastEnd, mm.index - 60), mm.index + mm[0].length - mm[2].length));
    lastEnd = mm.index + mm[0].length;
    found.push({ id, name: mm[1].trim().replace(/^[-,|:\s]+/, ''), at: mm.index, customer: new RegExp(TO).test(before) });
  }
  const ownerFirst = found[0] && mine.has(found[0].id) && !found[0].customer;
  const ownerIsCustomer = found.some(f => mine.has(f.id) && f.customer);
  let kind = '';
  // the title at the top of the document says what it is
  if (notInvoice(t.slice(0, 400)) && !INVOICE_RE.test(t.slice(0, 400))) kind = 'other';
  else if (toOwner || ownerIsCustomer) kind = 'expense';
  else if (ownerFirst || owners.some(n => head.includes(n))) kind = 'income';
  // the supplier: the first business number that is not the owner's own, nor an invoicing service's, with the name next to it
  let supplier = '', taxId = '';
  if (kind !== 'income') {
    const f = found.find(f => !mine.has(f.id) && !f.customer && !owners.some(o => lc(f.name).includes(o)) && !PLATFORM_RE.test(f.name));
    if (f) { taxId = f.id; if (f.name.length >= 2 && !/^(ח|ע)$/.test(f.name)) supplier = f.name.replace(/ ב$/, '').slice(0, 60); }  // the "ב" left of בע"מ
  }
  const vague = isVagueSupplier(inv.supplier, owners);
  if (!vague) supplier = '';
  return { topic, kind, supplier, taxId };
}
// One form for a company number: digits only, 9 long (51-234567-8 = 512345678)
export const normTaxId = s => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 8 && d.length <= 9 ? d.padStart(9, '0') : ''; };
// Suppliers with the same company number become one: the same name and number on all their files.
// Files with no number read get it from another file of the same supplier name.
export function mergeByTaxId(list, rules = {}) {
  const mine = new Set(ownerIdsOf(rules));
  list = list.map(x => (mine.has(x.taxId) ? { ...x, taxId: '' } : x));
  const idOfName = {}, names = {};
  for (const x of list) {
    const id = normTaxId(x.taxId); if (!id) continue;
    if (x.supplier) { idOfName[normName(x.supplier)] = idOfName[normName(x.supplier)] || id; (names[id] = names[id] || {})[x.supplier] = (names[id]?.[x.supplier] || 0) + 1; }
  }
  // count names over every file of the supplier, including those found only by name
  for (const id in names) names[id] = {};
  for (const x of list) { const id = normTaxId(x.taxId) || idOfName[normName(x.supplier)]; if (id && x.supplier && names[id]) names[id][x.supplier] = (names[id][x.supplier] || 0) + 1 + (/[א-ת]/.test(x.supplier) ? 0.1 : 0); }
  const nameOf = id => rules[`id:${id}`]?.name || Object.entries(names[id] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const changes = [];
  for (const x of list) {
    if (x.manual && !x.taxId) continue;
    const id = normTaxId(x.taxId) || idOfName[normName(x.supplier)] || '';
    if (!id) continue;
    const name = nameOf(id) || x.supplier, ch = {};
    if (id !== x.taxId) ch.taxId = id;
    if (name && name !== x.supplier) ch.supplier = name;
    if (Object.keys(ch).length) changes.push({ id: x.id, ...ch });
  }
  return { changes, groups: Object.keys(names).length, idOfName };
}
// Invoicing services (their name, address or number is on documents of many businesses): never a supplier
export const PLATFORM_RE = /morning|חשבונית ירוקה|greeninvoice|green invoice|icount|אייקאונט|ezcount|איזיקאונט|invoice4u|ריווחית|rivhit|sumit|סאמיט|privaterelay|noreply|no-reply/i;
// A supplier "name" that says nothing about who the business is
export const isVagueSupplier = (s, owners = []) => !s || /^(לא ידוע|gmail)$/i.test(s) || /@/.test(s) || PLATFORM_RE.test(s) || owners.some(o => o && lc(s).includes(lc(o)));
// The owner's own business number: the one on most documents, from many different senders (their invoices show it as the customer's).
export function guessOwnerTaxId(list) {
  const by = {};
  for (const x of list) if (x.taxId) { const b = by[x.taxId] = by[x.taxId] || { n: 0, who: new Set() }; b.n++; b.who.add(x.sender || x.supplier || x.fileName); }
  const top = Object.entries(by).sort((a, b) => b[1].n - a[1].n)[0];
  return top && top[1].n >= 5 && top[1].n >= list.length * 0.25 && top[1].who.size >= 2 ? { id: top[0], n: top[1].n } : null;
}
// Keys of the supplier list: by ח.פ when known, otherwise by name
export const normName = s => lc(s).replace(/בע"מ|בע״מ|ltd\.?|inc\.?|["'״׳.,]/g, '').replace(/\s+/g, ' ').trim();
export const ruleKeys = x => [x.taxId && `id:${x.taxId}`, x.supplier && `name:${normName(x.supplier)}`].filter(Boolean);
export const ownerIdsOf = rules => Object.keys(rules || {}).filter(k => k.startsWith('owner:')).map(k => k.slice(6));
export const ruleFor = (x, rules) => { for (const k of ruleKeys(x)) if (rules?.[k]) return rules[k]; return null; };
export const invTopicOf = x => x.topic || (INV_TOPICS.find(t => t[3] && t[3].test(`${x.supplier || ''} ${x.subject || ''} ${x.fileName || ''}`)) || INV_TOPICS.at(-1))[0];
export const invTopic = k => INV_TOPICS.find(t => t[0] === k) || INV_TOPICS.at(-1);

// Income or expense: whatever came from חשבונית ירוקה / Morning is income (documents the owner issued), unless changed by hand.
const INCOME_RE = /greeninvoice|morning\.co|mrng\.|חשבונית ירוקה|מורנינג/i;
// Not invoices: quotes, orders, delivery notes, transaction accounts (חשבון עסקה, not a tax document).
// Invoices, tax invoice/receipts, credit invoices and receipts stay.
const NOT_INVOICE_RE = /הצעת מחיר|הצעות מחיר|ריכוז שוברים|quotation|\bquote\b|price offer|תעודת משלוח|delivery note|הזמנת (עבודה|רכש)|purchase order|חשבון עסקה|חשבונית עסקה|proforma|פרופורמה|דרישת תשלום/i;
const INVOICE_RE = /חשבונית מס|חשבונית זיכוי|זיכוי|קבלה|tax invoice|credit note|receipt|invoice(?! request)/i;
export const notInvoice = (subjectOrHead = '') => NOT_INVOICE_RE.test(subjectOrHead) && !/חשבונית מס|חשבונית זיכוי|tax invoice|credit note/i.test(subjectOrHead);
export const invKindOf = x => x.kind || (notInvoice(`${x.subject || ''} ${x.fileName || ''}`) ? 'other' : INCOME_RE.test(`${x.sender || ''} ${x.supplier || ''} ${x.subject || ''}`) ? 'income' : 'expense');

// ---------- Logos ----------
// Fingerprints (64-bit, hex) of the images in a document. Close fingerprints = the same logo.
export const hashDistance = (a, b) => { let d = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } } return d; };
const LOGO_NEAR = 4; // of 64 bits
// A real logo has shape: a near-blank picture (a line, a background, a stamp's edge) looks "like" every other blank picture, so it proves nothing.
const bitsOf = h => [...String(h)].reduce((a, c) => a + ((parseInt(c, 16) || 0).toString(2).match(/1/g) || []).length, 0);
export const informativeLogo = h => { const b = bitsOf(h); return b >= 12 && b <= 52; };
// The company behind an email address: its domain, unless it is a mailbox anyone can open (gmail…) or an invoicing service.
const FREE_MAIL = /^(gmail|googlemail|yahoo|hotmail|outlook|live|walla|icloud|me|aol|proton|protonmail|012|013|zahav|netvision|bezeqint|privaterelay\.appleid)\./i;
export const companyDomain = sender => { const d = String(sender || '').toLowerCase().split('@')[1] || ''; return !d || FREE_MAIL.test(d) || PLATFORM_RE.test(d) ? '' : d.replace(/^(mail|email|e|noreply|no-reply|notify|info|billing|invoice|invoices)\./, ''); };
// A readable name from a company domain: dhl.co.il → DHL, my-shop.com → My Shop
export const nameFromDomain = d => { const w = String(d || '').split('.')[0]; return !w ? '' : w.length <= 4 ? w.toUpperCase() : w.split(/[-_]/).map(x => x[0].toUpperCase() + x.slice(1)).join(' '); };
// Which known supplier has this logo? Only an answer when the logo points to one supplier
// (a card-company or "paid with" image on many suppliers' invoices identifies nobody).
export function supplierByLogo(logos, list, selfId, sender = '') {
  logos = (logos || []).filter(informativeLogo);
  if (!logos.length) return null;
  const mineDomain = companyDomain(sender);
  const found = new Map();
  for (const x of list) {
    if (x.id === selfId || !x.logos?.length || !(x.taxId || x.supplier)) continue;
    // a file sent from another company's own domain is another company, whatever its pictures look like
    const theirs = companyDomain(x.sender);
    if (mineDomain && theirs && mineDomain !== theirs) continue;
    if (!/[^\s]/.test(x.supplier || '') && !x.taxId) continue;
    if (x.logos.some(a => logos.some(b => hashDistance(a, b) <= LOGO_NEAR))) {
      const k = x.taxId ? `id:${x.taxId}` : `name:${normName(x.supplier)}`;
      const cur = found.get(k) || { taxId: x.taxId || '', supplier: x.supplier || '', kind: x.kind || '', n: 0 };
      cur.n++; if (!cur.taxId && x.taxId) cur.taxId = x.taxId; found.set(k, cur);
    }
  }
  // the same business under a number and under its name counts once
  const byName = new Map(); for (const v of found.values()) byName.set(v.taxId || normName(v.supplier), v);
  return byName.size === 1 ? [...byName.values()][0] : null;
}

// Files of one business sent by different people (different addresses and names): joined by the business's logo.
// A logo seen next to two different company numbers is a shared badge (חשבונית ירוקה, a card company), not a business: ignored.
// The business's name: one set by hand, then the supplier list, then a name that came with a company number, then the most common.
export function mergeByLogo(list, rules = {}) {
  const mine = new Set(ownerIdsOf(rules));
  list = list.map(x => (mine.has(x.taxId) ? { ...x, taxId: '' } : x));
  list = list.map(x => (x.logos?.length ? { ...x, logos: x.logos.filter(informativeLogo) } : x));
  const withLogo = list.filter(x => x.logos?.length);
  // 1. near-identical fingerprints are one logo
  const hashes = [...new Set(withLogo.flatMap(x => x.logos))], hp = hashes.map((_, i) => i);
  const hf = i => (hp[i] === i ? i : (hp[i] = hf(hp[i])));
  for (let i = 0; i < hashes.length; i++) for (let j = i + 1; j < hashes.length; j++) if (hashDistance(hashes[i], hashes[j]) <= LOGO_NEAR) hp[hf(i)] = hf(j);
  const logoOf = h => hf(hashes.indexOf(h));
  // 2. shared badges
  const ids = {};
  for (const x of withLogo) if (x.taxId) for (const h of x.logos) (ids[logoOf(h)] = ids[logoOf(h)] || new Set()).add(x.taxId);
  const generic = new Set(Object.entries(ids).filter(([, s]) => s.size > 1).map(([k]) => +k));
  // 3. files that share a real logo are one business
  const fp = new Map(withLogo.map(x => [x.id, x.id])), ff = a => (fp.get(a) === a ? a : (fp.set(a, ff(fp.get(a))), fp.get(a)));
  const owner = {};
  const byId = Object.fromEntries(withLogo.map(x => [x.id, x]));
  const clash = (a, b) => { const da = companyDomain(byId[a]?.sender), db = companyDomain(byId[b]?.sender); return da && db && da !== db; };
  for (const x of withLogo) for (const h of x.logos) { const l = logoOf(h); if (generic.has(l)) continue; if (owner[l]) { if (!clash(x.id, owner[l])) fp.set(ff(x.id), ff(owner[l])); } else owner[l] = x.id; }
  const clusters = new Map();
  for (const x of withLogo) { const r = ff(x.id); clusters.set(r, [...(clusters.get(r) || []), x]); }
  const changes = []; let merged = 0;
  for (const items of clusters.values()) {
    const names = new Set(items.map(x => normName(x.supplier)).filter(Boolean)), taxIds = new Set(items.map(x => x.taxId).filter(Boolean));
    if (taxIds.size > 1 || (names.size < 2 && !(taxIds.size === 1 && items.some(x => !x.taxId)))) continue;
    const id = [...taxIds][0] || '';
    const score = {};
    for (const x of items) if (x.supplier && !/@/.test(x.supplier)) score[x.supplier] = (score[x.supplier] || 0) + 1 + (x.manual ? 100 : 0) + (x.taxId ? 10 : 0) + (/[א-ת]/.test(x.supplier) ? 0.1 : 0);
    const name = (id && rules[`id:${id}`]?.name) || Object.entries(score).sort((a, b) => b[1] - a[1])[0]?.[0] || items[0].supplier;
    if (!name) continue;
    merged++;
    for (const x of items) {
      if (x.manual) continue;
      const ch = {}; if (x.supplier !== name) ch.supplier = name; if (id && x.taxId !== id) ch.taxId = id;
      if (Object.keys(ch).length) changes.push({ id: x.id, ...ch });
    }
  }
  return { changes, merged, generic: generic.size };
}

// Recurring bills: a business whose invoices come at a steady pace (monthly, every two months…) is learned from its dates.
// Its next invoice is expected one usual gap after the last; well past that, it is missing.
// dates: 'YYYY-MM-DD'. Copies of one invoice (a forwarded email, a second file) a few days apart count once.
const DAY = 864e5, dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY, dayStr = n => new Date(n * DAY).toISOString().slice(0, 10);
export function cadenceOf(dates) {
  const ds = [...new Set(dates.filter(Boolean))].map(dayNum).sort((a, b) => a - b);
  const one = []; for (const d of ds) if (!one.length || d - one[one.length - 1] > 10) one.push(d);
  if (one.length < 3) return null;
  const gaps = one.slice(1).map((d, i) => d - one[i]).sort((a, b) => a - b), m = gaps[Math.floor(gaps.length / 2)];
  if (m < 20 || m > 100) return null;
  // most gaps near the usual one (a month skipped here and there is fine)
  const near = gaps.filter(g => g >= m * 0.6 && g <= m * 1.5 || Math.abs(g - 2 * m) <= m * 0.3).length;
  if (near < Math.ceil(gaps.length * 0.7)) return null;
  const last = one[one.length - 1], next = last + m;
  return { every: m, label: m <= 40 ? 'חודשית' : m <= 70 ? 'כל חודשיים' : 'רבעונית', count: one.length, last: dayStr(last), next: dayStr(next), late: dayStr(next + Math.max(7, Math.round(m * 0.25))) };
}
// For every business in the list (by its folder name): its pace, and whether its next invoice is missing by `today`.
export function recurringBills(list, today, nameOf = x => x.supplier) {
  const by = {};
  for (const x of list) {
    if (invKindOf(x) !== 'expense' || notInvoice(`${x.subject || ''} ${x.fileName || ''}`)) continue;
    const n = nameOf(x); if (!n || /@|לא ידוע|לא מזוהה/.test(n)) continue;
    (by[n] = by[n] || []).push(x.date);
  }
  return Object.entries(by).map(([name, dates]) => { const c = cadenceOf(dates); return c && { name, ...c, missing: today > c.late }; })
    .filter(Boolean).sort((a, b) => b.missing - a.missing || a.next.localeCompare(b.next));
}
