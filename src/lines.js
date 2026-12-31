// Reading the item rows of an invoice by its table: every number is matched to the column title above it ("כמות", "מחיר",
// 'סה"כ'), and every row must add up (quantity × unit price, less the line's discount = the line's total).
// A row whose quantity and price can't be told apart for certain is returned with sure = false and is not compared.
// Input: pages of text pieces { s, x0, x1, y, h } as fractions of the page. unit = the price before the discount, disc = the discount in %. Output rows also say where they are on the page.
const norm = s => String(s).replace(/[״”“„]/g, '"').replace(/[׳’`]/g, "'").replace(/''/g, '"').replace(/[\u200e\u200f\u202a-\u202e]/g, '');
const HEB = /[א-ת]/;
const flip = s => [...s].reverse().join('');
const NUM = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?$/;
const KIND = {
  total: /סה"?כ|סך|סכום|\btotal\b|\bamount\b/i, disc: /הנחה|\bdisc/i, price: /מחיר|\bprice\b/i, qty: /כמות|כמ'|\bqty\b|\bquantity\b/i,
  sku: /מק"?ט|קוד (?:פריט|מוצר)|מס' (?:פריט|מוצר)|ברקוד|\bsku\b|\bpart\b|\bcode\b/i, desc: /תיאור|תאור|שם (?:פריט|מוצר)|פירוט|\bdescription\b|\bitem\b/i,
};
const kindsOf = t => Object.keys(KIND).filter(k => KIND[k].test(t));
const mid = t => (t.x0 + t.x1) / 2;

// a text piece → its words, each with its own place (Hebrew runs right to left)
function wordsOf(it) {
  const s = norm(it.s), w = it.x1 - it.x0, rtl = HEB.test(s), out = [];
  for (const m of s.matchAll(/\S+/g)) {
    const a = m.index / s.length, b = (m.index + m[0].length) / s.length;
    out.push({ s: m[0], x0: rtl ? it.x1 - b * w : it.x0 + a * w, x1: rtl ? it.x1 - a * w : it.x0 + b * w, y: it.y, h: it.h });
  }
  return out;
}
function rowsOf(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => a.y - b.y)) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(it.y - r.y) <= Math.max(0.0035, r.h * 0.45)) r.items.push(it); else rows.push({ y: it.y, h: it.h || 0.012, items: [it] });
  }
  return rows.map(r => ({ y: r.y, h: Math.max(...r.items.map(i => i.h || 0.012)), words: r.items.flatMap(wordsOf).sort((a, b) => a.x0 - b.x0) }));
}
// The column titles of a row: words standing together are one title ("מחיר ליחידה", 'סה"כ מחיר').
function titlesOf(row) {
  const phrases = [];
  for (const w of row.words) { const p = phrases[phrases.length - 1]; if (p && w.x0 - p.x1 < 0.009) { p.words.push(w); p.x1 = Math.max(p.x1, w.x1); } else phrases.push({ x0: w.x0, x1: w.x1, words: [w] }); }
  const out = [];
  for (const p of phrases) {
    const t = (p.words.some(w => HEB.test(w.s)) ? [...p.words].reverse() : p.words).map(w => w.s).join(' '), k = kindsOf(t);
    if (!k.length) continue;
    if (k.length === 1) out.push({ kind: k[0], x0: p.x0, x1: p.x1 });
    else if (k.includes('total') && k.length === 2 && k.includes('price') && p.words.length <= 3) out.push({ kind: 'total', x0: p.x0, x1: p.x1 });
    else if (k.includes('disc') && k.length === 2 && k.includes('price') && p.words.length <= 4) out.push({ kind: /אחרי|לאחר/.test(t) ? 'price' : /לפני/.test(t) ? 'list' : 'disc', x0: p.x0, x1: p.x1 });
    else for (const w of p.words) { const q = kindsOf(w.s); if (q.length) out.push({ kind: q[0], x0: w.x0, x1: w.x1 }); }
  }
  return out;
}
const isHead = ts => ts.some(t => t.kind === 'qty') && ts.some(t => ['price', 'list', 'total'].includes(t.kind));
const near = (w, titles, ...kinds) => Math.min(1, ...titles.filter(t => kinds.includes(t.kind)).map(t => (mid(w) >= t.x0 && mid(w) <= t.x1 ? 0 : Math.min(Math.abs(mid(w) - mid(t)), Math.abs(w.x0 - t.x0), Math.abs(w.x1 - t.x1)))));
const UNIT = /^(יח'?|יחידה|יחידות|מטר|מ'|מטרים|ק"מ|ק"ג|קג|גליל|גלילים|חבילה|קרטון|אריזה|סט|זוג|PCS|EA|M|MTR|KG|SET)$/i;
const JUNK = /^(ILS|NIS|ש"?ח|₪|\*|%)$/i;
const SKU = /^[A-Za-z0-9][A-Za-z0-9\-./+]{2,24}$/;

export function parseItemRow(row, titles = []) {
  const words = row.words.map((w, i) => { const c = w.s.replace(/[₪%]/g, ''); return { ...w, i, pct: /%/.test(w.s), v: NUM.test(c) ? Number(c.replace(/,/g, '')) : NaN, dec: /\.\d/.test(c) }; }).filter(w => w.s !== '₪');
  const nums = words.filter(w => !isNaN(w.v) && w.v > 0), head = isHead(titles) && titles.some(t => t.kind === 'price' || t.kind === 'list');
  let best = null;
  for (const t of nums) {
    if (t.pct || !(t.dec || t.v >= 1000)) continue;                       // money has agorot
    for (const q of nums) for (const u of nums) {
      if (q === u || q === t || u === t || q.pct || u.pct || q.v > 100000) continue;
      if (!u.dec && !(head && near(u, titles, 'price', 'list') < 0.03)) continue;
      const full = q.v * u.v, r = t.v / full, eps = 0.006 * q.v + 0.011;    // the unit price is rounded to agorot
      let off = null, ok = Math.abs(full - t.v) <= Math.max(eps, 0.0005 * t.v) ? 'exact' : '';
      if (!ok && r > 0.1 && r < 1) for (const d of nums) if (d !== q && d !== u && d !== t && d.v < 100 && Math.abs(full * (1 - d.v / 100) - t.v) <= Math.max(eps, 0.002 * t.v)) { ok = 'disc'; off = d; break; }
      if (!ok && r >= 0.75 && r < 1) ok = 'loose';
      if (!ok) continue;
      // with column titles: how far each number is from its own title. Without: the unit price stands next to the total.
      let cost = ok === 'exact' ? 0 : ok === 'disc' ? 0.004 : 0.2;
      if (head) cost += near(q, titles, 'qty') + near(u, titles, 'price', 'list') + near(t, titles, 'total');
      else cost += (Math.abs(mid(u) - mid(t)) < Math.abs(mid(q) - mid(t)) ? 0 : 0.1) + (Number.isInteger(q.v) ? 0 : 0.06) + (Number.isInteger(u.v) ? 0.03 : 0);
      if (!best || cost < best.cost) best = { q, u, t, cost, ok, off };
    }
  }
  if (!best) return null;
  const { q, u, t, ok, off } = best;
  // the invoice may show both the price before the discount and the net one: keep both
  let list = u, disc = off ? off.v : 0;
  if (ok === 'exact') for (const w of nums) for (const d of nums) if (!disc && w.v > u.v && ![q, u, t, d].includes(w) && ![q, u, t].includes(d) && d.v < 100 && (d.pct || !head || near(d, titles, 'disc') < 0.04) && (!head || near(w, titles, 'price', 'list') < 0.04) && Math.abs(w.v * (1 - d.v / 100) - u.v) <= 0.011) { list = w; disc = d.v; }
  const sure = ok !== 'loose' && (q.v === u.v || (head
    ? near(q, titles, 'qty') < near(q, titles, 'price', 'list') && near(u, titles, 'price', 'list') < near(u, titles, 'qty') && near(q, titles, 'qty') < 0.08 && near(u, titles, 'price', 'list') < 0.08
    : Number.isInteger(q.v) && !Number.isInteger(u.v) && Math.abs(mid(u) - mid(t)) < Math.abs(mid(q) - mid(t))));
  const used = new Set([q.i, u.i, t.i, list.i, off?.i]);
  const codes = words.filter(w => !used.has(w.i) && SKU.test(w.s) && /\d{3,}/.test(w.s) && !/^\d+\.\d{2}$/.test(w.s) && !/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(w.s));
  const under = titles.some(x => x.kind === 'sku') ? words.filter(w => !used.has(w.i) && SKU.test(w.s) && /\d/.test(w.s) && near(w, titles, 'sku') < 0.05).sort((a, b) => near(a, titles, 'sku') - near(b, titles, 'sku'))[0] : null;
  const sku = under || codes.find(w => w.s.length >= 5) || null;
  const unit = words.find(w => !used.has(w.i) && UNIT.test(w.s))?.s || '';
  // Hebrew reads right to left; runs of Latin words and numbers inside it stay left to right
  const rest = words.filter(w => !used.has(w.i) && w !== sku && !JUNK.test(w.s) && !UNIT.test(w.s) && isNaN(w.v)), rtl = rest.some(w => HEB.test(w.s));
  const desc = []; if (rtl) { let run = []; for (const w of [...rest].reverse()) { if (HEB.test(w.s)) { desc.push(...run.reverse(), w.s); run = []; } else run.push(w.s); } desc.push(...run.reverse()); } else desc.push(...rest.map(w => w.s));
  if (!sku && !desc.length) return null;
  const r4 = n => Math.round(n * 1e4) / 1e4, box = w => [r4(w.x0), r4(w.x1)];
  return { sku: sku?.s || '', desc: desc.join(' ').slice(0, 120), qty: q.v, unit: list.v, disc, total: t.v, uom: unit, sure, at: { y: r4(row.y), h: r4(row.h), q: box(q), u: box(list), t: box(t) } };
}

export function parseTable(pages) {
  // some files keep Hebrew backwards
  const all = pages.flat().map(i => norm(i.s)).join(' '), back = !/כמות|מחיר/.test(all) && /תומכ|ריחמ/.test(all);
  const out = []; let titles = [];
  pages.forEach((items, p) => {
    const rows = rowsOf(back ? items.map(i => ({ ...i, s: HEB.test(i.s) ? flip(i.s).replace(/[A-Za-z0-9.,/%-]+/g, flip) : i.s })) : items);
    rows.forEach((row, n) => {
      const own = titlesOf(row);
      if (isHead(own) || (own.length >= 2 && own.some(t => ['price', 'qty'].includes(t.kind)) && row.words.every(w => !NUM.test(w.s)))) {
        // a title may be written on two lines
        const more = [rows[n - 1], rows[n + 1]].filter(r => r && Math.abs(r.y - row.y) < 0.022 && r.words.every(w => !NUM.test(w.s))).flatMap(titlesOf).filter(t => !own.some(o => o.kind === t.kind));
        if (isHead([...own, ...more])) { titles = [...own, ...more]; return; }
      }
      const r = parseItemRow(row, titles);
      if (r) out.push({ ...r, at: { ...r.at, p: p + 1 } });
    });
  });
  return out;
}

// ---------- Delivery notes ----------
// A line of a delivery note, or of a monthly invoice that says on every line which note it came from. A note may have no prices,
// so a line is also read by its catalogue number and the quantity under the "כמות" title. price = for one unit, after the discount.
const DOC = /(?<![A-Z0-9])[A-Z]{2}\d{8,}(?!\d)/g;
const textOf = row => row.words.map(w => w.s).join(' ');
function goodsRow(row, titles) {
  const words = row.words.map(w => ({ ...w, s: w.s.replace(/^(\d[\d,.]*)-$/, '-$1') })), note = textOf(row).match(DOC)?.[0] || '';
  const rest = words.filter(w => !DOC.test(w.s) || (DOC.lastIndex = 0)); DOC.lastIndex = 0;
  const r = parseItemRow({ ...row, words: rest }, titles);
  if (r) return { note, sku: r.sku, desc: r.desc, qty: r.qty, uom: r.uom, price: r.total / r.qty, list: r.unit, total: r.total, sure: r.sure };
  const v = w => { const c = w.s.replace(/[₪%]/g, ''); return NUM.test(c) ? Number(c.replace(/,/g, '')) : NaN; };
  const closest = (kinds, max, not = []) => rest.filter(w => !not.includes(w) && !isNaN(v(w)) && near(w, titles, ...kinds) < max).sort((a, b) => near(a, titles, ...kinds) - near(b, titles, ...kinds))[0];
  if (!titles.some(t => t.kind === 'qty')) return null;
  const code = rest.filter(w => SKU.test(w.s) && /\d/.test(w.s) && !/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(w.s));
  const sku = code.filter(w => near(w, titles, 'sku') < 0.06).sort((a, b) => near(a, titles, 'sku') - near(b, titles, 'sku'))[0] || (titles.some(t => t.kind === 'sku') ? null : code.find(w => w.s.length >= 5));
  const qty = closest(['qty'], 0.05, [sku]); if (!qty) return null;
  const total = closest(['total'], 0.09, [sku, qty]), price = closest(['price'], 0.05, [sku, qty, total]);
  const said = rest.filter(w => ![sku, qty, total, price].includes(w) && isNaN(v(w)) && w.s !== '-' && !JUNK.test(w.s) && !UNIT.test(w.s)), desc = (said.some(w => HEB.test(w.s)) ? said.reverse() : said).map(w => w.s).join(' ').slice(0, 120);
  if (!sku && !HEB.test(desc)) return null;
  const t = total ? v(total) : null, minus = t < 0 || /^RT/.test(note) || rest.some(w => w.s === '-' && Math.abs(w.x1 - qty.x0) < 0.02);   // goods sent back
  const q = minus ? -Math.abs(v(qty)) : v(qty);
  return { note, sku: sku?.s || '', desc, qty: q, uom: rest.find(w => UNIT.test(w.s))?.s || '', price: t && q ? Math.abs(t / q) : null, list: price ? v(price) : null, total: minus && t ? -Math.abs(t) : t, sure: !!sku && q !== 0 };
}
const DATE = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d\d|\d\d)(?!\d)/;
const isoOf = m => { if (!m || +m[1] > 31 || +m[2] > 12) return ''; return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; };
// → one entry for each page: the document's own number and date, and its lines
export function parseGoods(pages) {
  const all = pages.flat().map(i => norm(i.s)).join(' '), back = !/כמות|מחיר/.test(all) && /תומכ|ריחמ/.test(all); let titles = [];
  return pages.map(items => {
    const rows = rowsOf(back ? items.map(i => ({ ...i, s: HEB.test(i.s) ? flip(i.s).replace(/[A-Za-z0-9.,/%-]+/g, flip) : i.s })) : items), lines = [], head = []; let on = false;
    rows.forEach((row, n) => {
      const own = titlesOf(row), plain = row.words.every(w => !NUM.test(w.s));
      if (plain && own.length >= 2 && own.some(t => t.kind === 'qty') && own.some(t => ['sku', 'desc', 'price', 'total'].includes(t.kind))) {
        titles = [...own, ...[rows[n - 1], rows[n + 1]].filter(r => r && Math.abs(r.y - row.y) < 0.022 && r.words.every(w => !NUM.test(w.s))).flatMap(titlesOf).filter(t => !own.some(o => o.kind === t.kind))]; on = true; return;
      }
      if (!on) head.push(textOf(row));
      const r = on && goodsRow(row, titles); if (r) lines.push(r);
    });
    const top = head.join(' '), nos = top.match(DOC) || [], dated = head.filter(t => DATE.test(t));
    return { no: nos.find(x => x.startsWith('SH')) || nos[0] || '', date: isoOf((dated.find(t => /תאריך/.test(t) && !/הדפסה|לתשלום|ערך/.test(t)) || dated.find(t => !/הדפסה|לתשלום/.test(t)) || dated[0] || '').match(DATE)), lines };
  });
}
