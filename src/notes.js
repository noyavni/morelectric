// Checking a month's delivery notes against the supplier's monthly invoice, line by line: every invoice line says which note it came from.
import { skuKey } from './store.js';
const tidy = s => String(s || "").replace(/\(\s*\)|\*{2,}/g, " ").replace(/\s+/g, " ").trim();
const PLACE = '9999';                       // the supplier's line for the name of the site, not an item
const near = (a, b) => Math.abs(a - b) <= Math.max(0.02, 0.006 * Math.abs(b));
// the same item twice on a note is one item
function sumUp(lines) {
  const m = new Map();
  for (const r of lines) {
    if (r.sku === PLACE) continue;
    const k = skuKey(r.sku) || `~${r.desc}`, o = m.get(k);
    if (!o) m.set(k, { ...r, desc: tidy(r.desc), key: k, total: r.total ?? null });
    else { o.qty += r.qty; o.total = o.total == null || r.total == null ? null : o.total + r.total; o.sure = o.sure && r.sure; if (o.total != null && o.qty) o.price = Math.abs(o.total / o.qty); }
  }
  return m;
}
const placeOf = lines => lines.find(r => r.sku === PLACE)?.desc.replace(/\*/g, '').trim() || '';

// The notes inside the uploaded files (one file may hold several), each number once
export function notesOf(files, docs) {
  const out = new Map(), bad = [], copies = [];
  for (const f of files) {
    const d = docs[f.id]; if (!d?.pages) { if (d?.err) bad.push({ file: f, why: d.err }); continue; }
    const mine = new Map(); let last = null;
    for (const p of d.pages) {
      const no = p.no || last?.no || (f.subject || f.fileName || '').match(/[A-Z]{2}\d{8,}/)?.[0] || f.fileName.replace(/\.pdf$/i, '');
      last = mine.get(no) || { no, date: '', lines: [], file: f }; last.date ||= p.date; last.lines.push(...p.lines); mine.set(no, last);
    }
    const read = [...mine.values()].filter(n => n.lines.length);
    if (!read.length) bad.push({ file: f, why: d.text?.trim() ? 'לא נמצאו בו שורות של פריטים' : 'זה קובץ סרוק, ואי אפשר לקרוא ממנו כמויות' });
    else if (read.every(n => out.has(n.no))) copies.push(f);
    for (const n of read) if (!out.has(n.no)) out.set(n.no, { ...n, date: n.date || f.date, place: placeOf(n.lines), items: sumUp(n.lines), vague: n.lines.some(r => !r.sku) });
  }
  return { notes: [...out.values()], bad, copies };
}
// The invoices, each with its lines by note. date = the invoice's own date (the last day of its month), not the day it was printed.
export function billsWithNotes(invoices, docs) {
  return invoices.flatMap(inv => {
    const d = docs[inv.id]; if (!d?.pages) return [];
    const by = new Map(); let sum = 0;
    for (const r of d.pages.flatMap(p => p.lines)) { sum += r.total || 0; if (r.note) by.set(r.note, [...(by.get(r.note) || []), r]); }
    const whole = inv.amount == null || Math.abs(sum * 1.18 - inv.amount) <= Math.max(1.5, inv.amount * 0.001);
    return [{ inv, no: `${inv.subject || ''} ${inv.fileName || ''}`.match(/[A-Z]{2}\d{8,}/)?.[0] || '', month: (d.pages.find(p => p.date)?.date || inv.date).slice(0, 7), by: new Map([...by].map(([k, l]) => [k, { place: placeOf(l), items: sumUp(l) }])), whole }];
  });
}
const VAT = 1.18, EYE = 'לבדוק בעין';
// → the months, newest first: { month, bills, notes, missing, issues }. An issue's sum is in shekels including VAT; info = no money in it.
export function checkMonths(notes, bills) {
  const months = new Map(), at = m => { if (!months.has(m)) months.set(m, { month: m, bills: [], notes: [], missing: [], issues: [] }); return months.get(m); };
  const byNo = new Map(notes.map(n => [n.no, n])), seen = new Map();
  for (const b of [...bills].sort((x, y) => x.month.localeCompare(y.month))) {
    const m = at(b.month); if (b.by.size) m.bills.push(b); else { m.plain = [...(m.plain || []), b]; continue; }
    const add = (type, note, r, x) => m.issues.push({ id: `${b.no}|${note}|${r?.key || ''}|${type}`, type, note, bill: b, item: r?.desc || '', sku: r?.sku || '', sum: 0, ...x });
    for (const [no, billed] of b.by) {
      const first = seen.get(no);
      if (first) { add('התעודה חויבה פעמיים', no, null, { text: `כבר חויבה בחשבונית ${first.no}`, sum: [...billed.items.values()].reduce((t, r) => t + (r.total || 0), 0) * VAT }); continue; }
      seen.set(no, b);
      if (!billed.items.size) continue;
      const n = byNo.get(no);
      if (!n && [...billed.items.values()].every(r => r.qty < 0)) continue;  // goods sent back and credited
      if (!n) { m.missing.push({ no, place: billed.place, sum: [...billed.items.values()].reduce((t, r) => t + (r.total || 0), 0) * VAT }); continue; }
      m.notes.push({ ...n, bill: b, billed, place: n.place || billed.place });
      for (const [k, r] of billed.items) {
        const d = n.items.get(k), uom = r.uom ? ` ${r.uom}` : '';
        if (!d) { const eye = n.vague || !r.sure; add(eye ? EYE : 'חויב פריט שלא בתעודה', no, r, { eye, was: 'לא נמצא', now: `${num(r.qty)}${uom}`, sum: eye ? 0 : (r.total || 0) * VAT }); continue; }
        const eye = !r.sure || !d.sure;
        if (Math.abs(d.qty - r.qty) > 0.001) add(eye ? EYE : r.qty > d.qty ? 'חויבת על יותר ממה שקיבלת' : 'חויבת על פחות ממה שקיבלת', no, r, { eye, was: `${num(d.qty)}${uom}`, now: `${num(r.qty)}${uom}`, sum: eye ? 0 : (r.qty - d.qty) * (r.price || 0) * VAT });
        // the note may print the price before the discount: only a price that fits neither is a difference
        const shown = [d.price, d.list].filter(v => v > 0);
        if (!eye && shown.length && r.price > 0 && !shown.some(v => near(v, r.price) || near(v, r.list || 0))) { const p = shown[0]; add('המחיר שונה מהתעודה', no, r, { price: true, was: p, now: r.price, sum: (r.price - p) * Math.min(r.qty, d.qty) * VAT }); }
      }
      for (const [k, d] of n.items) if (!billed.items.has(k)) add('פריט שלא חויב', no, d, { info: true, was: `${num(d.qty)}${d.uom ? ` ${d.uom}` : ''}`, now: 'לא נמצא' });
    }
    if (!b.whole) add(EYE, '', null, { eye: true, text: 'סכום השורות שנקראו לא מגיע לסכום החשבונית. ייתכן ששורה לא נקראה' });
  }
  for (const n of notes) if (!seen.has(n.no)) {
    const m = at(n.date.slice(0, 7)); m.notes.push(n);
    if (m.bills.length) m.issues.push({ id: `|${n.no}||unbilled`, type: 'תעודה שלא חויבה', note: n.no, info: true, sum: 0, item: '', text: 'הועלתה ולא מופיעה בחשבונית. אולי תחויב בחודש הבא' });
  }
  for (const m of months.values()) m.notes.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
  return [...months.values()].filter(m => m.bills.length || m.notes.length).sort((a, b) => b.month.localeCompare(a.month));
}
export const num = n => n.toLocaleString('he-IL', { maximumFractionDigits: 2 });
