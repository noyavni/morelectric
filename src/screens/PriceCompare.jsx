import { useEffect, useMemo, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast } from '../components.jsx';
import { money } from '../util.js';
import { searchInvoices, folderNamesOf } from './Invoices.jsx';

// Comparing a supplier's invoice with electrical stores, item by item, by catalogue number (מק"ט).
// Only stores with a real price and a known VAT basis take part: no "call for price", no 0.00, no "from".
export const VAT = 0.18;
// The store to compare with: ארכה only (the owner's choice). More can be added in the store list.
const STORES = [['ארכה', 'www.erco.co.il', 'https://www.erco.co.il/b2c/catalogsearch/result/?q={q}']];
const DAY = 864e5;
const SUB = 'תחליף: ';  // a similar product of another brand: shown, never counted as a saving
const BY = ' ✓ תואם לפי: ';     // what was cross-checked: name, model, catalogue number
const isSub = p => (p.title || '').startsWith(SUB);
const ex = (price, vat) => (vat === 'incl' ? price / (1 + VAT) : price);   // before VAT
const inc = (price, vat) => (vat === 'incl' ? price : price * (1 + VAT));  // including VAT
const fmtDate = iso => { const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`; };
const saved = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };

// The bottom-bar tab: loads the invoices and the supplier names, then the comparison.
export function CompareScreen() {
  const toast = useToast();
  const [data, setData] = useState(null);
  useEffect(() => { Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([l, r]) => setData({ l, r })).catch(e => { toast(e.message); setData({ l: [], r: {} }); }); }, []); // eslint-disable-line
  return <>
    <header className="top"><div className="bar"><div><h1>השוואת מחירים</h1><p>חשבונית חומרים מול חנויות החשמל, לפי מק"ט</p></div></div></header>
    <main>{data ? <PriceCompare invoices={data.l} rules={data.r} onAdd={inv => setData(d => ({ ...d, l: [...d.l, inv] }))}
      onAmount={(id, amount) => setData(d => ({ ...d, l: d.l.map(x => (x.id === id ? { ...x, amount } : x)) }))} /> : <div className="center muted">טוען…</div>}</main>
  </>;
}

export default function PriceCompare({ invoices, rules = {}, onAdd, onAmount }) {
  const toast = useToast();
  const list = useMemo(() => [...invoices].sort((a, b) => b.date.localeCompare(a.date)), [invoices]);
  const [invId, setInvId] = useState(() => localStorage.getItem('mor-cmp-inv') || '');
  const [rows, setRows] = useState(null);           // the invoice's items, editable
  const [basis, setBasis] = useState('excl');       // the invoice's item prices: before VAT or including
  const [prices, setPrices] = useState([]);
  const [vatStatus, setVatStatus] = useState(() => localStorage.getItem('mor-vat') || 'licensed');  // licensed: עוסק מורשה / חברה; exempt: עוסק פטור
  const [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [stores, setStores] = useState(() => saved('mor-cmp-stores5') || STORES);
  const inv = list.find(x => x.id === invId);
  const cmp = vatStatus === 'exempt' ? inc : ex;     // the amount that really costs the owner

  useEffect(() => { store.listPrices().then(setPrices).catch(e => setErr(e.message)); }, []);
  useEffect(() => { localStorage.setItem('mor-vat', vatStatus); }, [vatStatus]);
  useEffect(() => { localStorage.setItem('mor-cmp-stores5', JSON.stringify(stores)); }, [stores]);
  useEffect(() => {  // the items read before for this invoice
    localStorage.setItem('mor-cmp-inv', invId);
    const s = invId && saved(`mor-cmp-${invId}`);
    setRows(s?.rows || null); setBasis(s?.basis || 'excl');
  }, [invId]);
  const keep = (r, b = basis, id = invId) => { setRows(r); localStorage.setItem(`mor-cmp-${id}`, JSON.stringify({ rows: r, basis: b })); };

  const read = async (x = inv) => {
    setBusy('קורא את הפריטים…'); setErr('');
    let r = null;
    try {
      const inv = x;
      const { readInvoiceLines } = await import('../pdf.js');
      r = await readInvoiceLines(await store.invoiceBlob(inv));
      // the invoice's total tells whether the item prices include VAT
      const sum = r.reduce((t, x) => t + x.total, 0);
      const b = inv.amount && Math.abs(sum - inv.amount) / inv.amount < 0.02 ? 'incl' : 'excl';
      setBasis(b); keep(r, b, inv.id);
      if (!r.length) setErr('לא נמצאו שורות פריטים בקובץ. אפשר להוסיף פריטים ידנית.');
    } catch (e) { setErr(e.message || 'הקריאה נכשלה'); }
    setBusy('');
    return r;
  };
  // choosing or uploading an invoice starts everything: read the items, then search every store for each of them
  // (an item whose price was checked in the last 24 hours isn't searched again)
  const go = async x => {
    setInvId(x.id);
    const r = saved(`mor-cmp-${x.id}`)?.rows || await read(x);
    if (r?.length) await searchAll(r, true);
  };

  const bySku = useMemo(() => {
    const m = new Map();
    for (const p of prices) if (p.price > 0 && (p.vat === 'incl' || p.vat === 'excl')) m.set(p.sku, [...(m.get(p.sku) || []), p]);
    return m;
  }, [prices]);
  const lines = (rows || []).map(r => {
    const mine = cmp(r.unit, basis);
    const offers = (bySku.get(store.skuKey(r.sku)) || []).map(p => ({ ...p, cost: cmp(p.price, p.vat) })).sort((a, b) => a.cost - b.cost);
    const best = offers.find(o => !isSub(o));
    return { ...r, mine, offers, best, save: best && best.cost < mine ? (mine - best.cost) * r.qty : 0 };
  });
  const compared = lines.filter(l => l.best);
  const totalMine = compared.reduce((t, l) => t + l.mine * l.qty, 0), totalSave = compared.reduce((t, l) => t + l.save, 0);

  const setRow = (i, k, v) => keep(rows.map((r, j) => (j === i ? { ...r, [k]: k === 'sku' || k === 'desc' ? v : Number(v) || 0 } : r)));
  const add = async (p) => { try { const row = await store.savePrice(p); setPrices(ps => [row, ...ps.filter(x => !(x.sku === row.sku && x.store === row.store))]); toast('המחיר נשמר ויופיע גם בחשבוניות הבאות'); return true; } catch (e) { toast(e.message); return false; } };
  const [auto, setAuto] = useState(''), [missed, setMissed] = useState({});  // sku → [{store, why}]
  // The codes to look for: the invoice's item number, the same without a supplier's letter prefix (ge674605 → 674605),
  // and catalogue numbers written in the description (SH26008700). The first that a store knows wins for that store.
  const searchOne = async l => {
    const codes = codesOf(l);
    let left = stores, found = [], missed = [], stop = '';
    // a product link saved before for this item: read the page again (an open page, allowed by the store's rules)
    for (const p of prices.filter(p => p.sku === store.skuKey(l.sku) && p.url)) {
      const st = stores.find(([n]) => n === p.store); if (!st) continue;
      try { const h = await store.readPricePage(p.url, st[0], st[1], l.sku); if (h) { found.push({ ...h, title: p.title || h.title }); left = left.filter(([n]) => n !== st[0]); } } catch { /* page gone: search again */ }
    }
    for (const [name, domain] of left) {
      const r = await store.findPrice(codes, l.desc, name, domain);
      if (r.found) found.push({ ...r.found, title: (r.found.match === 'similar' ? SUB : '') + (r.found.title || l.desc) + (r.found.by?.length ? `${BY}${r.found.by.join(', ')}` : '') });
      else if (r.missed) missed.push(r.missed);
    }
    if (/מפתח|מכסת/.test(missed[0]?.why || '')) stop = missed[0].why;
    else { const m = saved('mor-cmp-miss2') || {}, k = store.skuKey(l.sku); if (found.length) delete m[k]; else m[k] = Date.now(); localStorage.setItem('mor-cmp-miss2', JSON.stringify(m)); }
    const kept = [];
    for (const f of found) {
      try { kept.push(await store.savePrice({ sku: l.sku, store: f.store, price: f.price, vat: f.vat, url: f.url, title: f.title || l.desc })); } catch { /* not a valid price */ }
    }
    if (kept.length) setPrices(ps => [...kept, ...ps.filter(x => !kept.some(n => n.sku === x.sku && n.store === x.store))]);
    setMissed(m => ({ ...m, [store.skuKey(l.sku)]: missed.filter(x => left.some(([n]) => n === x.store)) }));
    if (stop) throw new Error(stop);
    return kept.length;
  };
  const searchAll = async (list = rows, freshOnly = false) => {
    const recent = k => prices.some(p => p.sku === k && Date.now() - new Date(p.checkedAt) < DAY) || !prices.some(p => p.sku === k) && Date.now() - ((saved('mor-cmp-miss2') || {})[k] || 0) < 14 * DAY;  // not found lately: don't spend the free quota again
    const todo = (list || []).filter(r => store.skuKey(r.sku).length >= 4 && !(freshOnly && recent(store.skuKey(r.sku))));
    if (!todo.length) { if (!freshOnly) toast('אין פריטים עם מק"ט לחיפוש'); return; }
    let n = 0, i = 0, fail = '';
    for (const l of todo) {
      setAuto(`מחפש ${++i} מתוך ${todo.length}…`);
      try { n += await searchOne(l); } catch (e) { fail = e.message; if (/הועלתה|מחובר|מפתח|מכסת/.test(fail)) break; }
    }
    setAuto('');
    toast(fail && !n ? fail : n ? `נמצאו ${n} מחירים בחנויות` : 'לא נמצאו מחירים עם מע"מ ברור בחנויות');
  };
  const fromLink = async (l, url, name, domain) => {
    const h = await store.readPricePage(url, name, domain, l.sku);
    const row = await store.savePrice({ sku: l.sku, store: name, price: h.price, vat: h.vat, url: h.url, title: h.title || l.desc });
    setPrices(ps => [row, ...ps.filter(x => !(x.sku === row.sku && x.store === row.store))]);
    toast(`נשמר: ${money(h.price)} ${h.vat === 'incl' ? 'כולל מע"מ' : 'לפני מע"מ'}`);
  };
  const del = async id => { try { await store.deletePrice(id); setPrices(ps => ps.filter(x => x.id !== id)); } catch (e) { toast(e.message); } };

  return (
    <section className="cmp">
      <p className="muted small kind-note">בוחרים חשבונית חומרים, והמערכת קוראת את הפריטים לפי מק"ט ומשווה לכל פריט את המחיר בחנויות. נכנסות להשוואה רק חנויות עם מחיר אמיתי, שידוע אם הוא כולל מע"מ או לפני מע"מ.</p>

      <div className="cmp-set">
        <InvoicePicker list={list} rules={rules} chosen={inv} onPick={go} onAdd={onAdd} onAmount={onAmount} />
        <fieldset className="plain">
          <legend>אני</legend>
          <div className="seg">
            <label><input type="radio" name="vat-st" checked={vatStatus === 'licensed'} onChange={() => setVatStatus('licensed')} />עוסק מורשה / חברה</label>
            <label><input type="radio" name="vat-st" checked={vatStatus === 'exempt'} onChange={() => setVatStatus('exempt')} />עוסק פטור</label>
          </div>
          <p className="muted small" style={{ margin: '6px 0 0' }}>{vatStatus === 'exempt' ? 'ההשוואה כוללת מע"מ, כי עוסק פטור לא מקזז אותו.' : 'ההשוואה לפני מע"מ, כי את המע"מ אתה מקזז.'}</p>
        </fieldset>
      </div>

      {inv && <>
        <div className="row-gap">
          <button className="pri" disabled={!!busy} onClick={async () => { const r = await read(); if (r?.length) await searchAll(r); }}>{busy || (rows ? 'קריאה מחדש של הפריטים' : 'קריאת הפריטים מהחשבונית')}</button>
          <button disabled={!!busy} onClick={() => keep([...(rows || []), { sku: '', desc: '', qty: 1, unit: 0, total: 0 }])}>הוספת פריט ידנית</button>
        </div>
        {err && <p className="err">{err}</p>}
      </>}

      {inv && rows && rows.length > 0 && <>
        <fieldset className="plain">
          <legend>המחירים בחשבונית הם</legend>
          <div className="seg">
            <label><input type="radio" name="inv-basis" checked={basis === 'excl'} onChange={() => { setBasis('excl'); keep(rows, 'excl'); }} />לפני מע"מ</label>
            <label><input type="radio" name="inv-basis" checked={basis === 'incl'} onChange={() => { setBasis('incl'); keep(rows, 'incl'); }} />כולל מע"מ</label>
          </div>
        </fieldset>

        <button className="pri cmp-auto" disabled={!!auto} onClick={() => searchAll()}>{auto || `חיפוש אוטומטי בחנויות (${stores.map(x => x[0]).join(', ')})`}</button>
        <div className="cmp-sum">
          <div><small>הושוו</small><b>{compared.length} מתוך {lines.length}</b><small>פריטים</small></div>
          <div><small>שילמת עליהם</small><b>{money(Math.round(totalMine * 100) / 100)}</b><small>{vatStatus === 'exempt' ? 'כולל מע"מ' : 'לפני מע"מ'}</small></div>
          <div className={totalSave > 0 ? 'hit' : ''}><small>חיסכון אפשרי</small><b>{money(Math.round(totalSave * 100) / 100)}</b><small>{totalSave > 0 && totalMine ? `${Math.round((totalSave / totalMine) * 100)}%` : 'אין זול יותר'}</small></div>
        </div>
        {compared.length < lines.length && <p className="muted small">החיסכון מחושב רק על הפריטים שנמצא להם מחיר בחנות. לשאר הפריטים מוסיפים מחיר דרך "חיפוש בחנויות".</p>}

        <ol className="cmp-list">
          {lines.map((l, i) => <Line key={i} l={l} i={i} stores={stores} missed={missed[store.skuKey(l.sku)]} searchOne={searchOne} fromLink={fromLink} vatStatus={vatStatus} setRow={setRow} add={add} del={del}
            remove={() => keep(rows.filter((_, j) => j !== i))} />)}
        </ol>

        <details className="cmp-stores">
          <summary>החנויות לחיפוש ({stores.length})</summary>
          <StoresEdit stores={stores} setStores={setStores} />
        </details>
      </>}
      
    </section>
  );
}

function Line({ l, i, stores, missed, searchOne, vatStatus, setRow, add, del, remove, fromLink }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ store: stores[0]?.[0] || '', price: '', vat: '', url: '' });
  const [link, setLink] = useState(''), [linkBusy, setLinkBusy] = useState(false), [linkErr, setLinkErr] = useState('');
  const code = codesOf(l)[1] || codesOf(l)[0] || l.sku;
  const [edit, setEdit] = useState(!l.sku && !l.desc), [busy, setBusy] = useState(false);
  const q = encodeURIComponent(l.sku || l.desc);
  const tag = vatStatus === 'exempt' ? 'כולל מע"מ' : 'לפני מע"מ';
  const submit = async e => {
    e.preventDefault();
    if (await add({ sku: l.sku, store: f.store, price: Number(f.price), vat: f.vat, url: f.url, title: l.desc })) setF({ ...f, price: '', vat: '', url: '' });
  };
  return (
    <li className={`cmp-item${l.save > 0 ? ' hit' : ''}`}>
      <div className="cmp-head">
        <div>
          <b>{l.desc || 'פריט'}</b>
          <span className="muted small"> · מק"ט <span dir="ltr">{l.sku || '—'}</span> · {l.qty} יח'</span>
        </div>
        <button className="ghost small" onClick={() => setEdit(!edit)} aria-expanded={edit}>✎</button>
      </div>
      {edit && <div className="cmp-edit">
        <label>מק"ט<input dir="ltr" value={l.sku} onChange={e => setRow(i, 'sku', e.target.value)} /></label>
        <label>תיאור<input value={l.desc} onChange={e => setRow(i, 'desc', e.target.value)} /></label>
        <label>כמות<input inputMode="decimal" value={l.qty} onChange={e => setRow(i, 'qty', e.target.value)} /></label>
        <label>מחיר ליחידה<input inputMode="decimal" value={l.unit} onChange={e => setRow(i, 'unit', e.target.value)} /></label>
        <button className="ghost danger small" onClick={remove}>הסרת הפריט</button>
      </div>}
      <div className="cmp-bars">
        <div className="cmp-row mine"><span>בחשבונית</span><b>{money(Math.round(l.mine * 100) / 100)}</b><span className="muted small">{tag} ליחידה</span></div>
        {l.offers.map(o => (
          <div key={o.id} className={`cmp-row${o === l.best && o.cost < l.mine ? ' best' : ''}`}>
            <span>{o.url ? <a href={o.url} target="_blank" rel="noopener">{o.store}</a> : o.store}{isSub(o) && <em className="cmp-sub">תחליף</em>}</span>
            <b>{money(Math.round(o.cost * 100) / 100)}</b>
            <span className="muted small">{isSub(o) ? <>{o.title.slice(SUB.length)} · לא נספר בחיסכון · </> : o.title?.includes(BY) && <>{o.title} · </>}פורסם {money(o.price)} {o.vat === 'incl' ? 'כולל מע"מ' : 'לפני מע"מ'} · נבדק {fmtDate(o.checkedAt)}{Date.now() - new Date(o.checkedAt) > DAY ? ' · נבדק לפני יותר מיממה' : ''}</span>
            <button className="ghost small" onClick={() => del(o.id)} aria-label={`מחיקת המחיר של ${o.store}`}>✕</button>
          </div>
        ))}
        {!l.offers.length && <p className="muted small" style={{ margin: '4px 0' }}>{missed ? 'לא נמצא מחיר בחנויות.' : 'עוד אין מחיר מחנות לפריט הזה.'}</p>}
        {(() => { const m = (missed || []).filter(x => !l.offers.some(o => o.store === x.store)); return m.length > 0 && <>
          <p className="muted small cmp-missed">{m.map(x => `${x.store}: ${x.why}`).join(' · ')}</p>
          {m.some(x => x.trace?.length) && <details className="cmp-trace"><summary>פרטי החיפוש (לשליחה לבדיקה)</summary>
            {m.filter(x => x.trace?.length).map(x => <div key={x.store}><b>{x.store}</b>
              <ol dir="ltr">{x.trace.map((t, k) => <li key={k}><span>{t.u}</span> <b>{t.s}</b></li>)}</ol></div>)}
          </details>}
        </>; })()}
      </div>
      {l.save > 0 && <p className="cmp-save">אצל {l.best.store} זול ב-{money(Math.round((l.mine - l.best.cost) * 100) / 100)} ליחידה · חיסכון {money(Math.round(l.save * 100) / 100)} על {l.qty} יח'</p>}
      {l.sku && <button className="linklike small" disabled={busy} onClick={async () => { setBusy(true); try { const n = await searchOne(l); if (!n) setOpen(true); } catch (e) { alert(e.message); } setBusy(false); }}>{busy ? 'מחפש…' : 'חיפוש אוטומטי לפריט'}</button>}
      <button className="linklike small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'סגירה' : 'חיפוש בארכה והוספת מחיר'}</button>
      {open && <div className="cmp-add">
        {l.sku && stores.map(([n, d, tpl]) => (
          <div key={d} className="cmp-link">
            <a className="btn small" target="_blank" rel="noopener" href={tpl ? tpl.replace('{q}', encodeURIComponent(code)) : `https://www.google.com/search?q=${encodeURIComponent(code)}+site%3A${d}`}>חיפוש ב{n} ({code})</a>
            <form onSubmit={async e => { e.preventDefault(); setLinkBusy(true); setLinkErr('');
              try { await fromLink(l, link.trim(), n, d); setLink(''); } catch (x) { setLinkErr(x.message); } setLinkBusy(false); }}>
              <label className="small">הדבקת הקישור למוצר ב{n}<input dir="ltr" type="url" inputMode="url" placeholder={`https://${d}/...`} value={link} onChange={e => setLink(e.target.value)} /></label>
              <button className="pri" disabled={linkBusy || !/^https?:\/\//.test(link.trim())}>{linkBusy ? 'קורא את המחיר…' : 'משיכת המחיר מהקישור'}</button>
              {linkErr && <p className="err small">{linkErr}</p>}
              <p className="muted small">מספיק פעם אחת: מכאן המערכת תקרא את הדף הזה לבד ותעדכן את המחיר בכל חשבונית עם הפריט.</p>
            </form>
          </div>
        ))}
        <div className="row-gap" style={{ marginTop: 6 }}>
          <a className="btn small" target="_blank" rel="noopener" href={`https://www.google.com/search?q=${q}+%D7%9E%D7%97%D7%99%D7%A8`}>חיפוש כללי בגוגל</a>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>או הקלדת מחיר:</p>
        {!l.sku ? <p className="muted small">כדי לשמור מחיר צריך מק"ט. לוחצים ✎ ומוסיפים אותו.</p> :
        <form className="cmp-form" onSubmit={submit}>
          <label>חנות<input list={`stores-${i}`} required value={f.store} onChange={e => setF({ ...f, store: e.target.value })} /></label>
          <datalist id={`stores-${i}`}>{stores.map(([n]) => <option key={n} value={n} />)}</datalist>
          <label>מחיר ליחידה (₪)<input inputMode="decimal" required value={f.price} onChange={e => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, '') })} /></label>
          <fieldset className="plain"><legend>המחיר באתר הוא</legend>
            <div className="seg">
              <label><input type="radio" name={`v-${i}`} required checked={f.vat === 'incl'} onChange={() => setF({ ...f, vat: 'incl' })} />כולל מע"מ</label>
              <label><input type="radio" name={`v-${i}`} checked={f.vat === 'excl'} onChange={() => setF({ ...f, vat: 'excl' })} />לפני מע"מ</label>
            </div>
          </fieldset>
          <label>קישור לדף המוצר (לא חובה)<input dir="ltr" type="url" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} /></label>
          <p className="muted small">מחיר 0, "צרו קשר" או "החל מ-" לא נשמרים. אם לא כתוב באתר אם המחיר כולל מע"מ, לא מוסיפים.</p>
          <button className="pri" disabled={!(Number(f.price) > 0) || !f.vat}>שמירת המחיר</button>
        </form>}
      </div>}
    </li>
  );
}

function StoresEdit({ stores, setStores }) {
  const [n, setN] = useState(''), [d, setD] = useState('');
  return <>
    <ul className="cmp-store-list">{stores.map(([name, dom]) => <li key={dom}><span>{name} · <span dir="ltr" className="muted">{dom}</span></span><button className="ghost small" onClick={() => setStores(stores.filter(s => s[1] !== dom))}>הסרה</button></li>)}</ul>
    <form className="row-gap" onSubmit={e => { e.preventDefault(); const dom = d.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''); if (n.trim() && dom) { setStores([...stores, [n.trim(), dom]]); setN(''); setD(''); } }}>
      <input placeholder="שם החנות" value={n} onChange={e => setN(e.target.value)} aria-label="שם החנות" />
      <input dir="ltr" placeholder="example.co.il" value={d} onChange={e => setD(e.target.value)} aria-label="כתובת האתר" />
      <button>הוספת חנות</button>
    </form>
  </>;
}

// Choosing the invoice: search, folders (one per business, as in the Invoices tab), and a preview before choosing.
const dmy = d => d.split('-').reverse().join('.');
function InvoicePicker({ list, rules, chosen, onPick, onAdd, onAmount }) {
  const toast = useToast();
  const [open, setOpen] = useState(!chosen), [q, setQ] = useState(''), [folder, setFolder] = useState('');
  const [view, setView] = useState(null);  // { inv, url }
  const names = useMemo(() => folderNamesOf(list, rules), [list, rules]);
  const nameOf = x => names[x.id] || x.supplier || x.fileName || 'לא ידוע';
  const folders = useMemo(() => {
    const m = new Map(); list.forEach(x => { const n = nameOf(x); m.set(n, (m.get(n) || 0) + 1); });
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'he'));
  }, [names]); // eslint-disable-line
  const shown = (q.trim() ? searchInvoices(list, q, rules) : list).filter(x => !folder || nameOf(x) === folder);
  const preview = async x => {
    setView({ inv: x, pages: null });
    try {
      const blob = await store.invoiceBlob(x), url = URL.createObjectURL(blob);
      const { pdfPages } = await import('../pdf.js');
      const r = await pdfPages(blob).catch(() => ({ pages: [], total: 0 }));
      setView(v => (v && v.inv.id === x.id ? { inv: x, url, ...r } : v));
    } catch (e) { toast(e.message); setView(null); }
  };
  const close = () => { if (view?.url) URL.revokeObjectURL(view.url); setView(null); };
  const [up, setUp] = useState(false), [more, setMore] = useState(80);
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
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) { toast('רק קובץ PDF'); return; }
    setUp(true);
    try {
      const { readInvoicePdf } = await import('../pdf.js');
      let meta = { date: new Date().toISOString().slice(0, 10), dateChecked: false };
      try { const r = await readInvoicePdf(f); meta = { date: r.date || meta.date, dateChecked: !!r.date, amount: r.amount }; } catch { /* keep today */ }
      const inv = await store.uploadInvoice(f, { ...meta, supplier: f.name.replace(/\.pdf$/i, '') });
      onAdd?.(inv); pick(inv); toast('החשבונית הועלתה ונשמרה גם במסך החשבוניות');
    } catch (x) { toast(x.message || 'ההעלאה נכשלה'); }
    setUp(false);
  };
  const pick = x => { onPick(x); setOpen(false); close(); setQ(''); };
  const eye = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>;
  return <>
    <span className="lbl">החשבונית לבדיקה <span className="muted small">· {list.length} חשבוניות במערכת</span></span>
    {chosen && !open ? (
      <div className="pick-chosen">
        <div><b>{nameOf(chosen)}</b><span className="muted small"> · {dmy(chosen.date)}{chosen.amount ? ` · ${money(chosen.amount)}` : ''}</span></div>
        <div className="row-gap" style={{ marginTop: 0 }}>
          <button className="ghost small icon" onClick={() => preview(chosen)} aria-label="תצוגה מקדימה">{eye}</button>
          <button className="small" onClick={() => setOpen(true)}>החלפה</button>
        </div>
      </div>
    ) : (
      <div className="picker">
        <input type="file" accept="application/pdf,.pdf" className="sr-only" id="cmp-up" onChange={upload} disabled={up} />
        <label htmlFor="cmp-up" className="btn file-btn pick-up">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>
          {up ? 'מעלה וקורא…' : 'העלאת חשבונית PDF מהטלפון'}
        </label>
        <p className="or small">או בחירה מהחשבוניות במערכת</p>
        <div className="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input id="cmp-q" type="search" placeholder="חיפוש: ספק, תאריך, סכום, מספר חשבונית…" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש חשבונית להשוואה" />
          {q && <button className="ghost" onClick={() => setQ('')} aria-label="ניקוי החיפוש">✕</button>}
        </div>
        <div className="chips pick-folders" role="radiogroup" aria-label="תיקייה">
          <button role="radio" aria-checked={!folder} className={!folder ? 'on' : ''} onClick={() => setFolder('')}>כל התיקיות</button>
          {folders.map(([n, c]) => <button key={n} role="radio" aria-checked={folder === n} className={folder === n ? 'on' : ''} onClick={() => setFolder(folder === n ? '' : n)}>{n} <span className="muted">({c})</span></button>)}
        </div>
        <ul className="pick-list">
          {shown.slice(0, more).map(x => (
            <li key={x.id} className={chosen?.id === x.id ? 'on' : ''}>
              <button className="ghost pick-main" onClick={() => preview(x)}>
                <b>{nameOf(x)}</b>
                <span className="muted small">{dmy(x.date)}{x.amount ? ` · ${money(x.amount)}` : ''}{x.subject ? ` · ${x.subject}` : ''}</span>
              </button>
              <button className="ghost small icon" onClick={() => preview(x)} aria-label={`תצוגה מקדימה של ${nameOf(x)}`}>{eye}</button>
              <button className="small" onClick={() => pick(x)}>בחירה</button>
            </li>
          ))}
          {!shown.length && <li className="muted small">לא נמצאה חשבונית.</li>}
        </ul>
        {shown.length > more && <button className="ghost small" onClick={() => setMore(more + 200)}>הצגת עוד {Math.min(200, shown.length - more)} מתוך {shown.length - more} נוספות</button>}
        <button className="ghost small" disabled={!!fixing} onClick={fixAmounts}>{fixing || 'תיקון הסכומים לסכום הכולל מע"מ (לפי הקבצים)'}</button>
        {chosen && <button className="ghost small" onClick={() => setOpen(false)}>ביטול</button>}
      </div>
    )}
    <Sheet open={!!view} onClose={close} label="תצוגה מקדימה">
      {view && <>
        <h3>{nameOf(view.inv)}</h3>
        <p className="muted small" style={{ margin: '2px 0 0' }}>{dmy(view.inv.date)}{view.inv.amount ? ` · ${money(view.inv.amount)}` : ''}</p>
        <div className="pv-pages">
          {!view.pages ? <div className="center muted">טוען את החשבונית…</div>
            : view.pages.length ? view.pages.map((src, i) => <img key={i} src={src} alt={`עמוד ${i + 1} של החשבונית`} />)
            : <iframe className="pdf" title="החשבונית" src={view.url} />}
          {view.total > (view.pages?.length || 0) && view.pages?.length > 0 && <a className="btn small" href={view.url} target="_blank" rel="noopener">כל {view.total} העמודים</a>}
        </div>
        <div className="row-gap">
          <button className="pri" onClick={() => pick(view.inv)}>בחירת החשבונית להשוואה</button>
          <button className="ghost" onClick={close}>סגירה</button>
        </div>
      </>}
    </Sheet>
  </>;
}

export function codesOf(l) {
  const out = [], add = c => { const k = store.skuKey(c); if (k.length >= 5 && /\d{4,}/.test(k) && !out.includes(k)) out.push(k); };
  { const k = store.skuKey(l.sku); if (k.length >= 4) out.push(k); }  // the invoice's own number, as it is
  const m = store.skuKey(l.sku).match(/^[A-Z]{1,4}(\d{5,}[A-Z0-9]*)$/); if (m) add(m[1]);
  for (const t of String(l.desc || '').split(/[\s*,;()]+/)) if (/^[A-Za-z]{0,4}\d{5,}[A-Za-z0-9]*$|^[A-Za-z]{1,3}\d{2,}[A-Za-z0-9]{3,}$/.test(t) && /\d{5,}/.test(t)) add(t);
  return out.slice(0, 4);
}
