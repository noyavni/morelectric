import { useEffect, useMemo, useState } from 'react';
import * as store from '../store.js';
import { Sheet, useToast } from '../components.jsx';
import { money } from '../util.js';
import { searchInvoices, folderNamesOf } from './Invoices.jsx';

// Comparing item prices between the owner's own invoices, by catalogue number (מק"ט).
// Items are read from each PDF on the device and kept there (localStorage); nothing goes to outside services.
const VAT = 0.18;
const MIN_DIFF = 0.005;
const saved = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };
const r2 = n => Math.round(n * 100) / 100;
const dmy = d => d.split('-').reverse().join('.');
const monthOf = d => d.slice(0, 7);
const heMonth = m => new Date(`${m}-15T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
const pct = x => `${Math.abs(x) < 0.01 ? (Math.abs(x) * 100).toFixed(1) : Math.round(Math.abs(x) * 100)}%`;
// A price change that is clear at a glance: a red arrow up, a green arrow down.
const SAME = 0.005;
function Change({ v, big }) {
  const dir = v >= SAME ? 'up' : v <= -SAME ? 'down' : 'same';
  if (dir === 'same') return big ? <span className="chg same big">ללא שינוי</span> : <span className="chg same">=</span>;
  return <span className={`chg ${dir}${big ? ' big' : ''}`} aria-label={`${dir === 'up' ? 'התייקר' : 'הוזל'} ב-${pct(v)}`}><i aria-hidden="true">{dir === 'up' ? '▲' : '▼'}</i>{big && (dir === 'up' ? 'התייקר ' : 'הוזל ')}{pct(v)}</span>;
}
const EYE = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>;
// What one unit really cost: the line's total by its quantity (a discount on the line counts), before VAT.
const unitOf = (r, basis) => { const u = r.total > 0 && r.qty > 0 ? r.total / r.qty : r.unit; return basis === 'incl' ? u / (1 + VAT) : u; };

// The same item across the invoices: the same catalogue number, exactly (the invoices are of one supplier).
// Returns [{ sku, desc, offers: [{ inv, price, qty }] (newest first), min, max, extra, change }].
const codeOf = r => { const k = store.skuKey(r.sku); return k.length >= 3 ? k : ''; };
export function matchItems(invoices, data) {
  const groups = new Map();
  for (const inv of invoices) {
    const d = data[inv.id];
    for (const r of d?.rows || []) {
      const price = unitOf(r, d.basis), k = codeOf(r);
      if (!(price > 0) || !k) continue;
      const g = groups.get(k) || { key: k, sku: r.sku, desc: '', by: new Map() };
      if (r.desc.length > g.desc.length) g.desc = r.desc;
      const o = g.by.get(inv.id) || { inv, qty: 0, sum: 0 }, q = r.qty || 1;  // twice on one invoice: the average price
      o.qty += q; o.sum += price * q; g.by.set(inv.id, o); groups.set(k, g);
    }
  }
  return [...groups.values()].map(({ by, ...g }) => {
    const offers = [...by.values()].map(o => ({ inv: o.inv, qty: o.qty, price: o.sum / o.qty })).sort((a, b) => b.inv.date.localeCompare(a.inv.date));
    const ps = offers.map(o => o.price), min = Math.min(...ps), max = Math.max(...ps);
    // the change over time is between the average prices of the first and the last month
    const months = [...new Set(offers.map(o => monthOf(o.inv.date)))].sort(), from = months[0], to = months[months.length - 1];
    const avg = m => { const x = offers.filter(o => monthOf(o.inv.date) === m); return x.reduce((t, o) => t + o.price * o.qty, 0) / x.reduce((t, o) => t + o.qty, 0); };
    return { ...g, offers, min, max, extra: offers.reduce((t, o) => t + (o.price - min) * o.qty, 0), from, to, change: (from === to ? ps[0] / ps[ps.length - 1] : avg(to) / avg(from)) - 1 };
  }).sort((a, b) => b.extra - a.extra || b.offers.length - a.offers.length || a.desc.localeCompare(b.desc, 'he'));
}

export function CompareScreen() {
  const toast = useToast();
  const [data, setData] = useState(null);
  useEffect(() => { Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([l, r]) => setData({ l, r })).catch(e => { toast(e.message); setData({ l: [], r: {} }); }); }, []); // eslint-disable-line
  return <>
    <header className="top"><div className="bar"><div><h1>השוואת חשבוניות</h1><p>אותו פריט, מחיר שונה: לפי מק"ט</p></div></div></header>
    <main>{data ? <InvoiceCompare invoices={data.l} rules={data.r} onAdd={inv => setData(d => ({ ...d, l: [...d.l, inv] }))}
      onAmount={(id, amount) => setData(d => ({ ...d, l: d.l.map(x => (x.id === id ? { ...x, amount } : x)) }))} /> : <div className="center muted">טוען…</div>}</main>
  </>;
}

function InvoiceCompare({ invoices, rules, onAdd, onAmount }) {
  const list = useMemo(() => [...invoices].sort((a, b) => b.date.localeCompare(a.date)), [invoices]);
  const names = useMemo(() => folderNamesOf(list, rules), [list, rules]);
  const nameOf = useMemo(() => x => names[x.id] || x.supplier || x.fileName || 'לא ידוע', [names]);
  const [ids, setIds] = useState(() => saved('mor-cmp-ids') || []);
  const chosen = ids.map(id => list.find(x => x.id === id)).filter(Boolean);
  const [data, setData] = useState({});   // invoice id → { rows, basis } | { busy } | { err }
  const [picking, setPicking] = useState(() => !(saved('mor-cmp-ids') || []).length);
  const [view, setView] = useState(null), [show, setShow] = useState('both'), [q, setQ] = useState('');
  const [mA, setMA] = useState(''), [mB, setMB] = useState('');
  useEffect(() => { localStorage.setItem('mor-cmp-ids', JSON.stringify(ids)); }, [ids]);

  const put = (id, d) => setData(m => ({ ...m, [id]: d }));
  const keep = (id, rows, basis) => { put(id, { rows, basis }); localStorage.setItem(`mor-cmp-${id}`, JSON.stringify({ rows, basis })); };
  const read = async (inv, again) => {
    const s = !again && saved(`mor-cmp-${inv.id}`);
    if (s?.rows?.length) { put(inv.id, { rows: s.rows, basis: s.basis || 'excl' }); return; }
    put(inv.id, { busy: true });
    try {
      const { readInvoiceLines } = await import('../pdf.js');
      const rows = await readInvoiceLines(await store.invoiceBlob(inv));
      // item prices that add up to the invoice's total include VAT
      const sum = rows.reduce((t, x) => t + x.total, 0);
      const basis = inv.amount && Math.abs(sum - inv.amount) / inv.amount < 0.02 ? 'incl' : 'excl';
      if (rows.length) keep(inv.id, rows, basis); else put(inv.id, { rows: [], basis });
    } catch (e) { put(inv.id, { err: e.message || 'הקריאה נכשלה' }); }
  };
  // read every chosen invoice that wasn't read yet, one after the other
  const todo = chosen.filter(x => !data[x.id]), reading = chosen.some(x => data[x.id]?.busy);
  useEffect(() => { if (todo.length && !reading) read(todo[0]); }, [todo.length, reading]); // eslint-disable-line

  const toggle = x => setIds(a => (a.includes(x.id) ? a.filter(i => i !== x.id) : [...a, x.id]));
  const addMany = xs => setIds(a => [...a, ...xs.map(x => x.id).filter(id => !a.includes(id))]);

  const months = [...new Set(chosen.map(x => monthOf(x.date)))].sort();
  const a = months.includes(mA) ? mA : '', b = months.includes(mB) ? mB : '', between = a && b && a !== b;
  const used = between ? chosen.filter(x => [a, b].includes(monthOf(x.date))) : chosen;
  const items = useMemo(() => matchItems(used, data), [ids, data, list, a, b]); // eslint-disable-line
  const both = items.filter(i => i.offers.length > 1), diff = both.filter(i => i.max - i.min > MIN_DIFF);
  const ups = both.filter(i => i.change >= SAME), downs = both.filter(i => i.change <= -SAME);
  const extra = diff.reduce((t, i) => t + i.extra, 0);
  const k = store.skuKey(q), base = show === 'up' ? ups : show === 'down' ? downs : show === 'all' ? items : both;
  const shown = q.trim() ? base.filter(i => i.desc.toLowerCase().includes(q.trim().toLowerCase()) || (k && i.key.includes(k))) : base;
  const oneName = new Set(chosen.map(nameOf)).size < 2;
  const wait = todo.length + (reading ? 1 : 0);

  return (
    <section className="cmp">
      {!picking && <>
        <div className="cmp-top"><span className="lbl">{chosen.length} חשבוניות בהשוואה</span>
          <span><button className="small" onClick={() => setPicking(true)}>הוספת חשבוניות</button> {chosen.length > 0 && <button className="ghost small" onClick={() => { setIds([]); setPicking(true); }}>ניקוי</button>}</span></div>
        <ul className="cmp-invs">{chosen.map(x => <Chosen key={x.id} inv={x} name={nameOf(x)} d={data[x.id]} keep={keep} reread={() => read(x, true)} view={() => setView(x)} remove={() => toggle(x)} />)}</ul>
      </>}
      {picking && <InvoicePicker list={list} rules={rules} nameOf={nameOf} chosen={chosen.map(x => x.id)} onToggle={toggle} onAddMany={addMany} onAdd={onAdd} onAmount={onAmount} setView={setView} onDone={() => setPicking(false)} />}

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
          {[['both', `משותפים (${both.length})`], ['up', `▲ התייקרו (${ups.length})`], ['down', `▼ הוזלו (${downs.length})`], ['all', `כל הפריטים (${items.length})`]].map(([v, t]) =>
            <button key={v} role="radio" aria-checked={show === v} className={show === v ? 'on' : ''} onClick={() => setShow(v)}>{t}</button>)}
        </div>
        <div className="search cmp-find">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input id="cmp-item-q" type="search" placeholder={'חיפוש פריט: מק"ט או שם'} value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש פריט" />
        </div>
        {!wait && !shown.length && <p className="muted">{q.trim() ? 'לא נמצא פריט כזה.' : show === 'up' && both.length ? 'אף פריט לא התייקר.' : show === 'down' && both.length ? 'אף פריט לא הוזל.' : 'אין פריטים עם אותו מק"ט ביותר מחשבונית אחת. אפשר לבדוק ב"פריטים" של כל חשבונית שהמק"טים נקראו נכון.'}</p>}
        <ol className="cmp-list">{shown.map(i => (
          <li key={i.key} className={`cmp-item${i.offers.length < 2 ? '' : i.change >= SAME ? ' went-up' : i.change <= -SAME ? ' went-down' : ''}`}>
            <div className="cmp-head"><div><b>{i.desc || 'פריט'}</b><span className="muted small"> · מק"ט <span dir="ltr">{i.sku}</span></span></div>{i.offers.length > 1 && <Change v={i.change} big />}</div>
            <div className="cmp-bars">{i.offers.map((o, n) => {
              const prev = i.offers[n + 1], best = i.offers.length > 1 && i.max - i.min > MIN_DIFF && o.price - i.min <= MIN_DIFF;
              return <button key={o.inv.id} className={`cmp-row cmp-offer${best ? ' best' : ''}`} onClick={() => setView(o.inv)}>
                <span className="cmp-who">{heMonth(monthOf(o.inv.date))}<small className="muted">{dmy(o.inv.date)} · {oneName ? '' : `${nameOf(o.inv)} · `}{o.qty} יח'</small></span>
                <b>{money(r2(o.price))}</b>
                <span className="cmp-tag">{prev && <Change v={o.price / prev.price - 1} />}{best && <small>הכי זול</small>}</span>
              </button>;
            })}</div>
            {i.offers.length > 1 && Math.abs(i.change) >= SAME && i.from !== i.to && <p className="cmp-change">מ{heMonth(i.from)} ל{heMonth(i.to)}</p>}
            {i.extra > MIN_DIFF && <p className="cmp-save">הפרש של {money(r2(i.max - i.min))} ליחידה · שילמת {money(r2(i.extra))} יותר מול המחיר הזול</p>}
          </li>))}</ol>
        <p className="muted small">כל המחירים ליחידה, לפני מע"מ ואחרי הנחה בשורה. החץ בכל שורה הוא מול הקנייה הקודמת. לחיצה על שורה פותחת את החשבונית.</p>
      </>}
      <Preview inv={view} name={view && nameOf(view)} on={view && ids.includes(view.id)} toggle={() => { toggle(view); setView(null); }} close={() => setView(null)} />
    </section>
  );
}

// A chosen invoice: how many items were read, whether its prices include VAT, and the items themselves for fixing.
function Chosen({ inv, name, d, keep, reread, view, remove }) {
  const [open, setOpen] = useState(false);
  const rows = d?.rows || [], noSku = rows.filter(r => !codeOf(r)).length;
  const set = (i, f, v) => keep(inv.id, rows.map((r, j) => { if (j !== i) return r; const n = { ...r, [f]: f === 'sku' || f === 'desc' ? v : Number(v) || 0 }; if (f === 'qty' || f === 'unit') n.total = r2(n.qty * n.unit); return n; }), d.basis);
  return (
    <li>
      <div className="cmp-inv">
        <div><b>{name}</b><span className="muted small"> · {dmy(inv.date)}</span>
          <div className="small muted">{!d || d.busy ? 'קורא פריטים…' : d.err ? <span className="err">{d.err}</span> : rows.length ? `${rows.length} פריטים${noSku ? ` · ${noSku} בלי מק"ט` : ''}` : 'לא נמצאו פריטים בקובץ (אולי הוא סרוק)'}</div></div>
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
          <button className="ghost danger small" onClick={() => keep(inv.id, rows.filter((_, j) => j !== i), d.basis)}>הסרת הפריט</button>
        </div>)}
        <div className="row-gap">
          <button className="small" onClick={() => keep(inv.id, [...rows, { sku: '', desc: '', qty: 1, unit: 0, total: 0 }], d.basis || 'excl')}>הוספת פריט</button>
          <button className="ghost small" onClick={reread}>קריאה מחדש מהקובץ</button>
        </div>
      </div>}
    </li>
  );
}

function Preview({ inv, name, on, toggle, close }) {
  const toast = useToast();
  const [v, setV] = useState({});
  useEffect(() => {
    if (!inv) return;
    let off = false, url = '';
    setV({});
    (async () => {
      const blob = await store.invoiceBlob(inv); if (off) return;
      url = URL.createObjectURL(blob);
      const { pdfPages } = await import('../pdf.js');
      const r = await pdfPages(blob).catch(() => ({ pages: [], total: 0 }));
      if (!off) setV({ url, ...r });
    })().catch(e => { if (!off) { toast(e.message); close(); } });
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [inv?.id]); // eslint-disable-line
  return (
    <Sheet open={!!inv} onClose={close} label="תצוגה מקדימה">
      {inv && <>
        <h3>{name}</h3>
        <p className="muted small" style={{ margin: '2px 0 0' }}>{dmy(inv.date)}{inv.amount ? ` · ${money(inv.amount)}` : ''}</p>
        <div className="pv-pages">
          {!v.pages ? <div className="center muted">טוען את החשבונית…</div>
            : v.pages.length ? v.pages.map((src, i) => <img key={i} src={src} alt={`עמוד ${i + 1} של החשבונית`} />)
            : <iframe className="pdf" title="החשבונית" src={v.url} />}
          {v.total > (v.pages?.length || 0) && v.pages?.length > 0 && <a className="btn small" href={v.url} target="_blank" rel="noopener">כל {v.total} העמודים</a>}
        </div>
        <div className="row-gap">
          <button className={on ? '' : 'pri'} onClick={toggle}>{on ? 'הסרה מההשוואה' : 'הוספה להשוואה'}</button>
          <button className="ghost" onClick={close}>סגירה</button>
        </div>
      </>}
    </Sheet>
  );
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
