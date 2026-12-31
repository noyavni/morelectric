// The yearly report of payments to one store: a PDF (A4 pages drawn on the device, so Hebrew always looks right) and a CSV for Excel.
// The year goes by the day of payment.
import { money, framed } from './util.js';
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

// a text cell for Excel; one that starts like a formula is kept as text
const q = s => { const t = String(s); return `"${(/^[=+\-@\t]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
export function reportCsv(r, store) {
  const rows = [[q(`תשלומים ל${store}`), r.year], [], ['תאריך תשלום', 'תאריך חשבונית', 'מסמך', 'סכום כולל מע"מ'].map(q)];
  r.paid.forEach(x => rows.push([dmy(x.paidAt), dmy(x.date), q(docOf(x)), x.amount == null ? '' : x.owed]));
  rows.push([], [q('סיכום לפי חודש')]); r.months.forEach(m => rows.push([q(m.name), '', '', m.total]));
  rows.push([q(`סה"כ שולם ב-${r.year}`), '', '', r.total]);
  return new Blob(['\ufeff' + rows.map(x => x.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

const W = 1240, H = 1754, M = 90, R = W - M;  // A4 at 150 dpi
// A4 pages to draw on, right to left.
async function paper() {
  await Promise.all(['400', '700'].map(w => document.fonts?.load(`${w} 24px Heebo`, 'אבג 123'))).catch(() => {});
  const pages = []; let g;
  const p = {
    page() { const c = document.createElement('canvas'); c.width = W; c.height = H; g = c.getContext('2d'); g.direction = 'rtl'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); pages.push([c, g]); },
    text(s, x, y, { size = 24, bold, color = '#1d232b', left, ltr } = {}) { g.font = `${bold ? 700 : 400} ${size}px Heebo, Arial, sans-serif`; g.fillStyle = color; g.textAlign = left ? 'left' : 'right'; g.direction = ltr ? 'ltr' : 'rtl'; g.fillText(s, x, y); },
    box(y, h, color) { g.fillStyle = color; g.fillRect(M, y, W - 2 * M, h); },
    line(y, color = '#d9dde3', h = 2) { p.box(y, h, color); },
    fit(s, w, font = '400 24px') { g.font = `${font} Heebo, Arial, sans-serif`; if (g.measureText(s).width <= w) return s; while (s && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; },
    async done(foot) {
      pages.forEach(([, ctx], i) => { g = ctx; p.text(`${foot} עמוד ${i + 1} מתוך ${pages.length}`, R, H - 60, { size: 18, color: '#5b6572' }); });
      return pdfOf(await Promise.all(pages.map(([c]) => new Promise(ok => c.toBlob(async b => ok(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', 0.9)))));
    },
  };
  return p;
}
export async function reportPdf(r, store, owner, day) {
  const p = await paper(), { text, line, fit, box } = p; let y;
  const COL = { paid: R - 16, date: R - 230, doc: R - 440, amt: M + 16 };
  const head = () => { box(y, 48, '#eef1f5'); const o = { bold: true, size: 22 };
    text('תאריך תשלום', COL.paid, y + 32, o); text('תאריך חשבונית', COL.date, y + 32, o); text('מסמך', COL.doc, y + 32, o); text('סכום', COL.amt, y + 32, { ...o, left: true }); y += 48; };
  const page = () => { p.page(); y = M; };
  const room = (h, table) => { if (y + h > H - 120) { page(); if (table) head(); } };

  page();
  text(`דוח תשלומים שנתי ${r.year}`, R, y + 40, { size: 46, bold: true }); y += 92;
  text(`ספק: ${store}`, R, y, { size: 28, bold: true }); y += 42;
  if (owner) { text(`עבור: ${owner}`, R, y); y += 38; }
  text(`הופק ב-${dmy(day)}`, R, y, { color: '#5b6572' }); y += 34; line(y, '#b4642a', 4); y += 40;
  box(y, 110, '#f6f7f9');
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
    room(50, true); box(y, 48, '#f6f7f9'); text(`סה"כ ${m.name}`, COL.paid, y + 33, { bold: true }); text(money(m.total), COL.amt, y + 33, { bold: true, left: true }); y += 60;
  }
  room(70); line(y, '#1d232b', 3); text(`סה"כ שולם ב-${r.year}`, COL.paid, y + 46, { size: 30, bold: true }); text(money(r.total), COL.amt, y + 46, { size: 30, bold: true, left: true }); y += 84;
  if (r.noAmount) { room(40); text(`${r.noAmount} חשבוניות בלי סכום לא נכללות בסיכום.`, R, y, { size: 20, color: '#5b6572' }); }
  return p.done('הסכומים כוללים מע"מ, לפי החשבוניות.');
}

// One item: what a smaller or cancelled discount cost, purchase by purchase, and every purchase of the item.
// cut: { off, until, since, was, offNow, rows: [{ inv, qty, list, off, paid, each, lost }], lost } or null; prices are per unit before VAT.
export async function discountPdf({ desc, sku, store, cut, bought, vat, day }) {
  const p = await paper(), { text, line, fit, box } = p, m2 = n => money(Math.round(n * 100) / 100), grey = '#5b6572', red = '#b3261e'; let y;
  const month = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`, off = n => (n > 0 ? `${n}%` : 'אין');
  const page = () => { p.page(); y = M; };
  const table = (cols, rows) => {
    const head = () => { box(y, 48, '#eef1f5'); cols.forEach(([t, x, , o]) => text(t, x, y + 32, { size: 20, bold: true, left: o?.left })); y += 48; };
    if (y + 150 > H - 120) page(); head();
    for (const r of rows) { if (y + 46 > H - 120) { page(); head(); } cols.forEach(([, x, f, o]) => text(f(r), x, y + 32, { size: 22, ...o, color: o?.color })); y += 46; line(y - 2); }
  };
  page();
  text(cut ? (cut.offNow > 0 ? 'דוח הפרש עקב ירידה בהנחה' : 'דוח הפרש עקב ביטול הנחה') : 'דוח מחירים והנחות לפריט', R, y + 40, { size: 44, bold: true }); y += 96;
  text(fit(desc || 'פריט', W - 2 * M, '700 30px'), R, y, { size: 30, bold: true }); y += 42;
  text('מק"ט:', R, y); text(sku, R - 75, y, { ltr: true }); y += 38;
  text(`ספק: ${store}`, R, y); y += 38; text(`הופק ב-${dmy(day)}`, R, y, { color: grey }); y += 30; line(y, '#b4642a', 4); y += 36;
  if (cut) {
    const vatIn = Math.round(cut.lost * (1 + vat) * 100) / 100;
    box(y, 190, '#fbeeee');
    text(cut.offNow > 0 ? `ההנחה ירדה מ-${cut.off}% ל-${cut.offNow}%` : `ההנחה בוטלה: הייתה ${cut.off}%, ועכשיו אין הנחה`, R - 24, y + 44, { size: 28, bold: true, color: red });
    text(`ההנחה הגבוהה ניתנה לאחרונה ב${month(cut.until)} (${m2(cut.was)} ליחידה), והשינוי הוא מ${month(cut.since)}.`, R - 24, y + 84);
    text('הפרש כספי לפני מע"מ', R - 24, y + 126, { size: 20, color: grey }); text(m2(cut.lost), R - 24, y + 170, { size: 38, bold: true });
    text('כולל מע"מ', M + 440, y + 126, { size: 20, color: grey }); text(m2(vatIn), M + 440, y + 170, { size: 38, bold: true }); y += 240;
    text('קניות מאז השינוי', R, y, { size: 30, bold: true }); y += 22;
    table([['חשבונית מ-', R - 14, r => dmy(r.inv.date)], ['כמות', R - 200, r => String(r.qty)], ['הנחה', R - 310, r => off(r.off)], ['מחיר ששולם', R - 430, r => m2(r.paid)], ['מחיר עם ההנחה', R - 610, r => m2(r.paid - r.each)], ['הפרש ליחידה', R - 800, r => m2(r.each)], ['הפרש', M + 14, r => m2(r.lost), { left: true, bold: true }]], cut.rows);
    y += 8; box(y, 54, '#f6f7f9'); text('סה"כ הפרש לפני מע"מ', R - 14, y + 37, { size: 26, bold: true }); text(m2(cut.lost), M + 14, y + 37, { size: 26, bold: true, left: true }); y += 92;
    for (const t of [`ההפרש הוא רק מה שנוסף בגלל ההנחה: המחיר ששולם פחות המחיר עם הנחה של ${cut.off}%.`, 'אם גם מחיר המחירון עלה, העלייה הזו לא נכללת בהפרש.', 'אם המחיר ששולם לא גבוה ממה ששולם כשהייתה ההנחה, ההפרש הוא 0.']) { if (y > H - 130) page(); text(t, R, y, { size: 20, color: grey }); y += 32; }
    y += 34;
  } else { text('ההנחה בפריט הזה לא ירדה ולא בוטלה, ולכן אין הפרש כספי.', R, y + 10, { size: 26, bold: true }); y += 70; }
  if (y + 220 > H - 120) page();
  text('כל הקניות של הפריט', R, y, { size: 30, bold: true }); y += 22;
  const show = f => r => (r.unsure ? 'לא ודאי' : f(r));
  table([['חשבונית מ-', R - 14, r => dmy(r.inv.date)], ['כמות', R - 220, show(r => String(r.qty))], ['מחיר לפני הנחה', R - 380, show(r => m2(r.list))], ['הנחה', R - 620, show(r => off(r.off))], ['מחיר אחרי הנחה', M + 14, show(r => m2(r.paid)), { left: true, bold: true }]], bought);
  if (bought.some(r => r.unsure)) { y += 34; text('קניות שלא היה ודאי איך לקרוא אותן לא נכללות בחישוב.', R, y, { size: 20, color: grey }); }
  return p.done('המחירים ליחידה, לפני מע"מ, לפי החשבוניות.');
}

// Asking one supplier for a refund: every chosen item whose discount was cancelled or got smaller, with the invoices behind each sum.
// items: [{ desc, sku, cut }], cut as in discountPdf.
export async function refundPdf({ items, store, owner, phone, vat, day }) {
  const p = await paper(), { text, line, fit, box } = p, r2 = n => Math.round(n * 100) / 100, m2 = n => money(r2(n)), grey = '#5b6572', off = n => (n > 0 ? `${n}%` : 'אין'); let y;
  const page = () => { p.page(); y = M; }, room = h => { if (y + h > H - 120) { page(); return true; } };
  const month = m => `${m.slice(5)}/${m.slice(0, 4)}`;
  const total = r2(items.reduce((t, i) => t + i.cut.lost, 0)), withVat = r2(total * (1 + vat)), invoices = new Set(items.flatMap(i => i.cut.rows.filter(x => x.lost > 0).map(x => x.inv.id))).size;
  const cell = (c, r, bold) => { const [, x, f, w, o] = c, v = f(r); text(w ? fit(v, w, `${o?.bold || bold ? 700 : 400} 21px`) : v, x, y + 32, { size: 21, ...o }); };
  const table = (cols, rows) => {
    const head = () => { box(y, 46, '#eef1f5'); cols.forEach(([t, x, , , o]) => text(t, x, y + 31, { size: 19, bold: true, left: o?.left })); y += 46; };
    room(140); head();
    for (const r of rows) { if (room(46)) head(); cols.forEach(c => cell(c, r)); y += 46; line(y - 2); }
  };
  page();
  text('דרישת החזר עקב ביטול הנחה', R, y + 40, { size: 44, bold: true }); y += 92;
  text(`לכבוד: ${store}`, R, y, { size: 28, bold: true }); y += 42;
  if (owner) { text(`מאת: ${owner}`, R, y); y += 36; }
  if (phone) { text('טלפון:', R, y); text(phone, R - 80, y, { ltr: true }); y += 36; }
  text(`תאריך: ${dmy(day)}`, R, y, { color: grey }); y += 30; line(y, '#b4642a', 4); y += 46;
  const gone = items.filter(i => !i.cut.offNow).length, less = items.length - gone;
  text(`ההנחה שניתנה לי ${[gone && `בוטלה ב${gone === 1 ? 'פריט אחד' : `-${gone} פריטים`}`, less && `ירדה ב${less === 1 ? 'פריט אחד' : `-${less} פריטים`}`].filter(Boolean).join(', ו')}.`, R, y); y += 36;
  text('אבקש החזר או זיכוי על ההפרש שחויבתי בו, לפי הפירוט בדוח.', R, y); y += 34;
  box(y, 116, '#fbeeee');
  text('סכום ההחזר, כולל מע"מ', R - 24, y + 42, { size: 21, color: grey }); text(money(withVat), R - 24, y + 92, { size: 40, bold: true, color: '#b3261e' });
  text('לפני מע"מ', M + 560, y + 42, { size: 21, color: grey }); text(money(total), M + 560, y + 92, { size: 32, bold: true });
  text('פריטים / חשבוניות', M + 260, y + 42, { size: 21, color: grey }); text(`${items.length} / ${invoices}`, M + 260, y + 92, { size: 32, bold: true }); y += 170;

  text('סיכום לפי פריט', R, y, { size: 30, bold: true }); y += 20;
  table([['פריט', R - 14, i => i.desc || 'פריט', 350], ['מק"ט', R - 390, i => i.sku, 200], ['הנחה קודמת', R - 610, i => off(i.cut.off)], ['הנחה עכשיו', R - 740, i => off(i.cut.offNow)], ['מחודש', R - 865, i => month(i.cut.since)], ['הפרש', M + 14, i => m2(i.cut.lost), 0, { left: true, bold: true }]], items);
  y += 8; box(y, 52, '#f6f7f9'); text('סה"כ לפני מע"מ', R - 14, y + 36, { bold: true }); text(money(total), M + 14, y + 36, { bold: true, left: true }); y += 100;

  room(260); text('פירוט לפי חשבוניות', R, y, { size: 30, bold: true }); y += 20;
  for (const i of items) {
    room(230); y += 34;
    text(fit(i.desc || 'פריט', 620, '700 24px'), R, y, { bold: true }); text(fit(`${i.sku}`, 300), M, y, { left: true, ltr: true, color: grey }); y += 32;
    text(`${i.cut.off}% הנחה עד ${month(i.cut.until)}, במחיר ${m2(i.cut.was)} ליחידה. מ-${month(i.cut.since)}: ${i.cut.offNow > 0 ? `${i.cut.offNow}% הנחה` : 'אין הנחה'}.`, R, y, { size: 21, color: grey }); y += 16;
    table([['חשבונית', R - 14, r => docOf(r.inv) || 'חשבונית', 260], ['תאריך', R - 290, r => dmy(r.inv.date)], ['כמות', R - 440, r => String(r.qty)], ['הנחה', R - 520, r => off(r.off)], ['מחיר ששולם', R - 610, r => m2(r.paid)], ['מחיר עם ההנחה', R - 755, r => m2(r.paid - r.each)], ['הפרש', M + 14, r => m2(r.lost), 0, { left: true, bold: true }]], i.cut.rows.filter(r => r.lost > 0));
    y += 6; text('סה"כ לפריט', R - 14, y + 28, { size: 21, bold: true }); text(m2(i.cut.lost), M + 14, y + 28, { size: 21, bold: true, left: true }); y += 46;
  }
  y += 30; room(230); line(y, '#1d232b', 3);
  for (const [t, v] of [['סה"כ לפני מע"מ', total], [`מע"מ ${Math.round(vat * 100)}%`, r2(withVat - total)], ['סה"כ להחזר, כולל מע"מ', withVat]]) { y += 42; const o = { size: v === withVat ? 28 : 24, bold: v === withVat }; text(t, R - 14, y, o); text(money(v), M + 14, y, { ...o, left: true }); }
  y += 52;
  for (const t of ['אופן החישוב: המחיר ליחידה ששולם, פחות המחיר עם ההנחה הקודמת, כפול הכמות.', 'עלייה במחיר המחירון עצמו לא נכללת בסכום.']) { room(34); text(t, R, y, { size: 20, color: grey }); y += 32; }
  return p.done('המחירים ליחידה, לפני מע"מ, לפי החשבוניות.');
}

// The price list of one supplier. rows: [{ sku, desc, uom, list, off, price, date, doubt }], prices per unit; vat: whether they include VAT.
export function pricesCsv(rows, store, vat) {
  const n = x => (x == null ? '' : Math.round(x * 100) / 100);
  const out = [[q(`מחירון ${store}`), q(vat ? 'כולל מע"מ' : 'לפני מע"מ')], [], ['מק"ט', 'פריט', 'יחידה', 'מחיר לפני הנחה', 'הנחה %', 'מחיר אחרי הנחה', 'נכון לתאריך', 'הערה'].map(q)];
  // a long catalogue number stays text, or Excel would round it
  rows.forEach(r => out.push([r.sku ? `"=""${r.sku.replace(/"/g, '')}""${'"'}` : '', q(r.desc), q(r.uom), n(r.list), r.price == null ? '' : r.off, n(r.price), dmy(r.date), r.doubt ? q('לבדיקה') : '']));
  return new Blob(['\ufeff' + out.map(x => x.join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}
export async function pricesPdf(rows, store, vat, day) {
  const p = await paper(), { text, line, fit, box } = p, m2 = n => money(Math.round(n * 100) / 100), grey = '#5b6572'; let y;
  const cols = [['פריט', R - 14], ['מק"ט', R - 390], ['לפני הנחה', R - 605], ['הנחה', R - 725], ['נכון ל-', R - 795]];
  const head = () => { box(y, 46, '#eef1f5'); cols.forEach(([t, x]) => text(t, x, y + 31, { size: 19, bold: true })); text('מחיר', M + 14, y + 31, { size: 19, bold: true, left: true }); y += 46; };
  p.page(); y = M;
  text(`מחירון ${store}`, R, y + 40, { size: 44, bold: true }); y += 88;
  text(`${rows.length} פריטים · המחירים ליחידה, אחרי הנחה, ${vat ? 'כולל מע"מ' : 'לפני מע"מ'} · הופק ב-${dmy(day)}`, R, y, { color: grey }); y += 28; line(y, '#b4642a', 4); y += 26; head();
  for (const r of rows) {
    if (y + 44 > H - 120) { p.page(); y = M; head(); }
    const o = { size: 21 };
    text(fit(r.desc || 'פריט', 355, '400 21px'), R - 14, y + 30, o); text(fit(r.sku || '-', 203, '400 21px'), R - 390, y + 30, o);
    if (r.price != null) { text(m2(r.list), R - 605, y + 30, o); text(r.off > 0 ? `${r.off}%` : '-', R - 725, y + 30, o); }
    text(dmy(r.date), R - 795, y + 30, { ...o, color: grey }); text(r.price == null ? (r.note ? 'אין מחיר' : 'לבדיקה') : `${m2(r.price)}${r.doubt ? ' *' : ''}`, M + 14, y + 30, { ...o, bold: true, left: true }); y += 44; line(y - 2);
  }
  return p.done(`המחיר האחרון ששולם, לפי החשבוניות.${rows.some(r => r.doubt) ? ' * מחיר לבדיקה.' : ''}`);
}

// On a phone: the share sheet (save, WhatsApp, email); on a computer: a download. Returns what to tell the user, if anything.
export async function shareFile(blob, name) {
  if (framed) return 'בהדגמה בתוך Claude אי אפשר להוריד קבצים. באתר עצמו הדוח יישמר או ישותף.';
  const file = new File([blob], name, { type: blob.type.split(';')[0] });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return ''; } catch (e) { if (e.name === 'AbortError') return ''; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'הדוח ירד';
}
export const sharePdf = (blob, name, ext = 'pdf') => shareFile(blob, `${name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)}.${ext}`);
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
