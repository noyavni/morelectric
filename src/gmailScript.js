// The Google Apps Script the owner pastes into script.google.com, inside their own Google account.
// It reads Gmail (gmail.readonly: it never changes or deletes an email), finds emails with invoice PDFs, names the business
// by the same rules the app uses, skips files it already sent, and sends each new PDF to the 'invoices-import' function
// with the owner's private key. Once a day; the first run takes everything from January of the chosen year, and continues
// on its own every 10 minutes until it is done. When new invoices came in (or something failed) it emails the owner a summary.

export const GMAIL_QUERY = 'has:attachment filename:pdf (חשבונית OR "חשבונית מס" OR "חשבונית זיכוי" OR קבלה OR חשבון OR "חשבון חשמל" OR "חשבון מים" OR "דרישת תשלום" OR invoice OR receipt OR bill OR from:iec.co.il OR from:mei-sharon.co.il) -subject:"הצעת מחיר" -subject:"תעודת משלוח" -subject:"דוח הכנסות"';

// Who the business is, from the email's sender and subject: the same names the app files them under.
// [where to look ('from' or 'subject' or 'any'), pattern, name]. The first that matches wins.
export const SCRIPT_RULES = [
  ['any', 'סלקום אנרג|cellcom energy', "סלקום אנרג'י"],
  ['any', 'בזק אנרג|bezeq energy', "בזק אנרג'י"],
  ['any', 'iec\\.co\\.il|חברת החשמל|israel electric', 'חברת החשמל'],
  ['any', 'mei-?sharon|מעיינות השרון', 'מעיינות השרון'],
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
// מייל סיכום: true = כשנכנסו חשבוניות חדשות או כשמשהו נכשל. false = אף פעם.
const NOTIFY_ = true;

// מריצים פעם אחת: מתחילים מחדש מ-${fromYear}/01/01, מתזמנים ריצה כל יום בסביבות 6 בבוקר, ומושכים.
function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('since'); props.deleteProperty('start');
  ScriptApp.newTrigger('importInvoices').timeBased().everyDays(1).atHour(6).inTimezone('Asia/Jerusalem').create();
  importInvoices();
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
  return ((from.match(/^\\s*"?([^"<]*?)"?\\s*</) || [])[1] || '').trim();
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

// ממשיך לבד בעוד 10 דקות כשיש עוד מיילים (Google עוצר כל ריצה אחרי 6 דקות)
function continueImport() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'continueImport').forEach(t => ScriptApp.deleteTrigger(t));
  importInvoices();
}

function importInvoices() {
  const props = PropertiesService.getScriptProperties();
  const since = props.getProperty('since');
  let start = Number(props.getProperty('start') || 0);
  const q = QUERY_ + ' after:' + (since || FROM_);
  const began = Date.now(), seen = seen_(), fresh = [];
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
          if (b.saved) { saved++; seen[fp] = 1; fresh.push([Utilities.formatDate(m.getDate(), 'Asia/Jerusalem', 'dd/MM/yyyy'), name || from, a.getName()]); }
          else if (b.duplicate || b.skipped) { dup++; seen[fp] = 1; }
          else if (code === 404 || code === 401 || code === 403 || code >= 500) throw new Error('STOP ' + code + ' ' + res.getContentText());
          else { failed++; console.log(code + ' ' + res.getContentText()); }
        });
      }));
      start += threads.length;
      props.setProperty('start', String(start));
    }
  } catch (e) {
    if (!String(e.message).startsWith('STOP')) throw e;
    const c = e.message.slice(5, 8);
    stop = c === '404' ? 'הפונקציה invoices-import לא נמצאה ב-Supabase: צריך להעלות אותה, בדיוק בשם הזה.'
      : c === '401' ? 'צריך לכבות את Verify JWT בהגדרות של הפונקציה invoices-import ב-Supabase.'
      : c === '403' ? 'המפתח בסקריפט לא מוכר. מעתיקים שוב את הקוד מהמערכת.' : 'המערכת לא ענתה (' + c + '). בדקו את הפונקציה invoices-import ב-Supabase.';
    console.log('המערכת לא קיבלה את הקבצים (' + e.message.slice(5, 120) + '). שום מייל לא סומן כטופל, והריצה הבאה תנסה שוב. ' + stop);
  }
  saveSeen_(seen);
  if (more) ScriptApp.newTrigger('continueImport').timeBased().after(10 * 60 * 1000).create();
  console.log('חשבוניות חדשות: ' + saved + ' · כבר היו במערכת: ' + dup + (skipped ? ' · לא חשבוניות (הצעות מחיר, הזמנות): ' + skipped : '') + (failed ? ' · נכשלו: ' + failed : '') + (more ? ' · יש עוד מיילים: ממשיך לבד בעוד 10 דקות' : ' · סיים'));
  if (NOTIFY_ && (saved || failed || stop)) notify_(fresh, failed, stop, more);
}

// מייל סיכום אליך בלבד
function notify_(fresh, failed, stop, more) {
  const me = Session.getEffectiveUser().getEmail();
  if (!me) return;
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const rows = fresh.slice(0, 60).map(r => '<tr><td>' + esc(r[0]) + '</td><td><b>' + esc(r[1]) + '</b></td><td>' + esc(r[2]) + '</td></tr>').join('');
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif">'
    + (fresh.length ? '<p>נכנסו <b>' + fresh.length + '</b> חשבוניות חדשות למערכת:</p><table cellpadding="4" style="border-collapse:collapse">' + rows + '</table>' + (fresh.length > 60 ? '<p>ועוד ' + (fresh.length - 60) + '…</p>' : '') : '')
    + (failed ? '<p>⚠️ ' + failed + ' קבצים לא נכנסו. הפרטים ביומן הביצוע של הסקריפט.</p>' : '')
    + (stop ? '<p>⚠️ ' + esc(stop) + '</p>' : '')
    + (more ? '<p>יש עוד מיילים ישנים: הסקריפט ממשיך לבד.</p>' : '')
    + (SITE_ ? '<p><a href="' + SITE_ + '#/invoices">פתיחת החשבוניות במערכת</a> · כדאי להריץ שם 🔎 מיון חכם.</p>' : '')
    + '</div>';
  MailApp.sendEmail({ to: me, subject: stop ? 'MOR ELECTRIC: משיכת החשבוניות נעצרה' : 'MOR ELECTRIC: ' + fresh.length + ' חשבוניות חדשות', htmlBody: html, name: 'MOR ELECTRIC' });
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
  ]
}`;
