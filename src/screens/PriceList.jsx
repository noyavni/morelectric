import { useEffect, useMemo, useState } from 'react';
import * as store from '../store.js';
import { ItemPic, PhotoPack } from '../itemPhotos.jsx';
import { useToast, SupplierTabs } from '../components.jsx';
import { money } from '../util.js';
import { pricesCsv, pricesPdf, sharePdf } from '../report.js';
import { notesOf } from '../notes.js';
import { useGoods } from '../goods.js';
import { followed, folderNamesOf, isCredit } from './Invoices.jsx';
import { Change, cleanName, History, Preview, VAT, keyOf, matchItems, unsure, useItems, useReadAll, wordsIn } from './InvoiceCompare.jsx';

// The price list: every item bought from one supplier, with the last price paid for it. Built from the invoices themselves,
// so a new invoice updates it.
const r2 = n => Math.round(n * 100) / 100, dmy = d => d.split('-').reverse().join('.');
const SORT = { name: ['לפי שם', (a, b) => (a.desc || '~').localeCompare(b.desc || '~', 'he', { numeric: true })], last: ['נקנו לאחרונה', (a, b) => b.date.localeCompare(a.date)], price: ['מהיקר לזול', (a, b) => (b.price ?? -1) - (a.price ?? -1)] };

export default function PriceList() {
  const toast = useToast(), [all, setAll] = useState(null);
  useEffect(() => { Promise.all([store.listInvoices(), store.listSupplierRules(), store.listNotes()]).then(([l, r, n]) => setAll({ l, r, n })).catch(e => { toast(e.message); setAll({ l: [], r: {}, n: [] }); }); }, []); // eslint-disable-line
  return <>
    <header className="top"><div className="bar"><div><h1>מחירון</h1><p>המחיר האחרון ששילמת על כל פריט</p></div></div></header>
    <main><SupplierTabs on="prices" />{all ? <List invoices={all.l} rules={all.r} noteFiles={all.n} /> : <div className="center muted">טוען…</div>}</main>
  </>;
}

function List({ invoices, rules, noteFiles }) {
  const toast = useToast(), { data, keep, read } = useItems();
  const [pick, setPick] = useState(''), [q, setQ] = useState(''), [sort, setSort] = useState('name'), [vat, setVat] = useState(false), [max, setMax] = useState(100), [busy, setBusy] = useState('');
  const [item, setItem] = useState(null), [view, setView] = useState(null);
  const base = useMemo(() => followed(invoices, rules), [invoices, rules]), names = useMemo(() => folderNamesOf(invoices, rules), [invoices, rules]);
  const name = base.all.includes(pick) ? pick : base.name;
  const mine = useMemo(() => followed(invoices, { ...rules, 'balance:store': { name } }).items.filter(x => !isCredit(x)).sort((a, b) => b.date.localeCompare(a.date)), [invoices, rules, name]);
  const left = useReadAll(mine, data, read), failed = mine.filter(x => data[x.id]?.err || (data[x.id]?.rows && !data[x.id].rows.length)).length;
  const bought = useMemo(() => matchItems(mine, data, true).map(i => {
    const last = i.offers.find(o => !unsure(o)), k = vat ? 1 + VAT : 1;  // newest first; a price that wasn't read for certain is not shown
    return { ...i, last: last || i.offers[0], date: (last || i.offers[0]).inv.date, uom: (last || i.offers[0]).uom, price: last ? r2(last.price * k) : null, list: last ? r2(last.list * k) : null, off: last?.off || 0, doubt: !last || !!i.check };
  }), [mine, data, vat]);
  // items that came with a delivery note and are on no invoice yet: once each, and gone from here when the invoice arrives
  const mineNotes = useMemo(() => noteFiles.filter(f => f.supplier === name || name === base.name), [noteFiles, name, base.name]), goods = useGoods(mineNotes);
  const rows = useMemo(() => {
    if (left) return bought;
    const have = new Set(bought.map(i => i.key)), fresh = new Map(), k = vat ? 1 + VAT : 1;
    for (const n of notesOf(mineNotes, goods.docs).notes.sort((a, b) => a.date.localeCompare(b.date))) for (const r of n.items.values()) {
      const desc = cleanName(r.desc), key = keyOf({ sku: r.sku, desc }, true); if (!key || have.has(key) || !(r.qty > 0)) continue;
      const net = r.price || r.list, old = fresh.get(key); if (!net && old?.price != null) continue;
      fresh.set(key, { key, sku: r.sku, desc, uom: r.uom, date: n.date, note: n.no, words: wordsIn(`${desc} ${r.sku}`).join(' '), price: net ? r2(net * k) : null, list: net ? r2(Math.max(r.list || 0, net) * k) : null, off: 0, offers: [], doubt: false });
    }
    return [...bought, ...fresh.values()];
  }, [bought, goods.docs, mineNotes, left, vat]); // eslint-disable-line
  const ws = wordsIn(q), shown = rows.filter(i => ws.every(w => i.words.includes(w))).sort(SORT[sort][1]), doubt = rows.filter(i => i.doubt).length;
  useEffect(() => setMax(100), [q, sort, name]);
  const send = async kind => {
    setBusy(kind);
    try {
      const said = await sharePdf(kind === 'csv' ? pricesCsv(shown, name, vat) : await pricesPdf(shown, name, vat, new Date().toLocaleDateString('en-CA')), `מחירון ${name}`, kind);
      if (said) toast(said);
    } catch (e) { toast(e.message || 'הפקת הקובץ נכשלה'); }
    setBusy('');
  };
  if (!name) return <p className="muted">עדיין אין חשבוניות של ספקים, אז אין ממה לבנות מחירון.</p>;
  return (
    <section className="cmp prices">
      <div className="price-top"><label>ספק<select id="price-store" value={name} onChange={e => setPick(e.target.value)}>{base.all.map(n => <option key={n}>{n}</option>)}</select></label>
        <div className="chips" role="radiogroup" aria-label={'מע"מ'}>{[[false, 'לפני מע"מ'], [true, 'כולל מע"מ']].map(([v, t]) => <button key={t} role="radio" aria-checked={vat === v} className={vat === v ? 'on' : ''} onClick={() => setVat(v)}>{t}</button>)}</div></div>
      <div className="search cmp-find">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input id="price-q" type="search" placeholder={'חיפוש לפי שם או מק"ט'} value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש במחירון" />
        {q && <button className="ghost" onClick={() => setQ('')} aria-label="ניקוי החיפוש">✕</button>}
      </div>
      <div className="chips" role="radiogroup" aria-label="סידור">{Object.entries(SORT).map(([k, [t]]) => <button key={k} role="radio" aria-checked={sort === k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{t}</button>)}</div>
      {left > 0 && <p className="cmp-wait" role="status">בונה את המחירון… נשארו {left} מתוך {mine.length} חשבוניות</p>}
      <p className="muted small" aria-live="polite">{shown.length === 1 ? 'פריט אחד' : `${shown.length} פריטים`}{doubt > 0 && ` · ${doubt} לבדיקה`}{!left && failed > 0 && ` · ${failed === 1 ? 'מחשבונית אחת לא נקראו פריטים' : `מ-${failed} חשבוניות לא נקראו פריטים`}`}</p>
      {!shown.length && !left && <p className="muted">{q ? 'לא נמצא פריט כזה במחירון.' : 'לא נמצאו פריטים בחשבוניות של הספק הזה.'}</p>}
      <ul className="find-list">{shown.slice(0, max).map(i => <li key={i.key}><button className="ghost find-item" onClick={() => (i.note ? (location.hash = '#/notes') : setItem(i))}>
        <ItemPic item={i} /><span><b>{i.desc || 'פריט'}</b><small className="muted">{i.sku ? <>מק"ט <span dir="ltr">{i.sku}</span></> : 'בלי מק"ט'}</small><small className="muted">{i.note ? `מתעודה ${i.note}, ` : 'נכון ל-'}{dmy(i.date)}{i.uom && ` · ל${i.uom === 'יח' ? 'יחידה' : i.uom}`}</small></span>
        <span className="find-price">{i.price == null ? <small>{i.note ? 'עוד אין מחיר' : 'לבדיקה'}</small> : <><b>{money(i.price)}</b>{i.off > 0 && <small className="muted"><s>{money(i.list)}</s> · {i.off}% הנחה</small>}{i.doubt ? <small className="find-disc">לבדיקה</small> : !i.note && i.from !== i.to && <Change v={i.change} />}</>}</span>
      </button></li>)}</ul>
      {shown.length > max && <button onClick={() => setMax(max + 200)}>הצגת עוד פריטים ({shown.length - max})</button>}
      {shown.length > 0 && <div className="price-out"><button className="primary" disabled={!!busy || left > 0} onClick={() => send('pdf')}>{busy === 'pdf' ? 'מכין…' : 'מחירון PDF'}</button><button disabled={!!busy || left > 0} onClick={() => send('csv')}>קובץ לאקסל</button></div>}
      {rows.length > 0 && !left && <PhotoPack items={rows} rules={rules} />}
      <p className="muted small">המחיר הוא ליחידה, אחרי הנחה, מהחשבונית האחרונה שבה הפריט נקנה. חשבונית חדשה מעדכנת את המחירון לבד. פריט שהגיע בתעודת משלוח ועוד לא בחשבונית נוסף פעם אחת, והמחיר שלו מתעדכן כשהחשבונית מגיעה.</p>
      <History item={item} hidden={!!view} list={mine} nameOf={x => names[x.id]} data={data} read={read} open={inv => setView({ inv, key: item.key })} close={() => setItem(null)} />
      <Preview inv={view?.inv} name={view && names[view.inv.id]} focus={view ? (data[view.inv.id]?.rows || []).map((r, n) => ({ ...r, n })).filter(r => keyOf(r, true) === view.key) : null} basis={view && data[view.inv.id]?.basis}
        swap={n => { const d = data[view.inv.id]; keep(view.inv.id, d.rows.map((r, j) => (j === n ? { ...r, qty: r.unit, unit: r.qty, ok: true, at: r.at && { ...r.at, q: r.at.u, u: r.at.q } } : r)), d.basis); }} close={() => setView(null)} />
    </section>
  );
}
