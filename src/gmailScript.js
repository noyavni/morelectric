// The Google Apps Script the owner pastes into script.google.com, inside their own Google account.
// It only reads Gmail (the manifest limits it to gmail.readonly), finds emails with invoice PDFs and sends each PDF
// to the 'invoices-import' function with the owner's private key. Runs every hour; the first run also takes old mail.

export const GMAIL_QUERY = 'has:attachment filename:pdf (חשבונית OR "חשבונית מס" OR "חשבונית זיכוי" OR קבלה OR חשבון OR "חשבון חשמל" OR "חשבון מים" OR "דרישת תשלום" OR invoice OR receipt OR bill OR from:iec.co.il OR from:mei-sharon.co.il) -subject:"הצעת מחיר" -subject:"תעודת משלוח"';

export const gmailScript = (url, token, fromYear = 2026) => `// MOR ELECTRIC: משיכת חשבוניות מה-Gmail למערכת. קריאה בלבד: הסקריפט לא שולח, לא מוחק ולא משנה שום מייל.
const URL_ = '${url}';
const TOKEN_ = '${token}'; // המפתח הפרטי שלך. לא לשתף.
// אילו מיילים נחשבים חשבוניות. אפשר להוסיף שמות של ספקים, למשל: OR from:bezeq.co.il
const QUERY_ = '${GMAIL_QUERY.replace(/'/g, "\\'")}';
// מושכים רק מיילים מהתאריך הזה והלאה
const FROM_ = '${fromYear}/01/01';

// מריצים פעם אחת: מתזמן ריצה פעם ביום (בסביבות 6 בבוקר) ומושך את כל החשבוניות הקיימות.
function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('importInvoices').timeBased().everyDays(1).atHour(6).inTimezone('Asia/Jerusalem').create();
  importInvoices();
}

// בדיקה: כמה מיילים עם PDF יש, כמה מתאימים לחיפוש, ומה כבר שמור במערכת. לא משנה כלום.
function checkGmail() {
  const props = PropertiesService.getScriptProperties();
  console.log('מושכים מ-' + FROM_ + ' · התקדמות: ' + (props.getProperty('start') || 0) + ' שיחות' + (props.getProperty('since') ? ' · סיים סבב, ממשיך מ-' + props.getProperty('since') : ''));
  [['מתאימים לחיפוש (חשבוניות)', QUERY_], ['כל המיילים עם PDF', 'has:attachment filename:pdf']].forEach(function (x) {
    const threads = GmailApp.search(x[1] + ' after:' + FROM_, 0, 200);
    const months = {}; let pdfs = 0;
    threads.forEach(function (t) { t.getMessages().forEach(function (m) {
      const n = m.getAttachments().filter(function (a) { return /pdf/i.test(a.getContentType()) || /\.pdf$/i.test(a.getName()); }).length;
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

// מתחילים מחדש מהמייל הראשון (למשל אחרי תקלה). הקבצים שכבר נכנסו לא ייכנסו פעמיים.
function resetImport() {
  PropertiesService.getScriptProperties().deleteAllProperties();
  console.log('בוצע איפוס. הריצה הבאה תעבור שוב על כל המיילים.');
}

function importInvoices() {
  const props = PropertiesService.getScriptProperties();
  const since = props.getProperty('since');
  let start = Number(props.getProperty('start') || 0);
  const q = QUERY_ + ' after:' + (since || FROM_);
  const began = Date.now();
  let saved = 0, dup = 0, failed = 0;
  try {
  while (Date.now() - began < 4.5 * 60 * 1000) { // Google stops a run after 6 minutes; the rest continues next hour
    const threads = GmailApp.search(q, start, 20);
    if (!threads.length) {
      props.setProperty('since', Utilities.formatDate(new Date(Date.now() - 3 * 864e5), 'UTC', 'yyyy/MM/dd'));
      props.deleteProperty('start');
      break;
    }
    threads.forEach(t => t.getMessages().forEach(m => {
      m.getAttachments({ includeInlineImages: false }).forEach((a, i) => {
        if (!/pdf/i.test(a.getContentType()) && !/\\.pdf$/i.test(a.getName())) return;
        const from = m.getFrom();
        const res = UrlFetchApp.fetch(URL_, {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({
            token: TOKEN_, messageId: m.getId(), index: i, from: from,
            fromName: ((from.match(/^\\s*"?([^"<]*?)"?\\s*</) || [])[1] || '').trim(),
            subject: m.getSubject(), date: m.getDate().toISOString(), fileName: a.getName(),
            data: Utilities.base64Encode(a.getBytes()),
          }),
        });
        let b = {}; try { b = JSON.parse(res.getContentText() || '{}'); } catch (e) {}
        const code = res.getResponseCode();
        if (b.saved) saved++; else if (b.duplicate || b.skipped) dup++;
        else if (code === 404 || code === 401 || code === 403 || code >= 500) throw new Error('STOP ' + code + ' ' + res.getContentText());
        else { failed++; console.log(code + ' ' + res.getContentText()); }
      });
    }));
    start += threads.length;
    props.setProperty('start', String(start));
  }
  } catch (e) {
    if (!String(e.message).startsWith('STOP')) throw e;
    console.log('המערכת לא קיבלה את הקבצים (' + e.message.slice(5, 120) + '). שום מייל לא סומן כטופל, והריצה הבאה תנסה שוב.');
    const c = e.message.slice(5, 8);
    console.log(c === '404' ? 'הפונקציה invoices-import לא נמצאה ב-Supabase: צריך להעלות אותה, בדיוק בשם הזה.'
      : c === '401' ? 'צריך לכבות את Verify JWT בהגדרות של הפונקציה invoices-import ב-Supabase.'
      : c === '403' ? 'המפתח בסקריפט לא מוכר. מעתיקים שוב את הקוד מהמערכת.' : 'בדקו את הפונקציה invoices-import ב-Supabase.');
  }
  console.log('חשבוניות חדשות: ' + saved + ' · כבר היו במערכת: ' + dup + (failed ? ' · נכשלו: ' + failed : ''));
}
`;

// Limits the script to reading Gmail (plus calling the system and running on a schedule).
export const gmailManifest = `{
  "timeZone": "Asia/Jerusalem",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "oauthScopes": [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ]
}`;
