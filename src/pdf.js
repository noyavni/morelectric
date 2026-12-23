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
  const tot = /(סה"כ לתשלום|סה״כ לתשלום|סה"כ|סה״כ|Total)[^\d]{0,15}([\d,]+(?:\.\d{1,2})?)/i.exec(t);
  return { date, amount: tot ? Number(tot[2].replace(/,/g, '')) : null };
}
export async function readInvoicePdf(blob, bounds) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  let text = '';
  for (let i = 1; i <= Math.min(doc.numPages, 2); i++) text += ' ' + (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ');
  return { ...readInvoiceText(text, bounds), text: text.replace(/\s+/g, ' ').trim().slice(0, 6000) };
}

// A small real PDF for the demo (Latin text only, built by hand).
export function demoPdf(lines) {
  const esc = s => s.replace(/[\\()]/g, '\\$&');
  const body = `BT /F1 22 Tf 60 760 Td (${esc(lines[0])}) Tj /F1 13 Tf ${lines.slice(1).map(l => `0 -26 Td (${esc(l)}) Tj`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`];
  let pdf = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new Blob([pdf], { type: 'application/pdf' });
}
