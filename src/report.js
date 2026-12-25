// The yearly report of payments to one store: a PDF (A4 pages drawn on the device, so Hebrew always looks right) and a CSV for Excel.
// The year goes by the day of payment.
import { money } from './util.js';
const dmy = d => d.split('-').reverse().join('.');
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const sum = xs => Math.round(xs.reduce((t, x) => t + x.owed, 0) * 100) / 100;

// items: the store's invoices with `owed` (a credit note is negative; no amount = 0)
export function yearReport(items, year) {
  const paid = items.filter(x => x.paidAt?.startsWith(year)).sort((a, b) => a.paidAt.localeCompare(b.paidAt) || a.date.localeCompare(b.date));
  const months = [...new Set(paid.map(x => x.paidAt.slice(0, 7)))].map(m => { const rows = paid.filter(x => x.paidAt.startsWith(m)); return { m, name: `${MONTHS[+m.slice(5) - 1]} ${year}`, rows, total: sum(rows) }; });
  const open = items.filter(x => !x.paidAt);
  return { year, paid, months, total: sum(paid), open: open.length, openTotal: sum(open), noAmount: paid.filter(x => x.amount == null).length };
}
const docOf = x => (x.subject || x.fileName || '').replace(/\.pdf$/i, '').replace(/^\s*(fwd?|re|הועבר)\s*:\s*/i, '').trim();

export function reportCsv(r, store) {
  const q = s => { const t = String(s); return `"${(/^[=+\-@\t]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
  const rows = [[q(`תשלומים ל${store}`), r.year], [], ['תאריך תשלום', 'תאריך חשבונית', 'מסמך', 'סכום כולל מע"מ'].map(q)];
  r.paid.forEach(x => rows.push([dmy(x.paidAt), dmy(x.date), q(docOf(x)), x.amount == null ? '' : x.owed]));
  rows.push([], [q('סיכום לפי חודש')]); r.months.forEach(m => rows.push([q(m.name), '', '', m.total]));
  rows.push([q(`סה"כ שולם ב-${r.year}`), '', '', r.total]);
  return new Blob(['\ufeff' + rows.map(x => x.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

const W = 1240, H = 1754, M = 90, R = W - M;  // A4 at 150 dpi
export async function reportPdf(r, store, owner, day) {
  await Promise.all(['400', '700'].map(w => document.fonts?.load(`${w} 24px Heebo`, 'אבג 123'))).catch(() => {});
  const pages = []; let c, g, y;
  const text = (s, x, yy, { size = 24, bold, color = '#1d232b', left } = {}) => { g.font = `${bold ? 700 : 400} ${size}px Heebo, Arial, sans-serif`; g.fillStyle = color; g.textAlign = left ? 'left' : 'right'; g.fillText(s, x, yy); };
  const line = (yy, color = '#d9dde3', h = 2) => { g.fillStyle = color; g.fillRect(M, yy, W - 2 * M, h); };
  const COL = { paid: R - 16, date: R - 230, doc: R - 440, amt: M + 16 };
  const fit = (s, w) => { g.font = '400 24px Heebo, Arial, sans-serif'; if (g.measureText(s).width <= w) return s; while (s && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; };
  const head = () => { g.fillStyle = '#eef1f5'; g.fillRect(M, y, W - 2 * M, 48); const o = { bold: true, size: 22 };
    text('תאריך תשלום', COL.paid, y + 32, o); text('תאריך חשבונית', COL.date, y + 32, o); text('מסמך', COL.doc, y + 32, o); text('סכום', COL.amt, y + 32, { ...o, left: true }); y += 48; };
  const page = () => { c = document.createElement('canvas'); c.width = W; c.height = H; g = c.getContext('2d'); g.direction = 'rtl'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); pages.push([c, g]); y = M; };
  const room = (h, table) => { if (y + h > H - 120) { page(); if (table) head(); } };

  page();
  text(`דוח תשלומים שנתי ${r.year}`, R, y + 40, { size: 46, bold: true }); y += 92;
  text(`ספק: ${store}`, R, y, { size: 28, bold: true }); y += 42;
  if (owner) { text(`עבור: ${owner}`, R, y); y += 38; }
  text(`הופק ב-${dmy(day)}`, R, y, { color: '#5b6572' }); y += 34; line(y, '#b4642a', 4); y += 40;
  g.fillStyle = '#f6f7f9'; g.fillRect(M, y, W - 2 * M, 110);
  text(`סה"כ שולם ב-${r.year}`, R - 24, y + 42); text(money(r.total), R - 24, y + 88, { size: 38, bold: true });
  text('חשבוניות ששולמו', M + 560, y + 42); text(String(r.paid.length), M + 560, y + 88, { size: 38, bold: true });
  text(`יתרה פתוחה נכון ל-${dmy(day)}`, M + 330, y + 42, { size: 20 }); text(money(r.openTotal), M + 330, y + 88, { size: 30, bold: true });
  y += 160;
  text('סיכום לפי חודש', R, y, { size: 30, bold: true }); y += 22;
  for (const m of r.months) { room(46); text(m.name, R - 16, y + 32); text(m.rows.length === 1 ? 'חשבונית אחת' : `${m.rows.length} חשבוניות`, R - 330, y + 32, { color: '#5b6572' }); text(money(m.total), M + 16, y + 32, { left: true }); y += 46; line(y - 2); }
  y += 50; room(220);
  text('פירוט התשלומים', R, y, { size: 30, bold: true }); y += 22; head();
  for (const m of r.months) {
    for (const x of m.rows) { room(46, true); text(dmy(x.paidAt), COL.paid, y + 32); text(dmy(x.date), COL.date, y + 32); text(fit(docOf(x), 430), COL.doc, y + 32); text(x.amount == null ? 'בלי סכום' : money(x.owed), COL.amt, y + 32, { left: true }); y += 46; line(y - 2); }
    room(50, true); g.fillStyle = '#f6f7f9'; g.fillRect(M, y, W - 2 * M, 48); text(`סה"כ ${m.name}`, COL.paid, y + 33, { bold: true }); text(money(m.total), COL.amt, y + 33, { bold: true, left: true }); y += 60;
  }
  room(70); line(y, '#1d232b', 3); text(`סה"כ שולם ב-${r.year}`, COL.paid, y + 46, { size: 30, bold: true }); text(money(r.total), COL.amt, y + 46, { size: 30, bold: true, left: true }); y += 84;
  if (r.noAmount) { room(40); text(`${r.noAmount} חשבוניות בלי סכום לא נכללות בסיכום.`, R, y, { size: 20, color: '#5b6572' }); }
  pages.forEach(([, ctx], i) => { g = ctx; text(`הסכומים כוללים מע"מ, לפי החשבוניות. עמוד ${i + 1} מתוך ${pages.length}`, R, H - 60, { size: 18, color: '#5b6572' }); });

  const jpgs = await Promise.all(pages.map(([cv]) => new Promise(ok => cv.toBlob(async b => ok(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', 0.9))));
  return pdfOf(jpgs);
}
// A minimal PDF: one full-page JPEG per page.
function pdfOf(jpgs) {
  const enc = new TextEncoder(), parts = [], at = []; let len = 0;
  const put = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (n, ...body) => { at[n] = len; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${jpgs.length}/Kids[${jpgs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  jpgs.forEach((j, i) => { const n = 3 + i * 3, s = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`);
    obj(n + 1, `<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${j.length}>>stream\n`, j, '\nendstream');
    obj(n + 2, `<</Length ${s.length}>>stream\n${s}\nendstream`); });
  const xref = len, n = 3 + jpgs.length * 3;
  put(`xref\n0 ${n}\n0000000000 65535 f \n${Array.from({ length: n - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${n}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
