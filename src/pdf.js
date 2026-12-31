// Reading invoice PDFs in the browser: finds the invoice date (and total, when it can) in the PDF's text.
// pdf.js is loaded only when an invoice is actually read.
import { parseTable, parseGoods } from './lines.js';
let lib;
async function pdfjs() {
  if (!lib) {
    const m = await import('pdfjs-dist');
    // Bundled as a .js module worker, so any static host serves it with the right type.
    m.GlobalWorkerOptions.workerPort = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' }); lib = m;
  }
  return lib;
}

const pad = n => String(n).padStart(2, '0');
function toDay(d, m, y) {
  y = +y < 100 ? 2000 + +y : +y; d = +d; m = +m;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
// All dates in the text, in order: 03/11/2026, 3.11.26, 2026-11-03.
function datesIn(t) {
  const out = [];
  const re = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})([./-])(\d{1,2})\5(\d{2,4})/g;
  let m; while ((m = re.exec(t))) { const k = m[1] ? toDay(m[3], m[2], m[1]) : toDay(m[4], m[6], m[7]); if (k) out.push({ k, at: m.index }); }
  return out;
}
// max / min (YYYY-MM-DD): an invoice can't be dated after the email that brought it, nor years before it.
export function readInvoiceText(text, { max, min } = {}) {
  const t = text.replace(/\s+/g, ' ');
  const all = datesIn(t).filter(x => (!max || x.k <= max) && (!min || x.k >= min));
  // Prefer a date right after a "date" label; otherwise the first date in the document.
  const label = /(תאריך(?: החשבונית| הפקה| מסמך)?|Invoice date|Date)\s*:?\s*/gi;
  let date = null, m;
  while (!date && (m = label.exec(t))) { const near = all.find(x => x.at >= m.index && x.at - m.index < 40); if (near) date = near.k; }
  if (!date && all.length) date = all[0].k;
  const all2 = vatTotal(t); if (all2) return { date, amount: all2, amountSure: true };
  // the total including VAT: a money-shaped number (agorot or thousands commas, under ₪10M) after a total label.
  // "to pay" / "including VAT" wins; a total "before VAT" / "without VAT" / a VAT line is never it; otherwise the largest total.
  // (a table header "Total" followed by a catalogue number is not a total, nor is a date or a customer number)
  const re = /(סה["״]?כ|סך הכל|סך הכול|לתשלום|Total|Amount due|Grand total)([^\d]{0,22})(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{1,2}|\d{1,7})(?![\d,./-])/gi;
  const found = []; let x;
  while ((x = re.exec(t))) {
    const v = Number(x[3].replace(/,/g, '')), mid = x[2];
    if (!(v > 0 && v < 1e7)) continue;
    if (/[A-Za-z]$/.test(mid)) continue;  // GE674605: a catalogue number under the column title, not a total
    if (/עד\s*:?\s*$|מס['.]|לקוח/.test(mid) || /^\s*(?:מס['.]|לקוח|:|%)/.test(t.slice(re.lastIndex))) continue;
    if (NOT_FINAL.test(mid)) continue;
    found.push({ v, best: FINAL.test(x[1] + mid) });
  }
  const pick = found.filter(f => f.best), tot = pick.length ? pick[pick.length - 1] : found.sort((a, b) => b.v - a.v)[0];
  return { date, amount: tot ? tot.v : null, amountSure: !!pick.length };
}
const NOT_FINAL = /לפני|ללא|בלי|נטו|before|excl|without|net\b|^\s*מע["״]?מ\s*[\d:]|VAT\s*\d/i, FINAL = /תשלום|כולל|incl|due|grand|paid/i;
const MONEY = /(?<![\d.,/-])(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{2})(?![\d,/]|\.\d)/g;
// The surest total: the document itself holds "before VAT", the VAT, and their sum. The largest such sum is the invoice's total.
export function vatTotal(t) {
  const n = [...new Set([...t.matchAll(MONEY)].map(m => Math.round(Number(m[1].replace(/,/g, '')) * 100)))].filter(v => v > 0 && v < 1e9).sort((a, b) => b - a), has = new Set(n);
  const near = (v, by) => { for (let d = 0; d <= by; d++) { if (has.has(v - d)) return v - d; if (has.has(v + d)) return v + d; } return 0; };
  for (const T of n) for (const rate of [0.18, 0.17]) {
    const net = near(Math.round(T / (1 + rate)), 3); if (!net || net === T) continue;
    const vat = near(T - net, 2); if (vat && Math.abs(vat - net * rate) <= 4) return T / 100;
  }
  return 0;
}
// The number standing on the same line as a "total" label, wherever the file put it in its text (in Hebrew files it often comes first).
export function rowTotal(items) {
  const rows = [];
  for (const i of items) { if (!i.str.trim()) continue; const y = i.transform[5], x = i.transform[4], r = rows.find(r => Math.abs(r.y - y) < 3); const c = { s: i.str, a: x, b: x + (i.width || 0) }; r ? r.c.push(c) : rows.push({ y, c: [c] }); }
  const out = [];
  for (const r of rows) {
    r.c.sort((p, q) => q.a - p.a);
    const words = r.c.map(c => c.s).join(' ').replace(/ ?(["״]) ?/g, '$1');
    if (!/סה["״]?כ|סך הכל|סך הכול|לתשלום|תקבולים|בסך .*יגבה|total|amount due/i.test(words) || (NOT_FINAL.test(words) && !/בסך .*יגבה/.test(words))) continue;
    const nums = r.c.flatMap(c => [...c.s.matchAll(MONEY)].map(m => Number(m[1].replace(/,/g, '')))).filter(v => v > 0 && v < 1e7);
    // one number on the line, or the same one twice: a line of a table has several
    if (new Set(nums).size === 1) out.push({ v: nums[0], best: FINAL.test(words) || /סה["״]?כ חשבונית|סה["״]?כ חשבוניות|תקבולים|בסך .*יגבה/.test(words) });
  }
  const best = out.filter(o => o.best), top = l => l.reduce((m, o) => Math.max(m, o.v), 0);
  return best.length ? { v: top(best), sure: true } : out.length ? { v: top(out), sure: false } : null;
}
export async function readInvoicePdf(blob, bounds) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const pages = []; // the first two pages, and the last ones, where a long invoice has its total
  for (let i = 1; i <= doc.numPages; i++) if (i <= 2 || i > doc.numPages - 2) pages.push((await (await doc.getPage(i)).getTextContent()).items);
  let logos = [];
  try { logos = await logoPrints(await doc.getPage(1)); } catch { /* no images, or the browser can't draw them */ }
  return { ...readPages(pages, bounds), logos };
}
// Some bills place every digit separately: digits standing side by side on a line are put back into numbers, from the top of the page down.
function glued(items) {
  const one = items.filter(i => /^[\d.,/-]$/.test(i.str)).sort((p, q) => q.transform[5] - p.transform[5] || p.transform[4] - q.transform[4]), out = [];
  for (const i of one) {
    const l = out.at(-1), x = i.transform[4], y = i.transform[5], w = i.width || 5;
    if (l && Math.abs(l.transform[5] - y) < 1) {
      if (x - l.last < 0.5 && l.str.endsWith(i.str)) continue; // drawn twice, to look bold
      if (x - l.end < 1.5) { l.str += i.str; l.last = x; l.end = x + w; l.width = l.end - l.transform[4]; continue; }
    }
    out.push({ str: i.str, last: x, end: x + w, width: w, transform: [0, 0, 0, 0, x, y] });
  }
  return out.filter(o => o.str.length > 3);
}
export function readPages(pages, bounds) {
  const join = l => l.map(p => p.map(x => x.str).join(' ')).join(' '), text = join(pages.slice(0, 2));
  const all = pages.flatMap((p, i) => p.map(x => ({ ...x, transform: [0, 0, 0, 0, x.transform[4], x.transform[5] - i * 5000] })));
  const loose = glued(all), whole = `${join(pages)} ${loose.map(x => x.str).join(' ')}`;
  const r = { ...readInvoiceText(text, bounds), text: text.replace(/\s+/g, ' ').trim().slice(0, 6000) }, v = vatTotal(whole.replace(/\s+/g, ' '));
  // a total in pounds, euros or dollars is not shekels
  r.foreign = /[£€$]\s?\d|\d\s?[£€$]/.test(whole) && !/₪|ש["״]ח|ILS|NIS/.test(whole);
  r.names = [...new Set(whole.match(/(?<![A-Z0-9])[A-Z]{2}\d{8,}(?!\d)/g) || [])]; // document numbers named in it (a receipt lists the invoices it pays)
  if (loose.length > 3) r.date = readInvoiceText(loose.map(x => x.str).join(' '), bounds).date || r.date;
  if (v) return { ...r, amount: v, amountSure: true };
  const row = rowTotal(all.concat(loose));
  return row && (row.sure || !r.amountSure) ? { ...r, amount: row.v, amountSure: row.sure } : r;
}

// ---------- Item lines (for comparing invoices) ----------
export const readInvoiceLines = async blob => parseTable(await placedText(blob));
// A delivery note, or the monthly invoice that lists the notes: { pages, text }. No text at all = a scanned picture.
export async function readGoods(blob) {
  const pages = await placedText(blob);
  return { pages: parseGoods(pages), text: pages.flat().map(x => x.s).join(' ').slice(0, 4000) };
}
async function placedText(blob) {
  const { getDocument, Util } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise, pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {  // a monthly invoice can be many pages long
    const page = await doc.getPage(i), v = page.getViewport({ scale: 1 });
    pages.push((await page.getTextContent()).items.filter(x => x.str.trim()).map(x => {
      const m = Util.transform(v.transform, x.transform), h = Math.hypot(m[2], m[3]) || 10;
      return { s: x.str, x0: m[4] / v.width, x1: (m[4] + x.width) / v.width, y: m[5] / v.height, h: h / v.height };
    }));
  }
  return pages;
}

// ---------- Logos ----------
// A logo is an image inside the PDF. Each image on the first page gets a fingerprint (a 64-bit difference hash):
// the same logo gives the same or a very close fingerprint on every invoice of that business, whatever its size.
async function imageOf(page, name) {
  const store = name.startsWith('g_') ? page.commonObjs : page.objs;
  return await Promise.race([new Promise(r => store.get(name, r)), new Promise(r => setTimeout(() => r(null), 3000))]);
}
function grayGrid(img, w = 9, h = 8) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  let src = img.bitmap;
  if (!src && img.data) {
    const n = img.width * img.height, rgba = new Uint8ClampedArray(n * 4), d = img.data;
    if (img.kind === 3 || d.length === n * 4) rgba.set(d.subarray ? d.subarray(0, n * 4) : d.slice(0, n * 4));
    else if (img.kind === 2 || d.length === n * 3) for (let i = 0; i < n; i++) { rgba[i * 4] = d[i * 3]; rgba[i * 4 + 1] = d[i * 3 + 1]; rgba[i * 4 + 2] = d[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
    else if (img.kind === 1) { const row = (img.width + 7) >> 3; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const v = (d[y * row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0; const i = (y * img.width + x) * 4; rgba[i] = rgba[i + 1] = rgba[i + 2] = v; rgba[i + 3] = 255; } }
    else return null;
    const full = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(img.width, img.height) : Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    full.getContext('2d').putImageData(new ImageData(rgba, img.width, img.height), 0, 0); src = full;
  }
  if (!src) return null;
  g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, out = [];
  for (let i = 0; i < w * h; i++) out.push(px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114);
  return out;
}
export function dHash(gray, w = 9, h = 8) {
  let bits = '', varied = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) { const a = gray[y * w + x], b = gray[y * w + x + 1]; bits += a > b ? '1' : '0'; if (Math.abs(a - b) > 6) varied++; }
  if (varied < 4) return null; // a blank or one-colour image (a line, a background) is no logo
  let hex = ''; for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}
async function logoPrints(page) {
  const { OPS } = await pdfjs();
  const ops = await page.getOperatorList(), seen = new Set(), out = [];
  for (let i = 0; i < ops.fnArray.length && out.length < 4; i++) {
    const fn = ops.fnArray[i];
    let img;
    if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
      const name = ops.argsArray[i][0]; if (seen.has(name)) continue; seen.add(name);
      img = await imageOf(page, name);
    } else if (fn === OPS.paintInlineImageXObject) img = ops.argsArray[i][0];
    else continue;
    if (!img || img.width < 24 || img.height < 12 || img.width * img.height > 4e6) continue; // icons too small, full-page scans too big
    const r = img.width / img.height; if (r > 12 || r < 1 / 6) continue; // lines and strips
    const gray = grayGrid(img), h = gray && dHash(gray);
    if (h && !out.includes(h)) out.push(h);
  }
  return out;
}

// A small real PDF for the demo (Latin text only, built by hand).
export function demoPdf(lines, logoSeed) {
  const esc = s => s.replace(/[\\()]/g, '\\$&');
  const W = 48, H = 32;
  // a line with five or more parts (two spaces between them) is a table row, printed in columns
  const COLS = [0, 110, 270, 320, 370, 420];
  const row = l => { const c = l.split(/\s{2,}/); return c.length < 5 ? `0 -26 Td (${esc(l)}) Tj` : `0 -26 Td ${c.map((x, i) => `${i ? COLS[i] - COLS[i - 1] : 0} 0 Td (${esc(x)}) Tj`).join(' ')} ${-COLS[c.length - 1]} 0 Td`; };
  let body = `BT /F1 22 Tf 60 760 Td (${esc(lines[0])}) Tj /F1 13 Tf ${lines.slice(1).map(row).join(' ')} ET`;
  let img = '';
  if (logoSeed) {
    // a simple coloured mark that is the same for every invoice of this business
    let h = 0; for (const c of logoSeed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const col = [h & 255, (h >> 8) & 255, (h >> 16) & 255];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const on = ((x * (3 + (h % 5)) + y * (2 + ((h >> 3) % 4)) + (h % 17)) % 13) < 6 || (x > W * ((h % 7) / 10 + 0.2) && y > H / 2);
      for (const v of on ? col : [255, 255, 255]) img += String.fromCharCode(v);
    }
    body = `q 96 0 0 64 440 740 cm /Im1 Do Q ` + body;
  }
  const res = logoSeed ? '<< /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> >>' : '<< /Font << /F1 4 0 R >> >>';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${res} /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`];
  if (logoSeed) objs.push(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${img.length} >>\nstream\n${img}\nendstream`);
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new Blob([Uint8Array.from(pdf, c => c.charCodeAt(0) & 255)], { type: 'application/pdf' });
}

// Pictures of the first pages, for a preview that works the same on every phone (iPhone shows only page 1 of a PDF in a frame).
export async function pdfPages(blob, max = 3, width = 900, first = []) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const out = [], nos = first.length ? [...new Set(first)].filter(n => n <= doc.numPages) : Array.from({ length: Math.min(doc.numPages, max) }, (_, i) => i + 1);
  for (const i of nos) {
    const page = await doc.getPage(i), v0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: width / v0.width });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push(c.toDataURL('image/jpeg', 0.85));
  }
  return { pages: out, nos, total: doc.numPages };
}
