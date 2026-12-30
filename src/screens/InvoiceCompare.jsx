import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as store from '../store.js';
import { ItemPhoto } from '../itemPhotos.jsx';
import { Sheet, useToast, SupplierTabs } from '../components.jsx';
import { money, invKindOf, invTopicOf } from '../util.js';
import { discountPdf, refundPdf, sharePdf } from '../report.js';
import { searchInvoices, folderNamesOf } from './Invoices.jsx';

// Comparing item prices between the owner's own invoices, by catalogue number (מק"ט).
// Items are read from each PDF on the device and kept there (localStorage); nothing goes to outside services.
export const VAT = 0.18;
const MIN_DIFF = 0.005;
const saved = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };
const r2 = n => Math.round(n * 100) / 100;
const dmy = d => d.split('-').reverse().join('.');
const monthOf = d => d.slice(0, 7);
const heMonth = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
const pct = x => `${Math.abs(x) < 0.01 ? (Math.abs(x) * 100).toFixed(1) : Math.round(Math.abs(x) * 100)}%`;
// A price change that is clear at a glance: a red arrow up, a green arrow down.
const SAME = 0.005;
export function Change({ v, big }) {
  const dir = v >= SAME ? 'up' : v <= -SAME ? 'down' : 'same';
  if (dir === 'same') return big ? <span className="chg same big">ללא שינוי</span> : <span className="chg same">=</span>;
  return <span className={`chg ${dir}${big ? ' big' : ''}`} aria-label={`${dir === 'up' ? 'התייקר' : 'הוזל'} ב-${pct(v)}`}><i aria-hidden="true">{dir === 'up' ? '▲' : '▼'}</i>{big && (dir === 'up' ? 'התייקר ' : 'הוזל ')}{pct(v)}</span>;
}
const EYE = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>;
// What one unit cost, before VAT: `net` after the line's discount (this is what is compared), `list` before it.
const exVat = (n, basis) => (basis === 'incl' ? n / (1 + VAT) : n);
const netOf = r => (r.total > 0 && r.qty > 0 ? r.total / r.qty : r.unit * (1 - (r.disc || 0) / 100));
const offOf = r => r.disc || (r.unit > 0 && netOf(r) < r.unit * 0.995 ? Math.round((1 - netOf(r) / r.unit) * 1000) / 10 : 0);
const uomOf = u => (/^(יח|PCS|EA)/i.test(u || '') ? 'יח' : /^(מטר|מ'|M$|MTR)/i.test(u || '') ? 'מטר' : u || '');
const FAR = 1.6;  // the same item at such a different price, before the discount too, is more likely a different unit or a wrong reading

// The same item across the invoices: the same catalogue number, exactly (the invoices are of one supplier).
// An item whose prices can't be trusted (`check` says why) is shown apart and never counted, until the owner confirms it.
const codeOf = r => { const k = store.skuKey(r.sku); return k.length >= 3 ? k : ''; };
// with byName, a line that has no catalogue number is known by its exact name
export const keyOf = (r, byName) => codeOf(r) || (byName && flat(r.desc).trim().length > 2 ? `~${flat(r.desc).trim()}` : '');
// the same document saved twice would be compared with itself
// for searching by name: ממ"ט = ממט, 3X2.5 = 3x2.5, NYY-325 = nyy325
const flat = s => String(s || '').toLowerCase().replace(/[×*]/g, 'x').replace(/["'״׳”“’`\-]/g, '');
export const wordsIn = q => flat(q).split(/\s+/).filter(Boolean);
export function copiesOf(invoices, data) {
  const seen = new Set(), out = new Set();
  for (const x of invoices) { const d = data[x.id]; if (!d?.rows?.length) continue; const k = x.date + JSON.stringify(d.rows.map(r => [r.sku, r.qty, r.total])); if (seen.has(k)) out.add(x.id); else seen.add(k); }
  return out;
}
// The line's discount in every month, and whether it changed from one month to another (half a point or more).
const DISC_STEP = 0.5;
const discOf = rows => { const d = rows.map(offOf); if (d.every(x => x === d[0])) return d[0]; const l = rows.reduce((t, r) => t + Math.max(r.unit, netOf(r)) * r.qty, 0), n = rows.reduce((t, r) => t + netOf(r) * r.qty, 0); return l > 0 ? Math.round((1 - n / l) * 1000) / 10 : 0; };
export const unsure = o => o.rows.some(r => !r.sure && !r.ok);
export function discounts(offers) {
  const by = new Map();
  for (const o of offers) if (!unsure(o)) { const m = monthOf(o.inv.date), g = by.get(m) || { rows: [], qty: 0, net: 0, list: 0 }; g.rows.push(...o.rows); g.qty += o.qty; g.net += o.price * o.qty; g.list += o.list * o.qty; by.set(m, g); }
  const months = [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([m, g]) => ({ m, off: discOf(g.rows), qty: g.qty, net: g.net / g.qty, list: g.list / g.qty }));
  months.forEach((x, i) => { x.was = i && Math.abs(x.off - months[i - 1].off) >= DISC_STEP ? months[i - 1].off : null; });
  // cut: the last month whose discount was bigger than today's, and every purchase since; gone: nothing is left of it
  const last = months[months.length - 1]; let n = months.length - 1;
  while (n >= 0 && months[n].off - last.off < DISC_STEP) n--;
  let cut = null;
  if (n >= 0) {
    const ref = months[n], since = months[n + 1].m;
    const rows = offers.filter(o => by.has(monthOf(o.inv.date)) && monthOf(o.inv.date) >= since && !unsure(o)).map(o => {
      // only what the smaller discount added: never more than the real rise, and without a rise of the list price
      const each = Math.max(0, Math.min(o.price - ref.net, o.price - o.list * (1 - ref.off / 100)));
      return { inv: o.inv, qty: o.qty, list: o.list, off: o.off, paid: o.price, each, lost: r2(each * o.qty) };
    }).reverse();
    cut = { times: months.slice(0, n + 1).filter(x => x.off >= DISC_STEP).length, off: ref.off, until: ref.m, since, was: ref.net, now: last.net, offNow: last.off, dearer: last.net > ref.net * (1 + SAME), rows, lost: r2(rows.reduce((t, x) => t + x.lost, 0)) };
  }
  const gone = cut && last.off < DISC_STEP ? cut : null;
  return { months, cut, gone, changed: months.some(x => x.was != null), first: months[0]?.off, last: last?.off, from: months[0]?.m, to: last?.m };
}
// ⚠ with what happened to the discount; red when it got smaller, solid red when it was cancelled.
function DiscWarn({ d }) {
  if (!d?.changed) return null;
  if (d.gone) { const g = d.gone;
    return <p className="disc-warn gone"><b aria-hidden="true">⚠</b> <span><b>ההנחה בוטלה.</b> הייתה {g.off}% ב{heMonth(g.until)}, ומ{heMonth(g.since)} אין הנחה.
      {g.dearer ? <> המחיר עלה מ-{money(r2(g.was))} ל-{money(r2(g.now))} ליחידה{g.lost >= 0.5 ? <>, ובגלל ביטול ההנחה שילמת כ-<b>{money(Math.round(g.lost))}</b> יותר</> : ''}.</> : ' המחיר הסופי לא עלה.'}</span></p>; }
  const diff = d.last - d.first, all = d.months.map(x => x.off);
  return <p className={`disc-warn${diff <= -DISC_STEP ? ' worse' : ''}`}><b aria-hidden="true">⚠</b> <span>{Math.abs(diff) < DISC_STEP ? `ההנחה השתנתה בין החודשים (${Math.min(...all)}% עד ${Math.max(...all)}%)`
    : <>ההנחה {diff < 0 ? 'ירדה' : 'עלתה'} מ-<b>{d.first}%</b> ל-<b>{d.last}%</b> (מ{heMonth(d.from)} ל{heMonth(d.to)})</>}</span></p>;
}
// The biggest price change in percent first, up or down (the number on the item's badge); then the widest gap between
// prices. Items with one purchase, or with an unconfirmed price, come last.
const rank = i => (i.offers.length < 2 || i.check ? -1 : Math.round(Math.abs(i.change) * 1000));
const byChange = (a, b) => rank(b) - rank(a) || (rank(a) < 0 ? 0 : b.max / b.min - a.max / a.min) || b.offers.length - a.offers.length || a.desc.localeCompare(b.desc, 'he');
// The item's name without what sticks to it on the line: the number of the delivery note, filler letters and stars, reversed brackets.
export const cleanName = s => String(s || '').replace(/(^|\s)[A-Z]{2}\d{8}(?=\s|$)/g, ' ').replace(/(^|\s)י{2,}(?=\s|$)/g, ' ').replace(/\*{2,}/g, ' ')
  .replace(/\)\s*([^()]*?)\s*\((?=\s|$)/g, '($1)').replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
export function matchItems(invoices, data, byName) {
  const groups = new Map(), copies = copiesOf(invoices, data);
  for (const inv of invoices) {
    const d = data[inv.id];
    if (copies.has(inv.id)) continue;
    (d?.rows || []).forEach((r, n) => {
      const net = exVat(netOf(r), d.basis), k = keyOf(r, byName);
      if (!(net > 0) || !k) return;
      const g = groups.get(k) || { key: k, sku: r.sku, desc: '', names: new Set(), by: new Map() };
      const said = cleanName(r.desc);
      g.names.add(said);
      if (said.length > g.desc.length) g.desc = said;
      const o = g.by.get(inv.id) || { inv, qty: 0, sum: 0, lists: 0, rows: [] }, q = r.qty || 1;  // twice on one invoice: the average price
      o.qty += q; o.sum += net * q; o.lists += exVat(Math.max(r.unit, netOf(r)), d.basis) * q; o.rows.push({ ...r, n }); g.by.set(inv.id, o); groups.set(k, g);
    });
  }
  return [...groups.values()].map(({ by, names, ...g }) => {
    const offers = [...by.values()].map(o => ({ inv: o.inv, qty: o.qty, price: o.sum / o.qty, list: o.lists / o.qty, off: discOf(o.rows), rows: o.rows, uom: uomOf(o.rows[0].uom) })).sort((a, b) => b.inv.date.localeCompare(a.inv.date));
    const ps = offers.map(o => o.price), ls = offers.map(o => o.list), min = Math.min(...ps), max = Math.max(...ps);
    // the change over time is between the average prices of the first and the last month
    const months = [...new Set(offers.map(o => monthOf(o.inv.date)))].sort(), from = months[0], to = months[months.length - 1];
    const avg = m => { const x = offers.filter(o => monthOf(o.inv.date) === m); return x.reduce((t, o) => t + o.price * o.qty, 0) / x.reduce((t, o) => t + o.qty, 0); };
    const all = offers.flatMap(o => o.rows), units = new Set(offers.map(o => o.uom).filter(Boolean));
    const check = offers.length < 2 || all.every(r => r.ok) ? '' : all.some(r => !r.sure && !r.ok) ? 'לא ברור מה הכמות ומה המחיר באחת החשבוניות'
      : units.size > 1 ? `יחידות שונות: ${[...units].join(' / ')}` : max / min > FAR && Math.max(...ls) / Math.min(...ls) > FAR ? 'הפרש חריג במחיר. אולי יחידת מידה או אריזה שונה' : '';
    return { ...g, words: flat(`${[...names].join(' ')} ${g.sku}`), offers, disc: discounts(offers), min, max, from, to, check, extra: check ? 0 : offers.reduce((t, o) => t + (o.price - min) * o.qty, 0), change: (from === to ? ps[0] / ps[ps.length - 1] : avg(to) / avg(from)) - 1 };
  }).sort(byChange);
}

export function CompareScreen({ profile }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  useEffect(() => { Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([l, r]) => setData({ l, r })).catch(e => { toast(e.message); setData({ l: [], r: {} }); }); }, []); // eslint-disable-line
  return <>
    <header className="top"><div className="bar"><div><h1>השוואת חשבוניות</h1><p>אותו פריט, מחיר שונה: לפי מק"ט</p></div></div></header>
    <main><SupplierTabs on="compare" />{data ? <InvoiceCompare profile={profile} invoices={data.l} rules={data.r} onAdd={inv => setData(d => ({ ...d, l: [...d.l, inv] }))}
      onAmount={(id, amount) => setData(d => ({ ...d, l: d.l.map(x => (x.id === id ? { ...x, amount } : x)) }))} /> : <div className="center muted">טוען…</div>}</main>
  </>;
}

// The items of each invoice, read from its PDF once and remembered on the device. data: invoice id → { rows, basis } | { busy } | { err }
export function useItems() {
  const [data, setData] = useState({});
  const put = (id, d) => setData(m => ({ ...m, [id]: d }));
  const keep = (id, rows, basis) => { put(id, { rows, basis }); try { localStorage.setItem(`mor-cmp2-${id}`, JSON.stringify({ rows, basis })); } catch { /* the device's storage is full: kept until the app closes */ } };
  const going = useRef({});
  const read = (inv, again) => (going.current[inv.id] ||= readNow(inv, again).finally(() => { delete going.current[inv.id]; }));
  const readNow = async (inv, again) => {
    const s = !again && saved(`mor-cmp2-${inv.id}`);
    if (s?.rows) { put(inv.id, { rows: s.rows, basis: s.basis || 'excl' }); return; }
    put(inv.id, { busy: true });
    try {
      const { readInvoiceLines } = await import('../pdf.js');
      const rows = await readInvoiceLines(await store.invoiceBlob(inv));
      // item prices that add up to the invoice's total include VAT
      const sum = rows.reduce((t, x) => t + x.total, 0);
      const basis = inv.amount && Math.abs(sum - inv.amount) / inv.amount < 0.02 ? 'incl' : 'excl';
      keep(inv.id, rows, basis);
    } catch (e) { put(inv.id, { err: e.message || 'הקריאה נכשלה' }); }
  };
  return { data, keep, read };
}

// Reads the given invoices one after the other; returns how many are left.
export function useReadAll(list, data, read) {
  const known = useRef(data); known.current = data;
  useEffect(() => {
    let off = false;
    (async () => { for (const x of list) { if (off) return; if (!known.current[x.id]) await read(x); } })();
    return () => { off = true; };
  }, [list]); // eslint-disable-line
  return list.filter(x => !data[x.id] || data[x.id].busy).length;
}

function InvoiceCompare({ profile, invoices, rules, onAdd, onAmount }) {
  const list = useMemo(() => [...invoices].sort((a, b) => b.date.localeCompare(a.date)), [invoices]);
  const names = useMemo(() => folderNamesOf(list, rules), [list, rules]);
  const nameOf = useMemo(() => x => names[x.id] || x.supplier || x.fileName || 'לא ידוע', [names]);
  const [ids, setIds] = useState(() => saved('mor-cmp-ids') || []);
  const chosen = ids.map(id => list.find(x => x.id === id)).filter(Boolean);
  const { data, keep, read } = useItems();
  const [picking, setPicking] = useState(() => !(saved('mor-cmp-ids') || []).length);
  const [item, setItem] = useState(null);   // the item whose history is open
  const [view, setView] = useState(null), [show, setShow] = useState('both'), [q, setQ] = useState('');
  const [mA, setMA] = useState(''), [mB, setMB] = useState('');
  useEffect(() => { localStorage.setItem('mor-cmp-ids', JSON.stringify(ids)); }, [ids]);

  // read every chosen invoice that wasn't read yet, one after the other
  const todo = chosen.filter(x => !data[x.id]), reading = chosen.some(x => data[x.id]?.busy);
  useEffect(() => { if (todo.length && !reading) read(todo[0]); }, [todo.length, reading]); // eslint-disable-line

  // the owner checked an item's prices: count it from now on
  const confirm = i => i.offers.forEach(o => { const d = data[o.inv.id], at = new Set(o.rows.map(r => r.n)); keep(o.inv.id, d.rows.map((r, n) => (at.has(n) ? { ...r, ok: true } : r)), d.basis); });
  const swap = (inv, n) => { const d = data[inv.id]; keep(inv.id, d.rows.map((r, j) => (j === n ? { ...r, qty: r.unit, unit: r.qty, ok: true, at: r.at && { ...r.at, q: r.at.u, u: r.at.q } } : r)), d.basis); };
  // every materials invoice is read in the background, so discounts are watched and items are found without choosing invoices
  const watched = useMemo(() => list.filter(x => ids.includes(x.id) || (invKindOf(x) === 'expense' && invTopicOf(x) === 'materials')), [list, ids]);
  const unread = useReadAll(watched, data, read);
  const everything = useMemo(() => {  // each supplier's catalogue numbers are its own
    const by = new Map(); watched.forEach(x => by.set(nameOf(x), [...(by.get(nameOf(x)) || []), x]));
    return [...by].flatMap(([name, xs]) => matchItems(xs, data).map(i => ({ ...i, name })));
  }, [watched, data, nameOf]);
  const history = useMemo(() => new Map(everything.map(i => [`${i.name}|${i.key}`, i])), [everything]);
  // an item's discount over all its invoices, not only the chosen ones
  const discFor = i => { const h = history.get(`${nameOf(i.offers[0].inv)}|${i.key}`); return h && !h.check ? h.disc : i.disc; };
  const toggle = x => setIds(a => (a.includes(x.id) ? a.filter(i => i !== x.id) : [...a, x.id]));
  const addMany = xs => setIds(a => [...a, ...xs.map(x => x.id).filter(id => !a.includes(id))]);

  const months = [...new Set(chosen.map(x => monthOf(x.date)))].sort();
  const a = months.includes(mA) ? mA : '', b = months.includes(mB) ? mB : '', between = a && b && a !== b;
  const used = between ? chosen.filter(x => [a, b].includes(monthOf(x.date))) : chosen;
  const items = useMemo(() => matchItems(used, data), [ids, data, list, a, b]); // eslint-disable-line
  const copies = copiesOf(used, data);
  const both = items.filter(i => i.offers.length > 1 && !i.check), doubt = items.filter(i => i.check), disc = both.filter(i => discFor(i).changed), gone = both.filter(i => discFor(i).gone), diff = both.filter(i => i.max - i.min > MIN_DIFF);
  const ups = both.filter(i => i.change >= SAME), downs = both.filter(i => i.change <= -SAME);
  const extra = diff.reduce((t, i) => t + i.extra, 0);
  const base = show === 'check' ? doubt : show === 'disc' ? disc : show === 'gone' ? gone : show === 'up' ? ups : show === 'down' ? downs : show === 'all' ? items : both;
  const shown = base;
  const oneName = new Set(chosen.map(nameOf)).size < 2;
  const wait = todo.length + (reading ? 1 : 0);

  return (
    <section className="cmp">
      <div hidden={!!q.trim()}><DiscAlerts items={everything} left={unread} open={setItem} profile={profile} /></div>
      <div className="search cmp-find">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input id="cmp-item-q" type="search" placeholder={'חיפוש פריט לפי שם או מק"ט'} value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש פריט בכל החשבוניות" />
        {q && <button className="ghost" onClick={() => setQ('')} aria-label="ניקוי החיפוש">✕</button>}
      </div>
      {q.trim() && <FindItem q={q} items={everything} left={unread} open={setItem} />}
      <div hidden={!!q.trim()}>
      {!picking && <>
        <div className="cmp-top"><span className="lbl">{chosen.length} חשבוניות בהשוואה</span>
          <span><button className="small" onClick={() => setPicking(true)}>הוספת חשבוניות</button> {chosen.length > 0 && <button className="ghost small" onClick={() => { setIds([]); setPicking(true); }}>ניקוי</button>}</span></div>
        <ul className="cmp-invs">{chosen.map(x => <Chosen key={x.id} inv={x} name={nameOf(x)} d={data[x.id]} keep={keep} reread={() => read(x, true)} copy={copies.has(x.id)} view={() => setView({ inv: x })} remove={() => toggle(x)} />)}</ul>
      </>}
      {picking && <InvoicePicker list={list} rules={rules} nameOf={nameOf} chosen={chosen.map(x => x.id)} onToggle={toggle} onAddMany={addMany} onAdd={onAdd} onAmount={onAmount} setView={x => setView({ inv: x })} onDone={() => setPicking(false)} />}

      {!picking && chosen.length === 1 && <p className="muted">כדי להשוות צריך לפחות שתי חשבוניות.</p>}
      {!picking && chosen.length > 1 && <>
        {wait > 0 && <p className="cmp-wait" role="status">קורא את הפריטים… נשארו {wait} חשבוניות</p>}
        {months.length > 1 && <div className="cmp-months">
          <label>מחודש<select id="cmp-from" value={a} onChange={e => setMA(e.target.value)}><option value="">כל החודשים</option>{months.map(m => <option key={m} value={m} disabled={m === b}>{heMonth(m)}</option>)}</select></label>
          <label>לעומת חודש<select id="cmp-to" value={b} onChange={e => setMB(e.target.value)}><option value="">כל החודשים</option>{months.map(m => <option key={m} value={m} disabled={m === a}>{heMonth(m)}</option>)}</select></label>
        </div>}
        <div className="cmp-sum">
          <div><small>פריטים משותפים</small><b>{both.length}</b><small>מתוך {items.length}</small></div>
          <div><small>שינוי במחיר</small><b className="cmp-ud"><span className="chg up"><i aria-hidden="true">▲</i>{ups.length}</span><span className="chg down"><i aria-hidden="true">▼</i>{downs.length}</span></b><small>התייקרו / הוזלו</small></div>
          <div className={extra > MIN_DIFF ? 'hit' : ''}><small>שילמת יותר</small><b>{money(r2(extra))}</b><small>מול המחיר הזול, לפני מע"מ</small></div>
        </div>
        <div className="chips" role="radiogroup" aria-label="אילו פריטים להציג">
          {[['both', `משותפים (${both.length})`], ['up', `▲ התייקרו (${ups.length})`], ['down', `▼ הוזלו (${downs.length})`], ...(gone.length ? [['gone', `⚠ ההנחה בוטלה (${gone.length})`]] : []), ...(disc.length ? [['disc', `⚠ ההנחה השתנתה (${disc.length})`]] : []), ...(doubt.length ? [['check', `לבדיקה (${doubt.length})`]] : []), ['all', `כל הפריטים (${items.length})`]].map(([v, t]) =>
            <button key={v} role="radio" aria-checked={show === v} className={show === v ? 'on' : ''} onClick={() => setShow(v)}>{t}</button>)}
        </div>
        {!wait && !shown.length && <p className="muted">{show === 'up' && both.length ? 'אף פריט לא התייקר.' : show === 'down' && both.length ? 'אף פריט לא הוזל.' : 'אין פריטים עם אותו מק"ט ביותר מחשבונית אחת. אפשר לבדוק ב"פריטים" של כל חשבונית שהמק"טים נקראו נכון.'}</p>}
        {doubt.length > 0 && show !== 'check' && <p className="cmp-doubt" role="status">{doubt.length === 1 ? 'פריט אחד לא נכנס להשוואה' : `${doubt.length} פריטים לא נכנסו להשוואה`} כי המחיר לא ודאי. <button className="linklike" onClick={() => setShow('check')}>לבדיקה</button></p>}
        <ol className="cmp-list">{shown.map(i => {
          const cmp = i.offers.length > 1 && !i.check;
          return <li key={i.key} className={`cmp-item${!cmp ? '' : i.change >= SAME ? ' went-up' : i.change <= -SAME ? ' went-down' : ''}`}>
            <div className="cmp-head"><button className="ghost cmp-open" onClick={() => setItem(i)}><b>{i.desc || 'פריט'}</b><span className="muted small">מק"ט <span dir="ltr">{i.sku}</span></span><span className="linklike small">כל החודשים והמחירים</span></button>{cmp && <Change v={i.change} big />}</div>
            {i.check && <p className="cmp-doubt">{i.check}. לוחצים על שורה כדי לראות את הפריט בחשבונית.</p>}
            {cmp && <DiscWarn d={discFor(i)} />}
            <div className="cmp-bars">{i.offers.map((o, n) => {
              const prev = i.offers[n + 1], best = cmp && i.max - i.min > MIN_DIFF && o.price - i.min <= MIN_DIFF, off = o.off;
              return <button key={o.inv.id} className={`cmp-row cmp-offer${best ? ' best' : ''}`} onClick={() => setView({ inv: o.inv, key: i.key })}>
                <span className="cmp-who">{heMonth(monthOf(o.inv.date))}<small className="muted">{dmy(o.inv.date)}{oneName ? '' : ` · ${nameOf(o.inv)}`}</small><small className="muted">כמות: {o.qty}{o.uom ? ` ${o.uom}` : ''}</small></span>
                <span className="cmp-prices"><small className="muted">ליחידה {money(r2(o.list))}{off > 0 ? ` · הנחה ${off}%` : ''}</small><b>{money(r2(o.price))}</b><small className="muted">{off > 0 ? 'אחרי הנחה' : 'בלי הנחה'}</small></span>
                <span className="cmp-tag">{prev && cmp && <Change v={o.price / prev.price - 1} />}{best && <small>הכי זול</small>}</span>
              </button>;
            })}</div>
            {cmp && Math.abs(i.change) >= SAME && i.from !== i.to && <p className="cmp-change">מ{heMonth(i.from)} ל{heMonth(i.to)}</p>}
            {i.extra > MIN_DIFF && <p className="cmp-save">הפרש של {money(r2(i.max - i.min))} ליחידה · שילמת {money(r2(i.extra))} יותר מול המחיר הזול</p>}
            {i.check && <button className="small" onClick={() => { confirm(i); if (doubt.length === 1) setShow('both'); }}>בדקתי, המחירים נכונים</button>}
          </li>; })}</ol>
        <p className="muted small">הפריטים מסודרים מההפרש הגדול באחוזים לקטן, בעלייה או בירידה. ההשוואה היא לפי המחיר ליחידה אחרי הנחה, לפני מע"מ. החץ בכל שורה הוא מול הקנייה הקודמת. לחיצה על שורה פותחת את החשבונית ומסמנת בה את הפריט.</p>
      </>}
      </div>
      <History item={item} hidden={!!view} list={list} nameOf={nameOf} data={data} read={read} open={inv => setView({ inv, key: item.key })} close={() => setItem(null)} />
      <Preview inv={view?.inv} name={view && nameOf(view.inv)} focus={view?.key ? (data[view.inv.id]?.rows || []).map((r, n) => ({ ...r, n })).filter(r => keyOf(r, true) === view.key) : null} basis={view && data[view.inv.id]?.basis}
        swap={n => swap(view.inv, n)} on={view && ids.includes(view.inv.id)} toggle={() => { toggle(view.inv); setView(null); }} close={() => setView(null)} />
    </section>
  );
}

// A refund request to one supplier: the owner picks the items, and gets one PDF with every invoice behind the sum.
function Claim({ open, close, items, profile }) {
  const toast = useToast(), [who, setWho] = useState(''), [out, setOut] = useState([]), [busy, setBusy] = useState(false);
  const sum = xs => r2(xs.reduce((t, i) => t + i.disc.cut.lost, 0)), names = [...new Set(items.map(i => i.name))].sort((a, b) => sum(items.filter(i => i.name === b)) - sum(items.filter(i => i.name === a)));
  const store = names.includes(who) ? who : names[0], id = i => `${i.name}|${i.key}`;
  const mine = items.filter(i => i.name === store).sort((a, b) => b.disc.cut.lost - a.disc.cut.lost), on = mine.filter(i => !out.includes(id(i))), total = sum(on);
  const send = async () => {
    setBusy(true);
    try {
      const blob = await refundPdf({ items: on.map(i => ({ desc: i.desc, sku: i.sku, cut: i.disc.cut })), store, owner: profile?.name, phone: profile?.phone, vat: VAT, day: new Date().toLocaleDateString('en-CA') });
      const said = await sharePdf(blob, `דרישת החזר ${store}`); if (said) toast(said);
    } catch (e) { toast(e.message || 'הפקת הדוח נכשלה'); }
    setBusy(false);
  };
  return (
    <Sheet open={open && items.length > 0} onClose={close} label="דוח לדרישת החזר">
      <h3>דוח לדרישת החזר</h3>
      {names.length > 1 && <div className="chips" role="radiogroup" aria-label="ספק">{names.map(n => <button key={n} role="radio" aria-checked={n === store} className={n === store ? 'on' : ''} onClick={() => setWho(n)}>{n}</button>)}</div>}
      <p className="muted small" style={{ margin: '4px 0 8px' }}>{names.length > 1 ? '' : `${store}. `}כל הפריטים שההנחה בהם בוטלה או ירדה והמחיר עלה בגלל זה. אפשר להוריד סימון מפריט שלא רוצים לכלול.</p>
      <ul className="claim-list">{mine.map(i => { const c = i.disc.cut; return <li key={id(i)}><label>
        <input type="checkbox" checked={!out.includes(id(i))} onChange={() => setOut(o => (o.includes(id(i)) ? o.filter(x => x !== id(i)) : [...o, id(i)]))} />
        <span><b>{i.desc || 'פריט'}</b><small className="muted">{c.off}% ← {c.offNow > 0 ? `${c.offNow}%` : 'אין הנחה'} · מ{heMonth(c.since)}</small></span><b>{money(c.lost)}</b></label></li>; })}</ul>
      <div className="claim-sum"><span>{on.length === 1 ? 'פריט אחד' : `${on.length} פריטים`}</span><span>לפני מע"מ {money(total)}</span><b>כולל מע"מ {money(r2(total * (1 + VAT)))}</b></div>
      <div className="hist-report"><button className="primary" disabled={busy || !on.length} onClick={send}>{busy ? 'מכין…' : 'הפקת הדוח (PDF)'}</button><button onClick={close}>סגירה</button></div>
      <p className="muted small">לפני ששולחים, כדאי לפתוח את החשבוניות ולוודא שהמחיר וההנחה נקראו נכון.</p>
    </Sheet>
  );
}

// Shown on the page itself: items whose discount was cancelled, or got smaller, in any of the materials invoices.
function DiscAlerts({ items, left, open, profile }) {
  const [claim, setClaim] = useState(false), owed = [...items].filter(i => !i.check && i.disc.cut?.lost > 0);
  const [tab, setTab] = useState(''), [more, setMore] = useState(false);
  const ok = items.filter(i => !i.check && i.offers.length > 1);
  const gone = ok.filter(i => i.disc.gone).sort((a, b) => b.disc.gone.lost - a.disc.gone.lost || b.disc.gone.off - a.disc.gone.off);
  const less = ok.filter(i => !i.disc.gone && i.disc.cut && i.disc.last - i.disc.first <= -DISC_STEP).sort((a, b) => (a.disc.last - a.disc.first) - (b.disc.last - b.disc.first));
  const doubt = items.filter(i => i.check).length;
  useEffect(() => { if (!left) localStorage.setItem('mor-disc-gone', String(gone.length)); }, [left, gone.length]);  // the home screen shows this number
  const notes = <>
    {left > 0 && <p className="muted small" role="status">{gone.length || less.length ? 'עוד בודק… ' : 'בודק הנחות בכל החשבוניות… '}נשארו {left}</p>}
    {doubt > 0 && <p className="muted small">{doubt === 1 ? 'פריט אחד לא נבדק' : `${doubt} פריטים לא נבדקו`}, כי המחיר שלהם לא נקרא בוודאות.</p>}
  </>;
  if (!gone.length && !less.length) return <section className="disc-alerts calm" aria-label="הנחות שבוטלו">
    <h2>{left ? 'הנחות שבוטלו' : ok.length ? '✓ לא נמצאו הנחות שבוטלו' : 'הנחות שבוטלו'}</h2>
    {!left && !ok.length && <p className="muted small">אין עדיין פריט שמופיע בשתי חשבוניות של אותו ספק, אז אין מה להשוות.</p>}{notes}</section>;
  const on = tab || (gone.length ? 'gone' : 'less'), list = on === 'gone' ? gone : less, lost = gone.reduce((t, i) => t + i.disc.gone.lost, 0);
  return (
    <section className={`disc-alerts${gone.length ? '' : ' soft'}`} aria-label="הנחות שבוטלו או ירדו">
      <div className="disc-top"><i aria-hidden="true">⚠</i><div>
        <h2>{gone.length ? 'הייתה הנחה, ועכשיו אין' : 'ההנחה ירדה'}</h2>
        <p>{gone.length ? (gone.length === 1 ? 'פריט אחד' : `${gone.length} פריטים`) : (less.length === 1 ? 'פריט אחד' : `${less.length} פריטים`)}{gone.length > 0 && lost >= 1 && <> · שילמת כ-<b>{money(Math.round(lost))}</b> יותר, לפני מע"מ</>}</p></div></div>
      <div className="disc-body">
        {owed.length > 0 && <button className="primary disc-claim" disabled={left > 0} onClick={() => setClaim(true)}>{left > 0 ? `דוח לדרישת החזר יהיה מוכן בעוד ${left} חשבוניות` : 'דוח לדרישת החזר מהספק (PDF)'}</button>}
        <Claim open={claim} close={() => setClaim(false)} items={owed} profile={profile} />
        {gone.length > 0 && less.length > 0 && <div className="chips" role="radiogroup" aria-label="סוג השינוי">{[['gone', `בוטלה (${gone.length})`], ['less', `ירדה (${less.length})`]].map(([k, t]) =>
          <button key={k} role="radio" aria-checked={on === k} className={on === k ? 'on' : ''} onClick={() => { setTab(k); setMore(false); }}>{t}</button>)}</div>}
        <ul>{(more ? list : list.slice(0, 5)).map(i => { const c = i.disc.cut; return <li key={`${i.name}|${i.key}`}><button className="ghost" onClick={() => open(i)}>
          <span className="disc-name"><b>{i.desc || 'פריט'}</b><small className="muted">מק"ט <span dir="ltr">{i.sku}</span> · {i.name}</small></span>
          <span className="disc-move"><s>{c.off}%</s><i aria-label="ועכשיו">←</i><b>{c.offNow > 0 ? `${c.offNow}%` : 'אין הנחה'}</b></span>
          <small className="disc-facts">{c.offNow > 0 ? '' : c.times > 1 ? `הייתה הנחה ב-${c.times} חודשים. ` : `הייתה הנחה ב${heMonth(c.until)}. `}{c.offNow > 0 ? 'ירדה' : 'בוטלה'} מ{heMonth(c.since)}. {money(r2(c.was))} ← {money(r2(c.now))} ליחידה{c.lost >= 0.5 && <> · <b>{money(Math.round(c.lost))} יותר</b></>}</small>
        </button></li>; })}</ul>
        {list.length > 5 && <button className="linklike" onClick={() => setMore(!more)}>{more ? 'הצגת פחות' : `הצגת כל ${list.length} הפריטים`}</button>}
        {notes}
      </div>
    </section>
  );
}

// Finding an item by name (any order of words) or catalogue number in all the materials invoices, chosen or not.
function FindItem({ q, items, left, open }) {
  const ws = wordsIn(q), hits = items.filter(i => ws.every(w => i.words.includes(w))).sort(byChange);
  return <>
    <p className="muted small" aria-live="polite">{hits.length === 1 ? 'נמצא פריט אחד' : `נמצאו ${hits.length} פריטים`}{left ? ` · קורא עוד ${left} חשבוניות…` : ''}</p>
    {!hits.length && !left && <p className="muted">לא נמצא. אפשר לנסות מילה אחת מהשם, למשל "כבל", או חלק מהמק"ט.</p>}
    <ul className="find-list">{hits.slice(0, 80).map(i => { const n = new Set(i.offers.map(o => monthOf(o.inv.date))).size, last = i.offers[0];
      return <li key={`${i.name}|${i.key}`}><button className="ghost find-item" onClick={() => open(i)}>
        <span><b>{i.desc || 'פריט'}</b><small className="muted">מק"ט <span dir="ltr">{i.sku}</span> · {i.name}</small><small className="muted">{n === 1 ? 'חודש אחד' : `${n} חודשים`} · לאחרונה {heMonth(monthOf(last.inv.date))}</small></span>
        <span className="find-price">{i.check ? <small>לבדיקה</small> : <><b>{money(r2(last.price))}</b>{n > 1 && <Change v={i.change} />}{i.disc.changed && <small className="find-disc">⚠ {i.disc.gone ? 'הנחה בוטלה' : 'הנחה'}</small>}</>}</span>
      </button></li>; })}</ul>
    {hits.length > 80 && <p className="muted small">מוצגים 80 הראשונים. עוד מילה תצמצם את הרשימה.</p>}
  </>;
}

// One item over time: every month it was bought in, with its price, from all of the supplier's invoices in the system
// (not only the chosen ones; the others are read here, once, and remembered).
export function History({ item, hidden, list, nameOf, data, read, open, close }) {
  const names = new Set((item?.offers || []).map(o => nameOf(o.inv)));
  const from = item ? list.filter(x => item.offers.some(o => o.inv.id === x.id) || (names.has(nameOf(x)) && invKindOf(x) === 'expense')) : [];
  const left = from.filter(x => !data[x.id] || data[x.id].busy).length, failed = from.filter(x => data[x.id]?.err).length;
  useEffect(() => {
    if (!item) return;
    let off = false;
    (async () => { for (const x of from) { if (off) return; if (!data[x.id]) await read(x); } })();
    return () => { off = true; };
  }, [item?.key]); // eslint-disable-line
  const all = item ? matchItems(from, data, item.key[0] === '~').find(i => i.key === item.key) || item : null;
  const bad = unsure, toast = useToast(), [busy, setBusy] = useState(false);
  const months = all ? [...new Set(all.offers.map(o => monthOf(o.inv.date)))].sort().map(m => {
    const offers = all.offers.filter(o => monthOf(o.inv.date) === m), good = offers.filter(o => !bad(o)), qty = good.reduce((t, o) => t + o.qty, 0);
    const avg = f => (qty ? good.reduce((t, o) => t + f(o) * o.qty, 0) / qty : null);
    return { m, offers, qty, price: avg(o => o.price), list: avg(o => o.list) };
  }) : [];
  const known = months.filter(x => x.price != null), prices = known.map(x => x.price), min = Math.min(...prices), max = Math.max(...prices);
  const change = known.length > 1 ? known[known.length - 1].price / known[0].price - 1 : 0;
  const report = async () => {
    setBusy(true);
    try {
      const day = new Date().toLocaleDateString('en-CA'), store = [...names].join(', ');
      const bought = [...all.offers].reverse().map(o => ({ inv: o.inv, qty: o.qty, list: o.list, off: o.off, paid: o.price, unsure: bad(o) }));
      const said = await sharePdf(await discountPdf({ desc: all.desc, sku: all.sku, store, cut: all.disc.cut, bought, vat: VAT, day }), `הנחה ${all.sku} ${store}`);
      if (said) toast(said);
    } catch (e) { toast(e.message || 'הפקת הדוח נכשלה'); }
    setBusy(false);
  };
  return (
    <Sheet open={!!item && !hidden} onClose={hidden ? () => {} : close} label="הפריט לפי חודשים">
      {all && <>
        <h3>{all.desc || 'פריט'}</h3>
        <ItemPhoto item={all} />
        <p className="muted small" style={{ margin: '2px 0 0' }}>{all.sku ? <>מק"ט <span dir="ltr">{all.sku}</span></> : 'בלי מק"ט'} · {[...names].join(', ')}</p>
        {left > 0 && <p className="cmp-wait" role="status">מחפש את הפריט בשאר החשבוניות… נשארו {left}</p>}
        {all.check && <p className="cmp-doubt">{all.check}. כדאי לבדוק בחשבונית לפני שמסתמכים על השינוי.</p>}
        <div className="hist-sum">
          <div><small>מופיע ב</small><b>{months.length === 1 ? 'חודש אחד' : `${months.length} חודשים`}</b></div>
          {known.length > 1 && <><div><small>הכי זול</small><b>{money(r2(min))}</b></div><div><small>הכי יקר</small><b>{money(r2(max))}</b></div><Change v={change} big /></>}
        </div>
        {!all.check && <DiscWarn d={all.disc} />}
        <div className="hist-report">
          <button className="primary" disabled={busy || left > 0 || !!all.check} onClick={report}>{busy ? 'מכין…' : 'דוח הפרש כספי (PDF)'}</button>
          <span className="muted small">{all.check ? 'הדוח ייפתח אחרי שהמחירים יאושרו ב"לבדיקה".' : left > 0 ? 'הדוח יהיה מוכן כשכל החשבוניות ייקראו.' : all.disc.cut ? `הפרש: ${money(all.disc.cut.lost)} לפני מע"מ` : 'ההנחה בפריט הזה לא ירדה ולא בוטלה.'}</span>
        </div>
        <ol className="hist">{[...months].reverse().map(x => {
          const prev = known[known.findIndex(k => k.m === x.m) - 1], dm = all.disc.months.find(d => d.m === x.m), off = dm?.off || 0;
          return <li key={x.m} className={known.length > 1 && x.price != null && max - min > MIN_DIFF && x.price - min <= MIN_DIFF ? 'best' : ''}>
            <div className="hist-row"><span><b>{heMonth(x.m)}</b><small className="muted">כמות: {x.qty || x.offers.reduce((t, o) => t + o.qty, 0)}</small></span>
              <span className="cmp-prices"><b>{x.price == null ? 'לבדיקה' : money(r2(x.price))}</b>{x.price != null && <small className="muted">{off > 0 ? `ליחידה ${money(r2(x.list))} · הנחה ${off}%` : 'בלי הנחה'}</small>}</span>
              <span className="cmp-tag">{prev && x.price != null && <Change v={x.price / prev.price - 1} />}</span></div>
            {dm?.was != null && <p className={`disc-warn${dm.off < dm.was ? ' worse' : ''}`}><b aria-hidden="true">⚠</b> <span>{dm.off < DISC_STEP ? <><b>ההנחה בוטלה</b>, בחודש הקודם הייתה {dm.was}%</> : dm.was < DISC_STEP ? <>נוספה הנחה של <b>{dm.off}%</b></> : <>ההנחה {dm.off < dm.was ? 'ירדה' : 'עלתה'} מ-<b>{dm.was}%</b> ל-<b>{dm.off}%</b> מאז החודש הקודם</>}</span></p>}
            {x.offers.map(o => <button key={o.inv.id} className="ghost hist-inv" onClick={() => open(o.inv)}><span>חשבונית {dmy(o.inv.date)}{bad(o) ? ' · לא ודאי' : ''}</span><span>{x.offers.length > 1 ? `${money(r2(o.price))} · ` : ''}הצגה ‹</span></button>)}
          </li>; })}</ol>
        {failed > 0 && <p className="muted small">{failed === 1 ? 'חשבונית אחת לא נקראה.' : `${failed} חשבוניות לא נקראו.`}</p>}
        <p className="muted small">המחיר הוא ליחידה, אחרי הנחה ולפני מע"מ. כשיש כמה קניות באותו חודש מוצג הממוצע. החץ הוא מול החודש הקודם שבו הפריט נקנה.</p>
        <button onClick={close}>סגירה</button>
      </>}
    </Sheet>
  );
}

// A chosen invoice: how many items were read, whether its prices include VAT, and the items themselves for fixing.
function Chosen({ inv, name, d, keep, reread, view, remove, copy }) {
  const [open, setOpen] = useState(false);
  const rows = d?.rows || [], unsure = rows.filter(r => !r.sure && !r.ok).length, noSku = rows.filter(r => !codeOf(r)).length;
  const set = (i, f, v) => keep(inv.id, rows.map((r, j) => { if (j !== i) return r; const n = { ...r, [f]: f === 'sku' || f === 'desc' ? v : Number(v) || 0 }; if (f !== 'sku' && f !== 'desc') { n.total = r2(n.qty * n.unit * (1 - (n.disc || 0) / 100)); n.ok = true; } return n; }), d.basis);
  return (
    <li>
      <div className="cmp-inv">
        <div><b>{name}</b><span className="muted small"> · {dmy(inv.date)}</span>
          <div className="small muted">{!d || d.busy ? 'קורא פריטים…' : d.err ? <span className="err">{d.err}</span> : rows.length ? `${rows.length} פריטים${noSku ? ` · ${noSku} בלי מק"ט` : ''}${unsure ? ` · ${unsure} לא ודאיים` : ''}${copy ? ' · עותק כפול, לא נספר' : ''}` : 'לא נמצאו פריטים בקובץ (אולי הוא סרוק)'}</div></div>
        <span>
          {d && !d.busy && <button className="small" aria-expanded={open} onClick={() => setOpen(!open)}>פריטים</button>}
          <button className="ghost small icon" onClick={view} aria-label={`תצוגה מקדימה של ${name}`}>{EYE}</button>
          <button className="ghost small icon" onClick={remove} aria-label={`הסרת ${name} מההשוואה`}>✕</button>
        </span>
      </div>
      {open && d && !d.busy && <div className="cmp-rows">
        <div className="seg">
          <label><input type="radio" name={`b-${inv.id}`} checked={d.basis !== 'incl'} onChange={() => keep(inv.id, rows, 'excl')} />מחירים לפני מע"מ</label>
          <label><input type="radio" name={`b-${inv.id}`} checked={d.basis === 'incl'} onChange={() => keep(inv.id, rows, 'incl')} />כולל מע"מ</label>
        </div>
        {rows.map((r, i) => <div key={i} className="cmp-edit">
          <label>מק"ט<input dir="ltr" value={r.sku} onChange={e => set(i, 'sku', e.target.value)} /></label>
          <label>תיאור<input value={r.desc} onChange={e => set(i, 'desc', e.target.value)} /></label>
          <label>כמות<input type="number" inputMode="decimal" min="0" step="any" value={r.qty} onChange={e => set(i, 'qty', e.target.value)} /></label>
          <label>מחיר ליחידה<input type="number" inputMode="decimal" min="0" step="any" value={r.unit} onChange={e => set(i, 'unit', e.target.value)} /></label>
          <label>הנחה %<input type="number" inputMode="decimal" min="0" max="99.9" step="any" value={r.disc || 0} onChange={e => set(i, 'disc', e.target.value)} /></label>
          <p className="cmp-net">אחרי הנחה: <b>{money(r2(netOf(r)))}</b></p>
          <button className="ghost danger small" onClick={() => keep(inv.id, rows.filter((_, j) => j !== i), d.basis)}>הסרת הפריט</button>
        </div>)}
        <div className="row-gap">
          <button className="small" onClick={() => keep(inv.id, [...rows, { sku: '', desc: '', qty: 1, unit: 0, disc: 0, total: 0, sure: true, ok: true }], d.basis || 'excl')}>הוספת פריט</button>
          <button className="ghost small" onClick={reread}>קריאה מחדש מהקובץ</button>
        </div>
      </div>}
    </li>
  );
}

// An invoice's pages. With `focus` (the rows of one item): the item's numbers in words, the row itself enlarged, and the
// row marked on the page, so it is clear what is being compared.
export function Preview({ inv, name, focus, basis, swap, on, toggle, close }) {
  const toast = useToast();
  const [v, setV] = useState({});
  const rows = focus || [], at = rows.filter(r => r.at), pagesKey = at.map(r => r.at.p).join();
  useEffect(() => {
    if (!inv) return;
    let off = false, url = '';
    setV({});
    (async () => {
      const blob = await store.invoiceBlob(inv); if (off) return;
      url = URL.createObjectURL(blob);
      const { pdfPages } = await import('../pdf.js');
      const r = await pdfPages(blob, 3, at.length ? 1600 : 900, at.map(x => x.at.p)).catch(() => ({ pages: [], total: 0 }));
      if (!off) setV({ url, ...r });
    })().catch(e => { if (!off) { toast(e.message); close(); } });
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [inv?.id, pagesKey]); // eslint-disable-line
  const box = (r, w, pad = 0.006) => ({ left: `${(w[0] - pad) * 100}%`, width: `${(w[1] - w[0] + 2 * pad) * 100}%`, top: `${(r.at.y - r.at.h * 1.15) * 100}%`, height: `${r.at.h * 1.75 * 100}%` });
  return (
    <Sheet open={!!inv} onClose={close} label="תצוגה מקדימה">
      {inv && <>
        <h3>{name}</h3>
        <p className="muted small" style={{ margin: '2px 0 0' }}>{dmy(inv.date)}{inv.amount ? ` · ${money(inv.amount)}` : ''}</p>
        {rows.map(r => <section key={r.n} className="pv-item" aria-label="הפריט שמושווה">
          <small>הפריט שמושווה</small><b>{r.desc || 'פריט'}</b><span className="muted small">מק"ט <span dir="ltr">{r.sku}</span></span>
          <dl>
            <div className="q"><dt>כמות</dt><dd>{r.qty} {r.uom}</dd></div>
            <div><dt>מחיר ליחידה</dt><dd>{money(r.unit)}</dd></div>
            <div><dt>הנחה</dt><dd>{offOf(r) ? `${offOf(r)}%` : 'אין'}</dd></div>
            <div className="u"><dt>אחרי הנחה</dt><dd>{money(r2(netOf(r)))}</dd></div>
          </dl>
          <p className="muted small">{r.qty} × {money(r2(netOf(r)))} = {money(r.total)} {basis === 'incl' ? 'כולל מע"מ' : 'לפני מע"מ'}. כך זה נקרא מהחשבונית.</p>
          {!r.sure && !r.ok && <button className="small" onClick={() => swap(r.n)}>הכמות והמחיר התחלפו? החלפה</button>}
        </section>)}
        <div className="pv-pages">
          {!v.pages ? <div className="center muted">טוען את החשבונית…</div>
            : v.pages.length ? v.pages.map((src, i) => { const here = at.filter(r => r.at.p === v.nos[i]);
              return <div key={i} className="pv-page">
                {here.map(r => <Zoom key={r.n} src={src} r={r} />)}
                <div className="pv-sheet"><img src={src} alt={`עמוד ${v.nos[i]} של החשבונית`} />
                  {here.map(r => <Fragment key={r.n}><i className="pv-row" style={box(r, [0.02, 0.98], 0)} /><i className="pv-num q" style={box(r, r.at.q)} /><i className="pv-num u" style={box(r, r.at.u)} /></Fragment>)}</div>
              </div>; })
            : <iframe className="pdf" title="החשבונית" src={v.url} />}
          {v.total > (v.pages?.length || 0) && v.pages?.length > 0 && <a className="btn small" href={v.url} target="_blank" rel="noopener">כל {v.total} העמודים</a>}
        </div>
        <div className="row-gap">
          {toggle && <button className={on ? '' : 'pri'} onClick={toggle}>{on ? 'הסרה מההשוואה' : 'הוספה להשוואה'}</button>}
          <button className="ghost" onClick={close}>סגירה</button>
        </div>
      </>}
    </Sheet>
  );
}
// The row's numbers, cut out of the page and enlarged: quantity in blue, unit price in orange.
function Zoom({ src, r }) {
  const [img, setImg] = useState('');
  useEffect(() => {
    let off = false; const im = new Image();
    im.onload = () => {
      const W = im.width, H = im.height, all = [r.at.q, r.at.u, r.at.t], x0 = Math.max(0, Math.min(...all.map(b => b[0])) - 0.03), x1 = Math.min(1, Math.max(...all.map(b => b[1])) + 0.03);
      const y0 = r.at.y - r.at.h * 1.7, y1 = r.at.y + r.at.h * 1.1, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = (x1 - x0) * W; c.height = (y1 - y0) * H; g.drawImage(im, x0 * W, y0 * H, c.width, c.height, 0, 0, c.width, c.height);
      const mark = (b, col) => { g.strokeStyle = col; g.lineWidth = 4; g.strokeRect((b[0] - x0) * W - 7, r.at.h * 0.45 * H, (b[1] - b[0]) * W + 14, r.at.h * 1.75 * H); };
      mark(r.at.q, '#1f6fd6'); mark(r.at.u, '#d9691e'); if (!off) setImg(c.toDataURL('image/png'));
    };
    im.src = src; return () => { off = true; };
  }, [src]); // eslint-disable-line
  return img ? <figure className="pv-zoom"><img src={img} alt="השורה בחשבונית, מוגדלת" /><figcaption><span className="q">■ כמות</span><span className="u">■ מחיר ליחידה</span></figcaption></figure> : null;
}

// Choosing the invoices: search, folders (one per business, as in the Invoices tab), and a preview before choosing.
function InvoicePicker({ list, rules, nameOf, chosen, onToggle, onAddMany, onAdd, onAmount, setView, onDone }) {
  const toast = useToast();
  const [q, setQ] = useState(''), [folder, setFolder] = useState('');
  const folders = useMemo(() => {
    const m = new Map(); list.forEach(x => { const n = nameOf(x); m.set(n, (m.get(n) || 0) + 1); });
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'he'));
  }, [list, nameOf]); // eslint-disable-line
  const shown = (q.trim() ? searchInvoices(list, q, rules) : list).filter(x => !folder || nameOf(x) === folder);
  const [up, setUp] = useState(''), [more, setMore] = useState(80);
  const [fixing, setFixing] = useState('');
  // Every invoice's amount = the total including VAT, read again from its PDF. A total the file states clearly
  // ("to pay" / "including VAT") replaces the saved one; a vaguer one only fills a missing or impossible amount.
  const fixAmounts = async () => {
    const { readInvoicePdf } = await import('../pdf.js');
    let n = 0, i = 0;
    for (const x of list) {
      setFixing(`בודק ${++i} מתוך ${list.length}…`);
      try {
        const r = await readInvoicePdf(await store.invoiceBlob(x));
        const bad = x.amount == null || !(x.amount > 0) || x.amount >= 1e6;
        if (r.amount && (r.amountSure || bad) && Math.abs(r.amount - (x.amount || 0)) > 0.009) {
          await store.saveInvoice({ id: x.id, amount: r.amount }); onAmount?.(x.id, r.amount); n++;
        }
      } catch { /* a file that can't be read keeps its amount */ }
    }
    setFixing(''); toast(n ? `תוקנו ${n} סכומים לסכום הכולל מע"מ` : 'כל הסכומים כבר נכונים');
  };
  const upload = async e => {
    const files = [...(e.target.files || [])]; e.target.value = '';
    const pdfs = files.filter(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (files.length > pdfs.length) toast('רק קובצי PDF. קבצים אחרים לא הועלו');
    if (!pdfs.length) return;
    const { readInvoicePdf } = await import('../pdf.js');
    const done = [], failed = [];
    for (const f of pdfs) {
      setUp(`מעלה ${done.length + failed.length + 1} מתוך ${pdfs.length}…`);
      try {
        let meta = { date: new Date().toISOString().slice(0, 10), dateChecked: false };
        try { const r = await readInvoicePdf(f); meta = { date: r.date || meta.date, dateChecked: !!r.date, amount: r.amount }; } catch { /* keep today */ }
        const inv = await store.uploadInvoice(f, { ...meta, supplier: f.name.replace(/\.pdf$/i, '') });
        onAdd(inv); done.push(inv);
      } catch (x) { failed.push(`${f.name}: ${x.message || 'ההעלאה נכשלה'}`); }
    }
    setUp('');
    if (done.length) onAddMany(done);
    toast(failed.length ? `לא הועלו: ${failed.join(', ')}` : done.length === 1 ? 'החשבונית הועלתה ונוספה להשוואה' : `${done.length} חשבוניות הועלו ונוספו להשוואה`);
  };
  const isOn = x => chosen.includes(x.id), rest = shown.filter(x => !isOn(x));
  return (
      <div className="picker">
        <input type="file" multiple accept="application/pdf,.pdf" className="sr-only" id="cmp-up" onChange={upload} disabled={!!up} />
        <label htmlFor="cmp-up" className="btn file-btn pick-up">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>
          {up || 'העלאת חשבוניות PDF (אפשר כמה יחד)'}
        </label>
        <p className="or small">או סימון מתוך {list.length} החשבוניות במערכת</p>
        <div className="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input id="cmp-q" type="search" placeholder="חיפוש: ספק, תאריך, סכום, מספר חשבונית…" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש חשבונית להשוואה" />
          {q && <button className="ghost" onClick={() => setQ('')} aria-label="ניקוי החיפוש">✕</button>}
        </div>
        <div className="chips pick-folders" role="radiogroup" aria-label="תיקייה">
          <button role="radio" aria-checked={!folder} className={!folder ? 'on' : ''} onClick={() => setFolder('')}>כל התיקיות</button>
          {folders.map(([n, c]) => <button key={n} role="radio" aria-checked={folder === n} className={folder === n ? 'on' : ''} onClick={() => setFolder(folder === n ? '' : n)}>{n} <span className="muted">({c})</span></button>)}
        </div>
        {(folder || q.trim()) && rest.length > 1 && rest.length <= 40 && <button className="small" onClick={() => onAddMany(rest)}>סימון כל {rest.length} המוצגות</button>}
        <ul className="pick-list">
          {shown.slice(0, more).map(x => (
            <li key={x.id} className={isOn(x) ? 'on' : ''}>
              <label className="pick-check">
                <input type="checkbox" checked={isOn(x)} onChange={() => onToggle(x)} />
                <span className="pick-main"><b>{nameOf(x)}</b>
                  <span className="muted small">{dmy(x.date)}{x.amount ? ` · ${money(x.amount)}` : ''}{x.subject ? ` · ${x.subject}` : ''}</span></span>
              </label>
              <button className="ghost small icon" onClick={() => setView(x)} aria-label={`תצוגה מקדימה של ${nameOf(x)}`}>{EYE}</button>
            </li>
          ))}
          {!shown.length && <li className="muted small">לא נמצאה חשבונית.</li>}
        </ul>
        {shown.length > more && <button className="ghost small" onClick={() => setMore(more + 200)}>הצגת עוד {Math.min(200, shown.length - more)} מתוך {shown.length - more} נוספות</button>}
        <button className="ghost small" disabled={!!fixing} onClick={fixAmounts}>{fixing || 'תיקון הסכומים לסכום הכולל מע"מ (לפי הקבצים)'}</button>
        {chosen.length > 0 && <button className="pri pick-done" onClick={onDone}>{chosen.length < 2 ? 'סיום (כדי להשוות צריך לפחות 2)' : `השוואה בין ${chosen.length} חשבוניות`}</button>}
      </div>
  );
}
