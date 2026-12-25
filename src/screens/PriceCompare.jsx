import { useEffect, useMemo, useState } from 'react';
import * as store from '../store.js';
import { useToast } from '../components.jsx';
import { money, invKindOf } from '../util.js';

// Comparing a supplier's invoice with electrical stores, item by item, by catalogue number (מק"ט).
// Only stores with a real price and a known VAT basis take part: no "call for price", no 0.00, no "from".
export const VAT = 0.18;
const STORES = [['ארכה', 'erco.co.il'], ['חשמל ישיר', 'yashir-group.biz']];
const DAY = 864e5;
const ex = (price, vat) => (vat === 'incl' ? price / (1 + VAT) : price);   // before VAT
const inc = (price, vat) => (vat === 'incl' ? price : price * (1 + VAT));  // including VAT
const fmtDate = iso => { const d = new Date(iso); return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`; };
const saved = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };

export default function PriceCompare({ invoices }) {
  const toast = useToast();
  const list = useMemo(() => invoices.filter(x => invKindOf(x) === 'expense').sort((a, b) => b.date.localeCompare(a.date)), [invoices]);
  const [invId, setInvId] = useState(() => localStorage.getItem('mor-cmp-inv') || '');
  const [rows, setRows] = useState(null);           // the invoice's items, editable
  const [basis, setBasis] = useState('excl');       // the invoice's item prices: before VAT or including
  const [prices, setPrices] = useState([]);
  const [vatStatus, setVatStatus] = useState(() => localStorage.getItem('mor-vat') || 'licensed');  // licensed: עוסק מורשה / חברה; exempt: עוסק פטור
  const [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [stores, setStores] = useState(() => saved('mor-cmp-stores') || STORES);
  const inv = list.find(x => x.id === invId);
  const cmp = vatStatus === 'exempt' ? inc : ex;     // the amount that really costs the owner

  useEffect(() => { store.listPrices().then(setPrices).catch(e => setErr(e.message)); }, []);
  useEffect(() => { localStorage.setItem('mor-vat', vatStatus); }, [vatStatus]);
  useEffect(() => { localStorage.setItem('mor-cmp-stores', JSON.stringify(stores)); }, [stores]);
  useEffect(() => {  // the items read before for this invoice
    localStorage.setItem('mor-cmp-inv', invId);
    const s = invId && saved(`mor-cmp-${invId}`);
    setRows(s?.rows || null); setBasis(s?.basis || 'excl');
  }, [invId]);
  const keep = (r, b = basis) => { setRows(r); localStorage.setItem(`mor-cmp-${invId}`, JSON.stringify({ rows: r, basis: b })); };

  const read = async () => {
    setBusy('קורא את הפריטים…'); setErr('');
    try {
      const { readInvoiceLines } = await import('../pdf.js');
      const r = await readInvoiceLines(await store.invoiceBlob(inv));
      // the invoice's total tells whether the item prices include VAT
      const sum = r.reduce((t, x) => t + x.total, 0);
      const b = inv.amount && Math.abs(sum - inv.amount) / inv.amount < 0.02 ? 'incl' : 'excl';
      setBasis(b); keep(r, b);
      if (!r.length) setErr('לא נמצאו שורות פריטים בקובץ. אפשר להוסיף פריטים ידנית.');
    } catch (e) { setErr(e.message || 'הקריאה נכשלה'); }
    setBusy('');
  };

  const bySku = useMemo(() => {
    const m = new Map();
    for (const p of prices) if (p.price > 0 && (p.vat === 'incl' || p.vat === 'excl')) m.set(p.sku, [...(m.get(p.sku) || []), p]);
    return m;
  }, [prices]);
  const lines = (rows || []).map(r => {
    const mine = cmp(r.unit, basis);
    const offers = (bySku.get(store.skuKey(r.sku)) || []).map(p => ({ ...p, cost: cmp(p.price, p.vat) })).sort((a, b) => a.cost - b.cost);
    const best = offers[0];
    return { ...r, mine, offers, best, save: best && best.cost < mine ? (mine - best.cost) * r.qty : 0 };
  });
  const compared = lines.filter(l => l.best);
  const totalMine = compared.reduce((t, l) => t + l.mine * l.qty, 0), totalSave = compared.reduce((t, l) => t + l.save, 0);

  const setRow = (i, k, v) => keep(rows.map((r, j) => (j === i ? { ...r, [k]: k === 'sku' || k === 'desc' ? v : Number(v) || 0 } : r)));
  const add = async (p) => { try { const row = await store.savePrice(p); setPrices(ps => [row, ...ps.filter(x => !(x.sku === row.sku && x.store === row.store))]); toast('המחיר נשמר ויופיע גם בחשבוניות הבאות'); return true; } catch (e) { toast(e.message); return false; } };
  const del = async id => { try { await store.deletePrice(id); setPrices(ps => ps.filter(x => x.id !== id)); } catch (e) { toast(e.message); } };

  return (
    <section className="cmp">
      <p className="muted small kind-note">בוחרים חשבונית חומרים, והמערכת קוראת את הפריטים לפי מק"ט ומשווה לכל פריט את המחיר בחנויות. נכנסות להשוואה רק חנויות עם מחיר אמיתי, שידוע אם הוא כולל מע"מ או לפני מע"מ.</p>

      <div className="cmp-set">
        <label htmlFor="cmp-inv">החשבונית לבדיקה</label>
        <select id="cmp-inv" value={invId} onChange={e => setInvId(e.target.value)}>
          <option value="">בחירת חשבונית…</option>
          {list.map(x => <option key={x.id} value={x.id}>{x.supplier || x.fileName} · {x.date.split('-').reverse().join('.')}{x.amount ? ` · ${money(x.amount)}` : ''}</option>)}
        </select>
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
          <button className="pri" disabled={!!busy} onClick={read}>{busy || (rows ? 'קריאה מחדש של הפריטים' : 'קריאת הפריטים מהחשבונית')}</button>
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

        <div className="cmp-sum">
          <div><small>הושוו</small><b>{compared.length} מתוך {lines.length}</b><small>פריטים</small></div>
          <div><small>שילמת עליהם</small><b>{money(Math.round(totalMine * 100) / 100)}</b><small>{vatStatus === 'exempt' ? 'כולל מע"מ' : 'לפני מע"מ'}</small></div>
          <div className={totalSave > 0 ? 'hit' : ''}><small>חיסכון אפשרי</small><b>{money(Math.round(totalSave * 100) / 100)}</b><small>{totalSave > 0 && totalMine ? `${Math.round((totalSave / totalMine) * 100)}%` : 'אין זול יותר'}</small></div>
        </div>
        {compared.length < lines.length && <p className="muted small">החיסכון מחושב רק על הפריטים שנמצא להם מחיר בחנות. לשאר הפריטים מוסיפים מחיר דרך "חיפוש בחנויות".</p>}

        <ol className="cmp-list">
          {lines.map((l, i) => <Line key={i} l={l} i={i} stores={stores} vatStatus={vatStatus} setRow={setRow} add={add} del={del}
            remove={() => keep(rows.filter((_, j) => j !== i))} />)}
        </ol>

        <details className="cmp-stores">
          <summary>החנויות לחיפוש ({stores.length})</summary>
          <StoresEdit stores={stores} setStores={setStores} />
        </details>
      </>}
      {!list.length && <div className="empty">עוד אין חשבוניות הוצאה להשוואה.</div>}
    </section>
  );
}

function Line({ l, i, stores, vatStatus, setRow, add, del, remove }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ store: stores[0]?.[0] || '', price: '', vat: '', url: '' });
  const [edit, setEdit] = useState(!l.sku && !l.desc);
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
            <span>{o.url ? <a href={o.url} target="_blank" rel="noopener">{o.store}</a> : o.store}</span>
            <b>{money(Math.round(o.cost * 100) / 100)}</b>
            <span className="muted small">פורסם {money(o.price)} {o.vat === 'incl' ? 'כולל מע"מ' : 'לפני מע"מ'} · נבדק {fmtDate(o.checkedAt)}{Date.now() - new Date(o.checkedAt) > 30 * DAY ? ' · כדאי לבדוק שוב' : ''}</span>
            <button className="ghost small" onClick={() => del(o.id)} aria-label={`מחיקת המחיר של ${o.store}`}>✕</button>
          </div>
        ))}
        {!l.offers.length && <p className="muted small" style={{ margin: '4px 0' }}>עוד אין מחיר מחנות לפריט הזה.</p>}
      </div>
      {l.save > 0 && <p className="cmp-save">אצל {l.best.store} זול ב-{money(Math.round((l.mine - l.best.cost) * 100) / 100)} ליחידה · חיסכון {money(Math.round(l.save * 100) / 100)} על {l.qty} יח'</p>}
      <button className="linklike small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'סגירה' : 'חיפוש בחנויות והוספת מחיר'}</button>
      {open && <div className="cmp-add">
        <div className="row-gap" style={{ marginTop: 6 }}>
          {stores.map(([n, d]) => <a key={d} className="btn small" target="_blank" rel="noopener" href={`https://www.google.com/search?q=${q}+site%3A${d}`}>{n}</a>)}
          <a className="btn small" target="_blank" rel="noopener" href={`https://www.google.com/search?q=${q}+%D7%9E%D7%97%D7%99%D7%A8`}>חיפוש כללי</a>
        </div>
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
