// The Google Apps Script the owner pastes into script.google.com, inside their own Google account.
// It learns which bills come regularly and emails the owner when one is late.
// It reads Gmail (gmail.readonly: it never changes or deletes an email), finds emails with invoice PDFs, names the business
// by the same rules the app uses, skips files it already sent, and sends each new PDF to the 'invoices-import' function
// with the owner's private key. Once a day; the first run takes everything from January of the chosen year, and continues
// on its own a minute later until it is done. When new invoices came in (or something failed) it emails the owner a summary.

export const GMAIL_QUERY = 'has:attachment filename:pdf (חשבונית OR "חשבונית מס" OR "חשבונית זיכוי" OR קבלה OR חשבון OR "חשבון חשמל" OR "חשבון מים" OR "דרישת תשלום" OR invoice OR receipt OR bill OR ארנונה OR עירייה OR עיריית OR "מועצה מקומית" OR "מועצה אזורית" OR "שובר תשלום" OR שובר OR "תאגיד מים" OR "תאגיד המים" OR "חשבון תקופתי" OR "צריכת מים" OR from:iec.co.il OR from:mei-sharon.co.il OR מסמך OR מסמכים) -subject:"הצעת מחיר" -subject:פרסום -subject:פרסומי -subject:"תעודת משלוח" -subject:"דוח הכנסות"';

// Bills that came without a PDF: only a link to the supplier's site, or a file that was dropped when the email was forwarded.
export const NOFILE_QUERY = 'subject:(חשבונית OR החשבונית OR "פירוט חשבון" OR "החשבון שלך" OR שובר OR ארנונה OR "חשבון מים" OR "חשבון חשמל") -filename:pdf -from:me -category:promotions -subject:"הצעת מחיר"';

// Who the business is, from the email's sender and subject: the same names the app files them under.
// [where to look ('from' or 'subject' or 'any'), pattern, name]. The first that matches wins.
export const SCRIPT_RULES = [
  ['any', 'סלקום (אנרג|energy)|cellcom energy', "סלקום אנרג'י"],
  ['any', 'בזק אנרג|bezeq energy', "בזק אנרג'י"],
  ['any', 'iec\\.co\\.il|חברת החשמל|israel electric', 'חברת החשמל'],
  ['any', 'mei-?sharon|מעיינות השרון', 'מעיינות השרון'],
  ['subject', 'ארנונה|החשבון שלך מ(ה)?(מועצה|עירי)', 'ארנונה'],
  ['any', 'cellcom|סלקום', 'סלקום'],
  ['any', 'partner\\.co\\.il|פרטנר|partner communications|החשבונית החודשית שלך', 'Partner'],
  ['any', 'bezeq|בזק', 'בזק'],
  ['any', 'simicard|סימיקארד', 'הום סימיקארד'],
  ['from', 'amperia\\.co\\.il', 'אמפריה זאב'],
  ['subject', 'אמפריה', 'אמפריה זאב'],
  ['any', 'pango|פנגו', 'Pango'],
  ['any', 'dhl', 'DHL'],
  ['any', 'ksp', 'KSP'],
  ['any', 'dor[_ ]?ga[sz]|דור אלון', 'דור אלון גז'],
  ['subject', 'חידוש המינוי ב-?morning', 'morning (מינוי)'],
  // the owner's own documents from חשבונית ירוקה: income
  ['subject', '^(חשבונית מס|חשבונית זיכוי|קבלה)[^-]*- מור מערכות חשמל', 'מור מערכות חשמל (הכנסות)'],
];
// Documents that are not invoices: never sent (quotes, orders, reports)
export const SCRIPT_SKIP = '^(Fwd: |FW: )?(הצעת מחיר|הזמנה \\d|דוח הכנסות|תעודת משלוח)';

const js = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export const gmailScript = (url, token, fromYear = 2026, siteUrl = '') => `// MOR ELECTRIC: משיכת חשבוניות מה-Gmail למערכת.
// הסקריפט קורא מיילים בלבד: הוא לא מוחק ולא משנה שום מייל. הדבר היחיד שהוא שולח הוא מייל סיכום אליך, כשנכנסו חשבוניות חדשות או כשמשהו נכשל.
const URL_ = '${url}';
const TOKEN_ = '${token}'; // המפתח הפרטי שלך. לא לשתף.
const SITE_ = '${js(siteUrl)}';
// אילו מיילים נחשבים חשבוניות. אפשר להוסיף ספקים, למשל: OR from:bezeq.co.il
const QUERY_ = '${js(GMAIL_QUERY)}';
// מושכים רק מיילים מהתאריך הזה והלאה
const FROM_ = '${fromYear}/01/01';
// שם העסק לפי השולח והנושא: אותם כללים כמו באתר. הראשון שמתאים קובע. אפשר להוסיף שורות.
const RULES_ = [
${SCRIPT_RULES.map(([w, p, n]) => `  ['${w}', /${p}/i, '${js(n)}'],`).join('\n')}
];
// מסמכים שהם לא חשבוניות (הצעות מחיר, הזמנות, דוחות): לא נשלחים
const SKIP_ = /${SCRIPT_SKIP}/i;
// חשבונות שהגיעו בלי קובץ PDF: רק עם קישור, או שהקובץ נשמט בהעברה. עליהם נשלחת התראה, פעם אחת לכל מייל.
const NOFILE_ = '${js(NOFILE_QUERY)}';
// מייל סיכום: true = כשנכנסו חשבוניות חדשות או כשמשהו נכשל. false = אף פעם.
const NOTIFY_ = true;

// מריצים פעם אחת: מתחילים מחדש מ-${fromYear}/01/01, מתזמנים ריצה כל יום ב-20:00 (גוגל מריץ עד רבע שעה לפני או אחרי), ומושכים.
function setup() {
  PropertiesService.getScriptProperties().deleteProperty('ready');
  importInvoices();
}
// ההכנה נעשית לבד בריצה הראשונה של הקוד הזה, גם כשהיא מתחילה מהכפתור במערכת
const READY_ = '20:00 v1';
function prepare_() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('since'); props.deleteProperty('start'); props.deleteProperty('tried'); props.deleteProperty('dead'); props.deleteProperty('linked');
  ScriptApp.newTrigger('importInvoices').timeBased().everyDays(1).atHour(20).nearMinute(0).inTimezone('Asia/Jerusalem').create();
  props.setProperty('ready', READY_);
}

// מתחילים מחדש מהמייל הראשון (למשל אחרי תקלה). קבצים שכבר נשלחו לא נשלחים שוב.
function resetImport() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('since'); props.deleteProperty('start');
  console.log('בוצע איפוס. הריצה הבאה תעבור שוב על כל המיילים מ-' + FROM_ + '.');
}

// שם העסק לפי הכללים, או השם שבשורת השולח
function nameOf_(from, subject) {
  for (const r of RULES_) {
    const where = r[0] === 'from' ? from : r[0] === 'subject' ? subject : from + ' ' + subject;
    if (r[1].test(where)) return r[2];
  }
  if (/rivhit/i.test(from) && subject.indexOf(' - ') > 0) return subject.split(' - ')[0].trim(); // ריווחית: שם העסק בנושא
  if (from.indexOf('<') < 0) return '';
  return from.split('<')[0].replace(/\\\\/g, '').replace(/^[\\s"*]+|[\\s"*]+$/g, '').replace(/"+/g, '"');
}

// טביעת אצבע של כל קובץ שכבר נשלח, כדי שאותו קובץ שהגיע בשני מיילים (למשל מועבר) לא ייכנס פעמיים
function seen_() {
  const props = PropertiesService.getScriptProperties(), all = props.getProperties(), set = {};
  Object.keys(all).filter(k => k.indexOf('seen') === 0).forEach(k => all[k].split(',').forEach(h => { if (h) set[h] = 1; }));
  return set;
}
function saveSeen_(set) {
  const props = PropertiesService.getScriptProperties(), keys = Object.keys(set);
  Object.keys(props.getProperties()).filter(k => k.indexOf('seen') === 0).forEach(k => props.deleteProperty(k));
  for (let i = 0; i * 450 < keys.length; i++) props.setProperty('seen' + i, keys.slice(i * 450, (i + 1) * 450).join(','));
}
function print_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('').slice(0, 16);
}

// חשבוניות קבועות: התאריכים של כל עסק נשמרים, ומהם לומדים כל כמה זמן מגיעה ממנו חשבונית.
// כשחשבונית קבועה מאחרת, נשלח אליך מייל אחד עליה (לא כל יום).
function rec_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('rec') || '{}'); } catch (e) { return {}; } }
function addRec_(rec, name, date) {
  if (!name || /@|הכנסות|לא ידוע/.test(name)) return;
  const d = Utilities.formatDate(date, 'Asia/Jerusalem', 'yyyy-MM-dd'), l = rec[name] = rec[name] || [];
  if (l.indexOf(d) < 0) { l.push(d); l.sort(); if (l.length > 14) l.splice(0, l.length - 14); }
}
function saveRec_(rec) {
  let names = Object.keys(rec).sort((a, b) => rec[b][rec[b].length - 1].localeCompare(rec[a][rec[a].length - 1]));
  let txt = JSON.stringify(rec);
  while (txt.length > 8500 && names.length) { delete rec[names.pop()]; txt = JSON.stringify(rec); }
  PropertiesService.getScriptProperties().setProperty('rec', txt);
}
function cadence_(dates) {
  const DAY = 864e5, num = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY, str = n => new Date(n * DAY).toISOString().slice(0, 10);
  const ds = dates.map(num).sort((a, b) => a - b), one = [];
  ds.forEach(d => { if (!one.length || d - one[one.length - 1] > 10) one.push(d); });
  if (one.length < 3) return null;
  const gaps = one.slice(1).map((d, i) => d - one[i]).sort((a, b) => a - b), m = gaps[Math.floor(gaps.length / 2)];
  if (m < 20 || m > 100) return null;
  const near = gaps.filter(g => (g >= m * 0.6 && g <= m * 1.5) || Math.abs(g - 2 * m) <= m * 0.3).length;
  if (near < Math.ceil(gaps.length * 0.7)) return null;
  const last = one[one.length - 1];
  return { every: m, last: str(last), next: str(last + m), late: str(last + m + Math.max(7, Math.round(m * 0.25))) };
}
// מה חסר היום, ועל מה עוד לא נשלחה התראה
function missing_(rec) {
  const props = PropertiesService.getScriptProperties();
  let told = {}; try { told = JSON.parse(props.getProperty('told') || '{}'); } catch (e) {}
  const today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd'), out = [];
  Object.keys(rec).forEach(name => {
    const c = cadence_(rec[name]);
    if (c && today > c.late && told[name] !== c.next) { out.push([name, c]); told[name] = c.next; }
  });
  props.setProperty('told', JSON.stringify(told));
  return out;
}
// בדיקה: אילו חשבוניות קבועות הסקריפט מכיר, ומתי הבאה של כל אחת. לא משנה כלום.
function checkRecurring() {
  const rec = rec_(), today = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
  Object.keys(rec).forEach(name => {
    const c = cadence_(rec[name]);
    console.log(name + ': ' + (c ? 'כל ' + c.every + ' ימים · אחרונה ' + c.last + ' · הבאה ' + c.next + (today > c.late ? ' · ⚠️ חסרה' : '') : 'לא קבועה (' + rec[name].length + ' חשבוניות)'));
  });
}

// הורדת חשבוניות מקישור. פותחים רק את הקישור לחשבונית עצמה, ורק אצל הספקים שברשימה: אף פעם לא קישור הסרה, תשלום או אתר אחר.
// ספק שמבקש קוד, ת.ז. או כניסה: החשבון נשאר בלשונית "לטיפול". אפשר להוסיף שורות.
const LINKS_ = [
  /https:\\/\\/api\\.morning\\.co\\/communication\\/t\\/[\\w-]+\\.0\\.[\\w-]+/i,
  /https:\\/\\/www\\.greeninvoice\\.co\\.il\\/api\\/v1\\/documents\\/download\\?d=[\\w%.~+=-]+/i,
  /https:\\/\\/(?:www\\.)?invoice-one\\.com\\/ViewerNew\\/pages\\/Y_GreeViewer_document\\/\\w+/i,
  /https?:\\/\\/clm\\.co\\.il\\/L\\/\\?[\\w&=;-]+/i,
  /https:\\/\\/api\\.rivhit\\.co\\.il\\/pdf\\/FileService\\.svc\\/GetDocument\\/[\\w\\/-]+/i,
  /https:\\/\\/sms\\.mishloha\\.co\\.il\\/InvoicePDF\\/[\\w-]+/i,
  /https:\\/\\/formit\\.strauss-water\\.com(?::443)?\\/formit\\/ActiveDocument\\/FormMonitor\\?env_name=flex_linkp;GUID=[\\w-]+/i,
  /https:\\/\\/mast\\.co\\.il\\/bill-viewer\\/[\\w%.~+=-]+/i,
];
function linkOf_(m) {
  // קישור שעטוף בכתובת מעקב (https:%2F%2F...) נקרא מתוכה
  const s = ((m.getBody() || '') + '\\n' + (m.getPlainBody() || '')).replace(/&amp;/g, '&').replace(/https:%2F%2F[^\\/"'\\s<>]+/gi, x => { try { return decodeURIComponent(x); } catch (e) { return x; } });
  for (const r of LINKS_) { const f = s.match(r); if (f) return f[0]; }
  return '';
}
// הקישור שייפתח מהלשונית "לטיפול": החשבונית עצמה, ואם הספק לא ברשימה, הכפתור במייל שכתוב עליו חשבונית, צפייה או הורדה
function pageOf_(m) {
  const known = linkOf_(m); if (known) return known;
  const re = /<a\\b[^>]*href=["'](https?:[^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>/gi, s = m.getBody() || '';
  for (let k; (k = re.exec(s));) {
    const text = k[2].replace(/<[^>]*>/g, ' ');
    if (/חשבונית|חשבון|שובר|לצפי|להורדה|הורדת|invoice/i.test(text) && !/הסר|תנאי|פרטיות|unsubscribe/i.test(text)) return k[1].replace(/&amp;/g, '&');
  }
  return '';
}
function host_(u) { return ((u.match(/^https?:\\/\\/([^\\/?#:]+)/i) || [])[1] || '').toLowerCase(); }
function site_(u) { const p = host_(u).split('.'); return p.slice(/^(co|org|gov|net|muni)$/.test(p[p.length - 2]) ? -3 : -2).join('.'); }
function abs_(u, base) {
  if (/^https?:\\/\\//i.test(u)) return u;
  const root = (base.match(/^https?:\\/\\/[^\\/?#]+/i) || [''])[0];
  if (u.indexOf('//') === 0) return base.split(':')[0] + ':' + u;
  if (u[0] === '/') return root + u;
  const dir = base.split(/[?#]/)[0].slice(root.length).split('/').slice(1, -1);
  while (/^\\.{1,2}\\//.test(u)) { if (u[1] === '.') dir.pop(); u = u.slice(u.indexOf('/') + 1); }
  return root + '/' + dir.concat(u).join('/');
}
function isPdf_(b) { return b.length > 100 && b[0] === 37 && b[1] === 80 && b[2] === 68 && b[3] === 70 && b[4] === 45; }
// אתרים שהדף שלהם טוען את החשבונית בנפרד: אותן בקשות שהדף עצמו שולח, לפי הקישור שבמייל בלבד
function special_(url) {
  const json = u => { const res = UrlFetchApp.fetch(u, { muteHttpExceptions: true, headers: { 'Content-Type': 'application/json' } }); if (res.getResponseCode() !== 200) throw new Error('האתר החזיר שגיאה ' + res.getResponseCode()); return JSON.parse(res.getContentText().replace(/^\\uFEFF/, '')); };
  let k = url.match(/^https:\\/\\/mast\\.co\\.il\\/bill-viewer\\/(.+)$/i);
  if (k) { // מים וארנונה: רשימת השוברים, ואז קובץ לכל שובר
    const api = 'https://api.mast.co.il/mast/api/', list = json(api + 'Stubs/GetStubsByGuidForPresentingStubs?guid=' + encodeURIComponent(decodeURIComponent(k[1]))).stubExtentionList || [];
    return list.slice(0, 6).filter(x => x.guidId).map(x => UrlFetchApp.fetch(api + 'stubs/GetPdfFileByStubGuidIdForBillViewer?guidId=' + encodeURIComponent(x.guidId), { muteHttpExceptions: true }).getContent());
  }
  k = url.match(/^https:\\/\\/(?:www\\.)?invoice-one\\.com\\/ViewerNew\\/pages\\/Y_GreeViewer_document\\/(\\w+)/i);
  if (k) return [Utilities.base64Decode((json('https://invoice-one.com/viewernew/api/GreeViewer/Document/GetPDF?DocumentID=' + k[1]).Entity || {}).ArrData || '')];
  return null;
}
// מחזיר { files } או { why }. soft: תקלה זמנית באתר, שווה לנסות שוב בימים הבאים. עוקב אחרי הפניות, ומדף צפייה עובר לקובץ ה-PDF שמופיע בו, באותו אתר בלבד.
function getPdf_(start) {
  try {
    const files = special_(start), good = (files || []).filter(isPdf_);
    if (files) return good.length && good.length === files.length ? { files: good } : { why: 'האתר לא החזיר קובץ' };
  } catch (e) { return { why: String(e.message).split('http')[0].slice(0, 90), soft: true }; }
  const jar = {}, queue = [[start, 0]], done = {};
  let why = 'לא נמצא קובץ בדף', info = '', soft = false;
  for (let n = 0; queue.length && n < 10; n++) {
    const [url, depth, form] = queue.shift();
    if (done[url + !!form]) continue; done[url + !!form] = 1; soft = false;
    let res;
    try { res = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true, followRedirects: false, headers: jar[host_(url)] ? { Cookie: jar[host_(url)] } : {} }, form ? { method: 'post', payload: form } : {})); }
    catch (e) { why = 'האתר לא ענה'; soft = true; info += '\\n   ' + host_(url) + ': ' + String(e.message).split('http')[0].slice(0, 90); continue; }
    const code = res.getResponseCode(), h = res.getAllHeaders(), get = k => { const f = Object.keys(h).filter(x => x.toLowerCase() === k)[0]; return f ? h[f] : ''; };
    const set = [].concat(get('set-cookie') || []).map(c => String(c).split(';')[0]);
    if (set.length) jar[host_(url)] = [jar[host_(url)]].concat(set).filter(String).filter(Boolean).join('; ');
    if (code >= 300 && code < 400 && get('location')) { queue.unshift([abs_(String(get('location')).replace(/ /g, '%20'), url), depth]); continue; }
    if (code === 401 || code === 403) { why = 'האתר דורש כניסה'; continue; }
    if (code !== 200) { why = 'האתר החזיר שגיאה ' + code; soft = code >= 500; continue; }
    const bytes = res.getContent();
    if (isPdf_(bytes)) return { files: [bytes] };
    const html = res.getContentText();
    // לבדיקה בלבד: מה יש בדף, בלי המפתחות שבכתובות
    info += '\\n   ' + host_(url) + ' · ' + String(get('content-type')).split(';')[0] + ' · ' + html.length + ' תווים · ' + ((html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '').trim().slice(0, 60) + ' · '
      + (html.match(/(?:src|href|action)=["'][^"']+|["'][^"'\\s<>]*\\/api\\/[^"'\\s<>]*/gi) || []).filter(x => !/\\.(css|png|svg|jpg|ico|woff2?)/i.test(x)).slice(0, 12).map(x => x.replace(/[?#].*$/, '').replace(/[\\w%+=-]{25,}/g, '…')).join(' , ');
    const inside = (html.match(/JVBERi0[A-Za-z0-9+\\/=]{200,}/) || [])[0];
    if (inside) { try { const b = Utilities.base64Decode(inside); if (isPdf_(b)) return { files: [b] }; } catch (e) {} }
    if (/captcha/i.test(html)) { why = 'האתר מבקש אימות אנושי'; continue; }
    if (/type=["']?password|קוד חד.פעמי|ארבע ספרות|תעודת זהות/i.test(html)) why = 'האתר מבקש פרטים מזהים';
    if (depth > 1) continue;
    // דף ששולח את עצמו הלאה: רק טופס עם שדות נסתרים, באותו אתר
    if (/<body[^>]*onload=[^>]*submit\\(/i.test(html)) {
      const act = (html.match(/<form[^>]*action=["']([^"']+)/i) || [])[1], fields = html.match(/<input[^>]*>/gi) || [], data = {};
      if (act && fields.length && fields.every(x => /type=["']hidden/i.test(x)) && site_(abs_(act, url)) === site_(url)) {
        fields.forEach(x => { data[(x.match(/name=["']([^"']*)/i) || [])[1] || ''] = (x.match(/value=["']([^"']*)/i) || [])[1] || ''; });
        queue.push([abs_(act, url), depth + 1, data]); continue;
      }
    }
    const seen = {};
    (html.replace(/&amp;/g, '&').replace(/\\\\\\//g, '/').match(/["'][^"'<>\\s]{4,1500}["']/g) || []).map(x => x.slice(1, -1))
      .filter(x => /\\.pdf(\\?|#|$)|\\/pdf\\/|getpdf|pdf=|InvoicePDF|DownloadDoc/i.test(x) && !/\\.(js|css|png|svg|jpg|ico)(\\?|$)|unsubscribe|adobe/i.test(x))
      .map(x => abs_(x, url)).filter(x => site_(x) === site_(url) && !seen[x] && (seen[x] = 1)).slice(0, 3).forEach(x => queue.push([x, depth + 1]));
  }
  return { why: why, info: info, soft: soft };
}
// בדיקה: פותח קישור אחד לכל ספק וכותב ביומן אם הקובץ ירד. לא שולח ולא שומר כלום.
function checkLinks() {
  const by = {};
  noFile_(Date.now() + 3 * 60 * 1000, true).forEach(x => { if (x.url && !by[host_(x.url)]) by[host_(x.url)] = x; });
  Object.keys(by).forEach(h => { const r = getPdf_(by[h].url); console.log((r.files ? '✓ ' : '✗ ') + by[h].name + ' (' + h + '): ' + (r.files ? 'הקובץ ירד, ' + Math.round(r.files[0].length / 1024) + 'KB' : r.why + (r.info || ''))); });
}

// חשבונות שהגיעו בלי קובץ PDF ועוד לא נשלחה עליהם התראה. רק קורא: לא פותח קישורים ולא משנה כלום.
function told_(k) { return (PropertiesService.getScriptProperties().getProperty(k || 'nofile') || '').split(',').filter(String); }
function tell_(k, l) { PropertiesService.getScriptProperties().setProperty(k, told_(k).concat(l.map(x => x.id)).slice(-500).join(',')); }
// הרשימה עוברת למערכת: חשבוניות > לטיפול. רק שם העסק, תאריך, נושא, קישור למייל וקישור לחשבונית.
function sendBills_(l) {
  const res = UrlFetchApp.fetch(URL_, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ token: TOKEN_, bills: l.map(x => ({ id: x.id, date: x.day, name: x.name, subject: x.subject, lost: x.lost, file: x.file, link: x.link, url: x.page })) }) });
  let b = {}; try { b = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
  if (b.bills >= 0) { const fresh = l.filter(x => !x.inApp); tell_('billsent', fresh); if (fresh.length) console.log('עברו למערכת, ללשונית "לטיפול": ' + fresh.length); return b.closed; }
  console.log('הרשימה של החשבונות בלי קובץ לא עברה למערכת: צריך לעדכן את הפונקציה invoices-import ב-Supabase. הריצה הבאה תנסה שוב.');
}
function noFile_(until, all) {
  // מדלגים רק על מייל שנשלחה עליו התראה, עבר למערכת, ואין עוד מה לנסות להוריד ממנו
  const told = {}, out = [], inApp = {}, mailed = {}, linked = {}, tries = {};
  told_('linked').forEach(id => { linked[id] = 1; }); told_('tried').forEach(id => { tries[id] = (tries[id] || 0) + 1; }); told_('dead').forEach(id => { tries[id] = 9; });
  told_('billsent').forEach(id => { inApp[id] = 1; }); told_().forEach(id => { mailed[id] = 1; if (!all && inApp[id] && (linked[id] || tries[id] >= 9)) told[id] = 1; });
  for (let at = 0; at < 300; at += 50) {
    const threads = GmailApp.search(NOFILE_ + ' after:' + FROM_, at, 50);
    for (const t of threads) for (const m of t.getMessages()) {
      if (Date.now() > until) { out.cut = true; return out; } // מה שנשאר ייבדק בריצה הבאה
      const subject = m.getSubject() || '', id = m.getId();
      if (told[id] || SKIP_.test(subject) || /החשבון שלך (באתר|נוצר)|חובת הפקת|חשבוניות חסרות|^MOR ELECTRIC/.test(subject)) continue;
      if (!/חשבונית|פירוט חשבון|החשבון שלך|שובר|ארנונה|חשבון (מים|חשמל)/.test(subject)) continue;
      if (m.getAttachments({ includeInlineImages: false }).some(a => /pdf/i.test(a.getContentType()) || /\\.pdf$/i.test(a.getName()))) continue;
      const body = m.getPlainBody() || '';
      // מייל שהועבר: מי שלח אותו במקור
      const orig = (body.match(/^[\\s>*]*(?:From|מאת):[\\s*]*(.+)$/m) || [])[1] || '', from = orig || m.getFrom();
      const name = nameOf_(from, subject) || from;
      if (/הכנסות/.test(name)) continue;
      // העברה מהאייפון בלי הקובץ משאירה רק את השם שלו: <invoice.pdf>
      const file = (body.match(/<([^<>\\n]+\\.pdf)>/i) || [])[1] || '';
      if (file && GmailApp.search('has:attachment filename:"' + file.replace(/"/g, '') + '"', 0, 1).length) continue; // הקובץ הגיע במייל אחר
      const url = file ? '' : linkOf_(m);
      if (!file && !url && !/https?:/.test(body)) continue;
      out.push({ id: id, url: url, page: file ? '' : pageOf_(m), done: !!linked[id], tryIt: !!url && !linked[id] && !(tries[id] >= 9), tries: tries[id] || 0, from: from, at: m.getDate().toISOString(), when: m.getDate(), mailed: !!mailed[id], inApp: !!inApp[id], file: file, day: Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'yyyy-MM-dd'), date: Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'dd/MM/yyyy'), name: name, subject: subject.replace(/^((Fwd|FW|RE): ?)+/i, ''), lost: !!file, link: t.getPermalink() });
    }
    if (threads.length < 50) break;
  }
  return out;
}
// בדיקה: כל החשבונות שהגיעו בלי קובץ מ-FROM_. לא שולח מייל ולא משנה כלום.
function checkNoFile() {
  const l = noFile_(Date.now() + 5 * 60 * 1000, true);
  console.log('חשבונות בלי קובץ מ-' + FROM_ + ': ' + l.length);
  l.forEach(x => console.log(x.date + ' · ' + x.name + ' · ' + (x.lost ? 'הקובץ נשמט בהעברה' : 'רק קישור') + ' · ' + x.subject));
}

// ממשיך לבד בעוד דקה כשיש עוד מיילים (Google עוצר כל ריצה אחרי 6 דקות)
function continueImport() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'continueImport').forEach(t => ScriptApp.deleteTrigger(t));
  importInvoices();
}

// כפתור "משיכת חשבוניות עכשיו" במערכת. עובד אחרי Deploy ← New deployment ← Web app, ורק עם המפתח הפרטי שלך.
function doPost(e) {
  let q = {}; try { q = JSON.parse(e.postData.contents); } catch (x) {}
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  if (!TOKEN_ || q.key !== TOKEN_) return out({ error: 'key' });
  if (q.run) { const r = importInvoices(); return out(r || { busy: true }); }
  let last = {}; try { last = JSON.parse(PropertiesService.getScriptProperties().getProperty('last') || '{}'); } catch (x) {}
  const lock = LockService.getScriptLock(), free = lock.tryLock(0);
  if (free) lock.releaseLock();
  return out(Object.assign({ ok: true }, last, { busy: !free }));
}

// ריצה אחת בכל רגע: לחיצה על הכפתור בזמן הריצה של 20:00 לא מכניסה שום חשבונית פעמיים
function importInvoices() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(500)) { console.log('כבר יש ריצה שעובדת עכשיו'); return null; }
  try {
    if (PropertiesService.getScriptProperties().getProperty('ready') !== READY_) prepare_();
    const r = importAll_();
    PropertiesService.getScriptProperties().setProperty('last', JSON.stringify(r));
    return r;
  } finally { lock.releaseLock(); }
}

function importAll_() {
  const props = PropertiesService.getScriptProperties();
  const since = props.getProperty('since');
  let start = Number(props.getProperty('start') || 0);
  const q = QUERY_ + ' after:' + (since || FROM_);
  const began = Date.now(), seen = seen_(), fresh = [], rec = rec_();
  let saved = 0, dup = 0, skipped = 0, failed = 0, stop = '', more = false;
  try {
    while (true) {
      if (Date.now() - began > 4.5 * 60 * 1000) { more = true; break; }
      const threads = GmailApp.search(q, start, 20);
      if (!threads.length) {
        props.setProperty('since', Utilities.formatDate(new Date(Date.now() - 3 * 864e5), 'UTC', 'yyyy/MM/dd'));
        props.deleteProperty('start');
        break;
      }
      threads.forEach(t => t.getMessages().forEach(m => {
        const from = m.getFrom(), subject = m.getSubject() || '';
        if (SKIP_.test(subject)) { skipped++; return; }
        m.getAttachments({ includeInlineImages: false }).forEach((a, i) => {
          if (!/pdf/i.test(a.getContentType()) && !/\\.pdf$/i.test(a.getName())) return;
          const bytes = a.getBytes(), fp = print_(bytes);
          if (seen[fp]) { dup++; return; }
          const name = nameOf_(from, subject);
          const res = UrlFetchApp.fetch(URL_, {
            method: 'post', contentType: 'application/json', muteHttpExceptions: true,
            payload: JSON.stringify({
              token: TOKEN_, messageId: m.getId(), index: i, from: from, fromName: name,
              subject: subject, date: m.getDate().toISOString(), fileName: a.getName(),
              data: Utilities.base64Encode(bytes),
            }),
          });
          let b = {}; try { b = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
          const code = res.getResponseCode();
          if (b.saved) { saved++; seen[fp] = 1; addRec_(rec, name, m.getDate()); fresh.push([Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'dd/MM/yyyy'), name || from, a.getName()]); }
          else if (b.duplicate) { dup++; seen[fp] = 1; addRec_(rec, name, m.getDate()); }
          else if (b.skipped) { dup++; seen[fp] = 1; }
          else if (code === 404 || code === 401 || code === 403 || code >= 500) throw new Error('STOP ' + code + ' ' + res.getContentText());
          else { failed++; console.log(code + ' ' + res.getContentText()); }
        });
      }));
      start += threads.length;
      props.setProperty('start', String(start));
    }
  } catch (e) {
    // גם בתקלה אחרת ממשיכים לשמירת רשימת הקבצים שנשלחו, כדי ששום חשבונית לא תיכנס פעמיים
    const c = String(e.message).startsWith('STOP') ? e.message.slice(5, 8) : '';
    stop = !c ? 'הריצה נעצרה באמצע (' + String(e.message).slice(0, 120) + '). הריצה הבאה תמשיך מאותו מקום.' : c === '404' ? 'הפונקציה invoices-import לא נמצאה ב-Supabase: צריך להעלות אותה, בדיוק בשם הזה.'
      : c === '401' ? 'צריך לכבות את Verify JWT בהגדרות של הפונקציה invoices-import ב-Supabase.'
      : c === '403' ? 'המפתח בסקריפט לא מוכר. מעתיקים שוב את הקוד מהמערכת.' : 'המערכת לא ענתה (' + c + '). בדקו את הפונקציה invoices-import ב-Supabase.';
    console.log(!c ? stop : 'המערכת לא קיבלה את הקבצים (' + e.message.slice(5, 120) + '). שום מייל לא סומן כטופל, והריצה הבאה תנסה שוב. ' + stop);
  }
  saveSeen_(seen); saveRec_(rec);
  // חשבונות בלי קובץ: עוברים ללשונית "לטיפול", ומי שיש לו קישור לחשבונית יורד לבד ונכנס למערכת
  let bare = [], rest = more;
  if (!more && !stop) try {
    const found = noFile_(began + 4 * 60 * 1000), closed = {}, down = {};
    let later = !!found.cut;
    const handled = found.length ? sendBills_(found.slice(0, 200)) : [];
    (handled || []).forEach(id => { closed[id] = 1; });
    if (!handled) console.log('הורדה מקישורים תתחיל אחרי עדכון הפונקציה invoices-import ב-Supabase.');
    // קודם מה שעוד לא נוסה, ואתר שלא עונה נבדק פעם אחת בריצה: כך הוא לא מעכב את כל השאר
    else for (const x of found.slice().sort((a, b) => a.tries - b.tries)) {
      if (closed[x.id] || !x.tryIt) { x.over = 1; continue; } // כבר טופל במערכת, או שאין קישור לחשבונית
      if (Date.now() - began > 5 * 60 * 1000) { later = true; x.wait = 1; continue; }
      if (down[host_(x.url)]) { x.why = down[host_(x.url)]; continue; }
      const got = getPdf_(x.url);
      if (!got.files) { x.why = got.why; if (got.why === 'האתר לא ענה') down[host_(x.url)] = got.why; tell_(got.soft ? 'tried' : 'dead', [x]); // תקלה זמנית: מנסים עד 9 פעמים. אחרת לא מנסים שוב
        console.log('✗ ' + x.date + ' ' + x.name + ': ' + got.why); continue; }
      let bad = '';
      for (let i = 0; i < got.files.length && !bad; i++) {
        const bytes = got.files[i], fp = print_(bytes);
        const res = UrlFetchApp.fetch(URL_, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({
          token: TOKEN_, messageId: x.id, index: 90 + i, from: x.from, fromName: x.name, subject: x.subject, date: x.at, kind: 'expense', known: !!seen[fp],
          fileName: x.subject.replace(/[^\\wא-ת -]+/g, ' ').trim().slice(0, 80) + (i ? ' ' + (i + 1) : '') + '.pdf', data: seen[fp] ? '' : Utilities.base64Encode(bytes) }) });
        let b = {}; try { b = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
        if (!b.saved && !b.duplicate) { bad = res.getResponseCode() + ' ' + res.getContentText().slice(0, 120); break; }
        seen[fp] = 1; addRec_(rec, x.name, x.when);
        if (b.saved) { saved++; fresh.push([x.date, x.name, 'ירד מהקישור במייל']); } else dup++;
      }
      if (bad) { x.why = 'המערכת לא קיבלה את הקובץ'; tell_('tried', [x]); console.log(bad); }
      else { x.got = 1; tell_('linked', [x]); }
    }
    if (handled) { tell_('linked', found.filter(x => x.over && !x.done)); tell_('nofile', found.filter(x => (x.got || closed[x.id]) && !x.mailed)); } // ירד או טופל: אין על מה להתריע
    bare = found.filter(x => !x.mailed && !x.got && !x.wait && !closed[x.id]);
    if (later) { rest = true; ScriptApp.newTrigger('continueImport').timeBased().after(60 * 1000).create(); console.log('יש עוד קישורים: ממשיך לבד בעוד דקה'); }
    saveSeen_(seen); saveRec_(rec);
  } catch (e) { console.log('הטיפול בחשבונות בלי קובץ לא הושלם: ' + e.message); }
  if (more) ScriptApp.newTrigger('continueImport').timeBased().after(60 * 1000).create();
  // רק אחרי שעבר על כל המיילים: אילו חשבוניות קבועות לא הגיעו
  const late = more || stop ? [] : missing_(rec);
  late.forEach(x => console.log('⚠️ חסרה חשבונית של ' + x[0] + ': הבאה הייתה צפויה ב-' + x[1].next));
  if (bare.length) console.log('חשבונות שהגיעו בלי קובץ: ' + bare.length);
  console.log('חשבוניות חדשות: ' + saved + ' · כבר היו במערכת: ' + dup + (skipped ? ' · לא חשבוניות (הצעות מחיר, הזמנות): ' + skipped : '') + (failed ? ' · נכשלו: ' + failed : '') + (more ? ' · יש עוד מיילים: ממשיך לבד בעוד דקה' : ' · סיים'));
  if (NOTIFY_ && (saved || failed || stop || late.length || bare.length) && notify_(fresh, failed, stop, more, late, bare) && bare.length)
    tell_('nofile', bare);
  return { saved: saved, failed: failed, stop: stop, more: rest, at: new Date().toISOString() };
}

// מייל סיכום אליך בלבד
function notify_(fresh, failed, stop, more, late, bare) {
  late = late || []; bare = bare || [];
  const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  let me = '';
  try { me = Session.getEffectiveUser().getEmail(); } catch (e) {
    console.log('⚠️ החשבוניות נכנסו, אבל מייל הסיכום לא נשלח: חסרות הרשאות. באתר לוחצים "העתקת ההגדרות", מדביקים במקום כל התוכן של appsscript.json, שומרים ומריצים שוב setup.');
    return false;
  }
  if (!me) return false;
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const rows = fresh.slice(0, 60).map(r => '<tr><td>' + esc(r[0]) + '</td><td><b>' + esc(r[1]) + '</b></td><td>' + esc(r[2]) + '</td></tr>').join('');
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif">'
    + (fresh.length ? '<p>נכנסו <b>' + fresh.length + '</b> חשבוניות חדשות למערכת:</p><table cellpadding="4" style="border-collapse:collapse">' + rows + '</table>' + (fresh.length > 60 ? '<p>ועוד ' + (fresh.length - 60) + '…</p>' : '') : '')
    + late.map(x => '<p>⚠️ <b>לא הגיעה חשבונית של ' + esc(x[0]) + '</b>. היא מגיעה בערך כל ' + x[1].every + ' ימים, האחרונה הגיעה ב-' + dmy(x[1].last) + ' והבאה הייתה צפויה בסביבות ' + dmy(x[1].next) + '. כדאי לבדוק באתר של ' + esc(x[0]) + ' או בתיבת הדואר.</p>').join('')
    + (bare.length ? '<p>📎 <b>' + bare.length + '</b> חשבונות הגיעו בלי קובץ, ולכן לא נכנסו למערכת. פותחים את המייל, שומרים את החשבונית כ-PDF ומעלים במערכת, בחשבוניות, בלשונית "לטיפול". אם הקובץ נשמט, אפשר להעביר את המייל שוב עם הקובץ.</p><table cellpadding="4" style="border-collapse:collapse">'
      + bare.slice(0, 100).map(x => '<tr><td>' + esc(x.date) + '</td><td><b>' + esc(x.name) + '</b><br>' + esc(x.subject) + '</td><td>' + (x.lost ? 'הקובץ נשמט בהעברה' : x.why ? 'רק קישור: ' + esc(x.why) : 'רק קישור') + '</td><td><a href="' + esc(x.link) + '">פתיחת המייל</a></td></tr>').join('') + '</table>' + (bare.length > 100 ? '<p>ועוד ' + (bare.length - 100) + '…</p>' : '') : '')
    + (failed ? '<p>⚠️ ' + failed + ' קבצים לא נכנסו. הפרטים ביומן הביצוע של הסקריפט.</p>' : '')
    + (stop ? '<p>⚠️ ' + esc(stop) + '</p>' : '')
    + (more ? '<p>יש עוד מיילים ישנים: הסקריפט ממשיך לבד.</p>' : '')
    + (SITE_ ? '<p><a href="' + SITE_ + '#/invoices">פתיחת החשבוניות במערכת</a> · כדאי להריץ שם 🔎 מיון חכם.</p>' : '')
    + '</div>';
  MailApp.sendEmail({ to: me, subject: stop ? 'MOR ELECTRIC: משיכת החשבוניות נעצרה' : late.length && !fresh.length ? 'MOR ELECTRIC: חסרה חשבונית של ' + late.map(x => x[0]).join(', ') : 'MOR ELECTRIC: ' + fresh.length + ' חשבוניות חדשות' + (late.length ? ' · חסרה חשבונית של ' + late.map(x => x[0]).join(', ') : '') + (bare.length ? ' · ' + bare.length + ' חשבונות בלי קובץ' : ''), htmlBody: html, name: 'MOR ELECTRIC' });
  return true;
}

// בדיקה: אילו מיילים של ארנונה ומים יש בתיבה מ-FROM_, האם יש בהם PDF, ואם לא, האם יש בהם קישור. לא משנה כלום.
function findBills() {
  const q = '(ארנונה OR עירייה OR עיריית OR מועצה OR "שובר תשלום" OR "חשבון מים" OR "תאגיד מים" OR "תאגיד המים" OR "צריכת מים" OR מים) after:' + FROM_;
  const threads = GmailApp.search(q, 0, 60), seen = seen_();
  console.log('נמצאו ' + threads.length + (threads.length === 60 ? '+' : '') + ' שיחות של ארנונה / מים / עירייה מ-' + FROM_ + ':');
  threads.forEach(function (t) { t.getMessages().forEach(function (m) {
    const all = m.getAttachments({ includeInlineImages: false });
    const pdf = all.filter(function (a) { return /pdf/i.test(a.getContentType()) || /\\.pdf$/i.test(a.getName()); });
    const link = /https?:\\/\\/[^\\s"'<>]+/.exec(m.getBody() || '');
    console.log(Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'dd.MM.yy') + ' · ' + m.getFrom().replace(/<.*>/, '').trim() + ' · ' + m.getSubject()
      + ' · ' + (pdf.length ? 'PDF: ' + pdf.map(function (a) { return a.getName(); }).join(', ') + (seen[print_(pdf[0].getBytes())] ? ' (כבר במערכת)' : ' (לא במערכת)')
        : all.length ? 'קבצים אחרים: ' + all.map(function (a) { return a.getName(); }).join(', ') : link ? 'בלי קובץ, רק קישור: ' + link[0].slice(0, 60) : 'בלי קובץ'));
  }); });
}

// בדיקה: כמה מיילים עם PDF יש, כמה מתאימים לחיפוש, ומה כבר שמור במערכת. לא משנה כלום.
function checkGmail() {
  const props = PropertiesService.getScriptProperties();
  console.log('מושכים מ-' + FROM_ + ' · התקדמות: ' + (props.getProperty('start') || 0) + ' שיחות' + (props.getProperty('since') ? ' · סיים סבב, ממשיך מ-' + props.getProperty('since') : '') + ' · קבצים שכבר נשלחו: ' + Object.keys(seen_()).length);
  [['מתאימים לחיפוש (חשבוניות)', QUERY_], ['כל המיילים עם PDF', 'has:attachment filename:pdf']].forEach(function (x) {
    const threads = GmailApp.search(x[1] + ' after:' + FROM_, 0, 200);
    const months = {}; let pdfs = 0;
    threads.forEach(function (t) { t.getMessages().forEach(function (m) {
      const n = m.getAttachments().filter(function (a) { return /pdf/i.test(a.getContentType()) || /\\.pdf$/i.test(a.getName()); }).length;
      if (!n) return; pdfs += n;
      const k = Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'yyyy-MM'); months[k] = (months[k] || 0) + n;
    }); });
    console.log(x[0] + ': ' + threads.length + (threads.length === 200 ? '+' : '') + ' שיחות, ' + pdfs + ' קבצי PDF · לפי חודש: ' + JSON.stringify(months));
  });
  const res = UrlFetchApp.fetch(URL_, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ token: TOKEN_, ping: true }) });
  let b = {}; try { b = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
  if (b.ok) console.log('המערכת עונה ✓ · שמורים בה ' + b.total + ' קבצים · לפי שנת החשבונית: ' + JSON.stringify(b.byYear));
  else console.log('המערכת ענתה ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 150) + (res.getResponseCode() === 400 ? ' (כנראה שהפונקציה ב-Supabase עוד בגרסה הישנה: מעלים את הקוד החדש שלה)' : ''));
}
`;

// Reading Gmail, calling the system, running on a schedule, and sending the summary email to the owner.
export const gmailManifest = `{
  "timeZone": "Asia/Jerusalem",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "oauthScopes": [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/script.send_mail",
    "https://www.googleapis.com/auth/userinfo.email"
  ],
  "webapp": { "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" }
}`;
