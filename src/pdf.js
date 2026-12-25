// Reading invoice PDFs in the browser: finds the invoice date (and total, when it can) in the PDF's text.
// pdf.js is loaded only when an invoice is actually read.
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
  const re = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/g;
  let m; while ((m = re.exec(t))) { const k = m[1] ? toDay(m[3], m[2], m[1]) : toDay(m[4], m[5], m[6]); if (k) out.push({ k, at: m.index }); }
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
  // the total including VAT: a money-shaped number (agorot or thousands commas, under ₪10M) after a total label.
  // "to pay" / "including VAT" wins; a total "before VAT" / "without VAT" / a VAT line is never it; otherwise the largest total.
  // (a table header "Total" followed by a catalogue number is not a total)
  const re = /(סה["״]?כ|סך הכל|סך הכול|לתשלום|Total|Amount due|Grand total)([^\d]{0,22})(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{1,2}|\d{1,7})(?![\d,.])/gi;
  const found = []; let x;
  while ((x = re.exec(t))) {
    const v = Number(x[3].replace(/,/g, '')), mid = x[2];
    if (!(v > 0 && v < 1e7)) continue;
    if (/לפני|ללא|בלי|נטו|before|excl|without|net\b|^\s*מע["״]?מ\s*[\d:]|VAT\s*\d/i.test(mid)) continue;
    found.push({ v, best: /תשלום|כולל|incl|due|grand/i.test(x[1] + mid) });
  }
  const pick = found.filter(f => f.best), tot = pick.length ? pick[pick.length - 1] : found.sort((a, b) => b.v - a.v)[0];
  return { date, amount: tot ? tot.v : null, amountSure: !!pick.length };
}
export async function readInvoicePdf(blob, bounds) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  let text = '';
  for (let i = 1; i <= Math.min(doc.numPages, 2); i++) text += ' ' + (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ');
  let logos = [];
  try { logos = await logoPrints(await doc.getPage(1)); } catch { /* no images, or the browser can't draw them */ }
  return { ...readInvoiceText(text, bounds), logos, text: text.replace(/\s+/g, ' ').trim().slice(0, 6000) };
}

// ---------- Item lines (for the price comparison) ----------
// Rows of the invoice's table: the text pieces are grouped by their height on the page, then each row is read for a
// catalogue number (מק"ט), a description, a quantity, a unit price and a line total (quantity × unit ≈ total).
export async function readInvoiceLines(blob) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const rows = [];
  for (let i = 1; i <= Math.min(doc.numPages, 4); i++) {
    const items = (await (await doc.getPage(i)).getTextContent()).items.filter(x => x.str.trim());
    const byY = new Map();
    for (const it of items) { const y = Math.round(it.transform[5] / 3) * 3 + i * 10000; byY.set(y, [...(byY.get(y) || []), it]); }
    [...byY.entries()].sort((a, b) => (Math.floor(a[0] / 10000) - Math.floor(b[0] / 10000)) || b[0] - a[0])  // page by page, top to bottom
      .forEach(([, its]) => rows.push(its.sort((a, b) => a.transform[4] - b.transform[4]).map(x => x.str.trim()).join('  ')));
  }
  return rows.map(parseItemRow).filter(Boolean);
}
const NUM = /^-?\d{1,3}(?:,\d{3})*(?:\.\d{1,3})?$|^-?\d+(?:\.\d{1,3})?$/;
export function parseItemRow(row) {
  const toks = row.replace(/[₪]/g, ' ').split(/\s+/).filter(Boolean);
  const nums = toks.map((t, i) => ({ t, i, v: NUM.test(t) ? Number(t.replace(/,/g, '')) : NaN })).filter(x => !isNaN(x.v));
  // quantity × unit price ≈ line total (up to 25% off for a discount on the line)
  let best = null;
  for (const q of nums) for (const u of nums) for (const t of nums) {
    if (q.i === u.i || u.i === t.i || q.i === t.i || q.v <= 0 || q.v > 10000 || u.v <= 0 || t.v <= 0) continue;
    if (!/\./.test(u.t) && !/\./.test(t.t) && u.v < 1000) continue;  // money has agorot
    const r = t.v / (q.v * u.v);
    if (r > 1.005 || r < 0.75) continue;
    const score = Math.abs(1 - r) + (Number.isInteger(q.v) ? 0 : 0.2);
    if (!best || score < best.score) best = { q, u, t, score };
  }
  if (!best) return null;
  const used = new Set([best.q.i, best.u.i, best.t.i]);
  // a catalogue number: letters and digits with at least 5 digits in a row, not one of the money numbers
  const skuTok = toks.find((t, i) => !used.has(i) && /\d{3,}/.test(t) && t.length >= 5 && !/\.\d{2}$/.test(t) && /^[A-Za-z0-9][A-Za-z0-9\-./+]{3,24}$/.test(t));
  const junk = /^(ILS|NIS|ש["״]?ח|₪|יח['׳]?|יחידה|יחידות|ייי|מטר|מ['׳]|PCS|EA|\*)$/i;
  const desc = toks.filter((t, i) => !used.has(i) && t !== skuTok && !junk.test(t) && !(NUM.test(t) && !/[A-Za-zא-ת]/.test(t))).join(' ').replace(/\s{2,}/g, ' ').trim();
  if (!desc && !skuTok) return null;
  return { sku: skuTok || '', desc: desc.slice(0, 120), qty: best.q.v, unit: best.u.v, total: best.t.v };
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
  let body = `BT /F1 22 Tf 60 760 Td (${esc(lines[0])}) Tj /F1 13 Tf ${lines.slice(1).map(l => `0 -26 Td (${esc(l)}) Tj`).join(' ')} ET`;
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
export async function pdfPages(blob, max = 3, width = 900) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
    const page = await doc.getPage(i), v0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: width / v0.width });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push(c.toDataURL('image/jpeg', 0.85));
  }
  return { pages: out, total: doc.numPages };
}
