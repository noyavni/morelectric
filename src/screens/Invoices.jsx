import { useCallback, useEffect, useRef, useState } from 'react';
import { zipSync } from 'fflate';
import * as store from '../store.js';
import { PULL_KEY, checkPull, isPullUrl, pullNow } from '../pullNow.js';
import { Sheet, copy, useToast } from '../components.jsx';
import { readInvoicePdf } from '../pdf.js';
import { yearReport, reportCsv, reportPdf, shareFile } from '../report.js';
import { today, parseDay, money, waLink, framed, INV_TOPICS, invTopicOf, invTopic, invKindOf, notInvoice, classifyDoc, ruleKeys, ruleFor, mergeByTaxId, mergeByLogo, normName, supplierByLogo, isVagueSupplier, guessOwnerTaxId, ownerIdsOf, readBill, isBrand, usageText, companyDomain, nameFromDomain, energyByAmount, BRAND_IDS, recurringBills } from '../util.js';
import { NewInvoices } from '../newInvoices.jsx';
import { gmailScript, gmailManifest, GMAIL_QUERY } from '../gmailScript.js';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const monthName = m => { const [y, n] = m.split('-'); return `${MONTHS[+n - 1]} ${y}`; };
const shortDate = k => { const d = parseDay(k); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
// Numbered by invoice date within its month: 01, 02, ...
const numbered = list => list.slice().sort((a, b) => a.date.localeCompare(b.date) || (a.receivedAt || '').localeCompare(b.receivedAt || '')).map((x, i) => ({ ...x, no: String(i + 1).padStart(2, '0') }));

import Bills, { billsOf } from './Bills.jsx';
export default function Invoices({ profile, news, sub, files, onFiles }) {
  const toast = useToast();
  const [raw, setList] = useState(null);
  const [rules, setRules] = useState({});
  const rulesRef = useRef({}); rulesRef.current = rules;
  const [kind, setKind] = useState('expense');   // expense | income
  const [sent, setSent] = useState([]);
  const [open, setOpen] = useState(null);       // month shown open
  const [view, setView] = useState(null);       // { inv, url }
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState('');
  const [howTo, setHowTo] = useState(false);
  const [q, setQ] = useState('');                // search across all invoices
  const [by, setBy] = useState('sender');        // sender (a folder per business, the default) | month | topic
  const [openGroup, setOpenGroup] = useState(null);
  const [wa, setWa] = useState(''); // WhatsApp link after the ZIP was downloaded
  const fileRef = useRef();
  const load = useCallback(() => Promise.all([store.listInvoices(), store.sentMonths(), store.listSupplierRules()]).then(([l, s, r]) => { setList(l); setSent(s); setRules(r); }).catch(e => toast(e.message)), []); // eslint-disable-line
  useEffect(() => { load(); }, [load]);

  // Read the real invoice date (and total) from PDFs that still carry the email's date.
  useEffect(() => {
    if (!raw) return;
    // also files whose date is impossible (in the future): read again with the new limits
    const todo = raw.filter(x => !x.manual && (!x.dateChecked || x.date > soon())).slice(0, 10);
    if (!todo.length) return;
    let off = false;
    (async () => {
      for (const inv of todo) {
        try {
          const r = await readInvoicePdf(await store.invoiceBlob(inv), dateBounds(inv));
          await store.saveInvoice({ id: inv.id, date: r.date || fallbackDay(inv), dateChecked: true, ...(inv.amount == null && r.amount && !r.foreign ? { amount: r.amount } : {}), ...(({ byLogo, ...f }) => f)(smartFields(inv, r, profile, rulesRef.current, raw)) });
        } catch { await store.saveInvoice({ id: inv.id, dateChecked: true }).catch(() => {}); }
      }
      if (!off) load();
    })();
    return () => { off = true; };
  }, [raw?.filter(x => !x.manual && (!x.dateChecked || x.date > soon())).length]); // eslint-disable-line

  // Once for every expense: the amount is read again from its file, as the final total including VAT. What was read is remembered,
  // so an amount the owner corrects by hand afterwards stays.
  const [fixed, setFixed] = useState('');
  const checked = raw?.filter(x => invKindOf(x) === 'expense' && x.dateChecked && !(rules[AMOUNTS_KEY]?.topic || '').includes(x.id.slice(0, 8))).length || 0;
  const working = useRef(false);
  useEffect(() => {
    if (!checked || working.current) return;
    working.current = true;
    (async () => {
      const done = new Set((rules[AMOUNTS_KEY]?.topic || '').split(',').filter(Boolean)), paidBy = [];
      const todo = raw.filter(x => invKindOf(x) === 'expense' && x.dateChecked && !done.has(x.id.slice(0, 8)));
      const now = new Map(raw.map(x => [x.id, x])), remember = () => store.saveSupplierRules([AMOUNTS_KEY], { name: '', topic: [...done].join(','), kind: '' });
      let n = 0, i = 0;
      const one = async () => {
        while (i < todo.length) {
          const x = todo[i++]; setFixed(`בודק סכומים: ${i} מתוך ${todo.length}`);
          try {
            const r = await readInvoicePdf(await store.invoiceBlob(x)), upd = {};
            const bad = x.amount == null || !(x.amount > 0);
            if (r.foreign) { if (x.amount != null) upd.amount = null; }
            else if (r.amount && (r.amountSure || bad) && Math.abs(r.amount - (x.amount || 0)) > 0.009) upd.amount = r.amount;
            if (x.kind === 'expense' && notInvoice(docText(x))) upd.kind = 'other';
            if (Object.keys(upd).length) { await store.saveInvoice({ id: x.id, ...upd }); now.set(x.id, { ...x, ...upd }); setList(l => l.map(y => (y.id === x.id ? { ...y, ...upd } : y))); n++; }
            if (isReceipt(x)) paidBy.push([{ ...x, ...upd }, r]);
            done.add(x.id.slice(0, 8));
          } catch { /* not read now: tried again next time */ }
        }
      };
      try {
        await Promise.all([one(), one(), one()]);
        for (const [x, r] of paidBy) await settle(x, r, now);
        if (done.size) { await remember(); setRules(r => ({ ...r, [AMOUNTS_KEY]: { topic: [...done].join(',') } })); }
        if (n) toast(n === 1 ? 'סכום אחד תוקן לסכום הסופי כולל מע"מ' : `${n} סכומים תוקנו לסכום הסופי כולל מע"מ`);
      } catch (e) { toast(e.message || 'תיקון הסכומים לא הושלם'); }
      setFixed('');
    })();
  }, [checked]); // eslint-disable-line
  // A receipt that lists the invoices it pays, and covers all of them: they are marked as paid on its day.
  async function settle(x, r, now) {
    const items = [...now.values()].filter(y => y.id !== x.id && !isReceipt(y) && r.names?.includes(docNo(y))), one = new Map(items.map(y => [docNo(y), y]));
    if (!items.length || items.some(y => y.amount == null) || !(x.amount >= owed([...one.values()]) - 1)) return;
    const open = items.filter(y => !y.paidAt); if (!open.length) return;
    await store.setPaid(open, x.date); open.forEach(y => now.set(y.id, { ...y, paidAt: x.date }));
    setList(l => l.map(y => (open.some(o => o.id === y.id) ? { ...y, paidAt: x.date } : y)));
  }

  // an amount the owner set stays: the file is not read again for it
  async function keep(x) {
    const l = (rules[AMOUNTS_KEY]?.topic || '').split(',').filter(Boolean), k = x?.id.slice(0, 8); if (!k || l.includes(k)) return;
    const topic = [...l, k].join(','); setRules(r => ({ ...r, [AMOUNTS_KEY]: { topic } })); await store.saveSupplierRules([AMOUNTS_KEY], { name: '', topic, kind: '' }).catch(() => {});
  }

  // PDFs picked from the + button arrive here
  const ready = !!raw;
  useEffect(() => { if (ready && files) { onFiles(null); add(files); } }, [ready, files]); // eslint-disable-line
  useEffect(() => { if (sub === 'bills') setKind('bills'); }, [sub]);

  if (!raw) return <><Head n={0} /><main><div className="center muted">טוען…</div></main></>;
  const list = raw.filter(x => invKindOf(x) === kind), nIncome = raw.filter(x => invKindOf(x) === 'income').length;
  const nOther = raw.filter(x => invKindOf(x) === 'other').length, nExpense = raw.length - nIncome - nOther;
  const nBills = billsOf(rules, raw).filter(b => b.state === 'open').length;
  const months = [...new Set(list.map(x => x.date.slice(0, 7)))].sort().reverse();
  const byMonth = m => numbered(list.filter(x => x.date.startsWith(m)));
  const addr = store.inboxAddress(profile);
  // End of month (from the 25th) asks for this month; early next month (until the 10th) for last month.
  const d = new Date(), cur = today().slice(0, 7);
  const due = d.getDate() >= 25 ? cur : d.getDate() <= 10 ? prevMonth() : null;
  const dueOpen = due && !sent.includes(due) && byMonth(due).length > 0;

  const upload = e => {
    const files = [...e.target.files].filter(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name)); e.target.value = '';
    if (!files.length) { toast('רק קבצי PDF'); return; }
    add(files);
  };
  // what the document says about itself: business, topic, expense or income
  function filedAs(inv, r) {
    const { byLogo, brand, ...f } = smartFields(inv, r, profile, rules, raw);
    // a business that already has a folder keeps that folder's name
    const same = f.taxId && !f.manual && raw.find(x => x.taxId === f.taxId && x.supplier && invKindOf(x) !== 'other');
    if (same) f.supplier = same.supplier;
    if (!f.supplier) delete f.supplier;
    return { ...f, kind: f.kind || 'expense' };
  }
  async function add(files) {
    setBusy('מעלה…');
    const waiting = billsOf(rules, raw).filter(b => b.state === 'open'), into = [];
    for (const f of files) {
      let r = {}; try { r = await readInvoicePdf(f); } catch { /* today's date, and the file's name */ }
      try {
        const inv = await store.uploadInvoice(f, { date: r.date || today(), dateChecked: !!r.date, amount: r.foreign ? null : r.amount, supplier: f.name.replace(/\.pdf$/i, '') });
        into.push(inv.supplier);
        // filed at once under the business named in the document, among the expenses (the owner's own invoices: income)
        const got = filedAs({ ...inv, supplier: '' }, r); if (!got.supplier && !got.kind) continue;
        await store.saveInvoice({ id: inv.id, ...got });
        if (got.supplier) into[into.length - 1] = got.supplier;
        if (got.kind !== 'expense' || !got.supplier) continue;
        // the bill it belongs to, if one was waiting for this file, is done
        const far = b => Math.abs(Date.parse(b.date) - Date.parse(inv.date)) / 864e5;
        const bill = r.date && waiting.filter(b => normName(b.name) === normName(got.supplier) && far(b) <= 15).sort((a, b) => far(a) - far(b))[0];
        if (bill) { waiting.splice(waiting.indexOf(bill), 1); await store.saveSupplierRules([bill.key], { ...bill.raw, kind: 'done' }); }
      } catch (x) { toast(x.message || 'ההעלאה נכשלה'); }
    }
    setBusy(''); await load(); if (!into.length) return;
    toast(into.length === 1 ? `החשבונית נוספה, לתיקייה ${into[0]}` : `${into.length} חשבוניות נוספו, כל אחת לתיקייה של העסק`);
  }
  const follow = followed(raw, rules), followIds = new Set(follow.items.map(x => x.id)), skip = notCounted(raw, rules);
  const sumOf = l => l.reduce((t, x) => t + (skip[x.id] ? 0 : invKindOf(x) === 'expense' ? owedOf(x) : x.amount || 0), 0);
  const choose = async name => { try { await store.saveSupplierRules([BALANCE_KEY], { name, topic: '', kind: '' }); setRules(r => ({ ...r, [BALANCE_KEY]: { name } })); } catch (e) { toast(e.message || 'השמירה נכשלה'); } };
  // paid / not paid: shown at once, and put back if saving failed
  const pay = async (items, day) => {
    const old = new Map(items.map(x => [x.id, x.paidAt || '']));
    const put = f => setList(l => l.map(x => (old.has(x.id) ? { ...x, paidAt: f(x) } : x)));
    put(() => day || '');
    try { await store.setPaid(items, day); toast(day ? (items.length === 1 ? 'סומן כשולם' : `${items.length} חשבוניות סומנו כשולמו`) : 'סומן כלא שולם'); }
    catch (e) { put(x => old.get(x.id)); toast(e.message || 'השמירה נכשלה'); }
  };
  // jump to a business's folder among the expenses
  const openFolder = name => {
    const id = mergeByTaxId(raw.filter(x => invKindOf(x) === 'expense'), rules).idOfName[normName(name)];
    setKind('expense'); setBy('sender'); setQ(''); setOpen(null); setOpenGroup(id ? `id:${id}` : name);
    setTimeout(() => document.querySelector('.month-head[aria-expanded="true"]')?.scrollIntoView({ block: 'center' }), 150);
  };
  const show = async inv => { try { const b = await store.invoiceBlob(inv); setView({ inv, url: URL.createObjectURL(b) }); } catch (x) { toast(x.message); } };
  const closeView = () => { if (view) URL.revokeObjectURL(view.url); setView(null); };

  // The month as one ZIP: files renamed by number and date, plus a list for the accountant. Shared to WhatsApp.
  const sendMonth = async m => {
    const items = byMonth(m);
    setBusy('מכין קובץ…');
    try {
      const files = {}, folder = `${kind === 'income' ? 'הכנסות' : 'חשבוניות'} ${monthName(m)}`;
      const rows = [['מספר', 'תאריך', kind === 'income' ? 'מסמך' : 'ספק', 'סכום', 'קובץ'].join(',')];
      for (const x of items) {
        const name = `${x.no}_${x.date}_${safe(kind === 'income' ? x.subject || x.fileName : x.supplier) || 'חשבונית'}.pdf`;
        files[`${folder}/${name}`] = new Uint8Array(await (await store.invoiceBlob(x)).arrayBuffer());
        rows.push([x.no, shortDate(x.date), `"${safe(x.supplier)}"`, x.amount ?? '', `"${name}"`].join(','));
      }
      files[`${folder}/רשימה.csv`] = new TextEncoder().encode('﻿' + rows.join('\n'));
      const zip = new File([zipSync(files, { level: 0 })], `${kind === 'income' ? 'הכנסות' : 'חשבוניות'}-${m}.zip`, { type: 'application/zip' });
      const total = sumOf(items);
      const text = `${kind === 'income' ? 'הכנסות (חשבונית ירוקה)' : 'חשבוניות'} ${monthName(m)}: ${items.length} קבצים${total ? `, סה״כ ${money(total)}` : ''}. ממוספרות לפי תאריך החשבונית.`;
      let shared = false;
      if (navigator.canShare?.({ files: [zip] })) {
        try { await navigator.share({ files: [zip], text }); shared = true; } catch (x) { if (x.name === 'AbortError') { setBusy(''); return; } }
      }
      if (!shared) {
        if (framed) { toast('בהדגמה בתוך Claude אי אפשר להוריד או לשתף קבצים. באתר עצמו הקובץ יישלח לוואטסאפ.'); setBusy(''); return; }
        const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = zip.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        if (profile.phone) setWa(waLink(profile.phone, `${text}\nהקובץ ${zip.name} ירד למכשיר, מצרפים אותו כאן.`));
      }
      await store.setMonthSent(m, true); setSent(s => [...new Set([...s, m])]);
      toast(shared ? `${monthName(m)} נשלח` : 'הקובץ ירד. צרפו אותו בוואטסאפ.');
    } catch (x) { toast(x.message || 'ההכנה נכשלה'); }
    setBusy('');
  };
  // A folder per business: "<business>/<date>_<business>_<n>.pdf", oldest first, and a list of all files.
  const downloadFolders = async (folders, k) => {
    setBusy('מכין תיקיות…');
    try {
      const files = {}, root = k === 'income' ? 'הכנסות לפי עסק' : k === 'other' ? 'לא חשבוניות לפי עסק' : 'חשבוניות לפי עסק';
      const rows = [['תיקייה', 'מספר', 'תאריך', 'עסק', 'ח.פ', 'נושא', 'סכום', 'קובץ'].join(',')];
      const used = new Set();
      for (const f of folders) {
        let dir = safe(f.name) || 'ללא שם'; while (used.has(dir)) dir += '_'; used.add(dir);
        for (const [i, x] of f.items.entries()) {
          const no = String(i + 1).padStart(2, '0'), name = `${x.date}_${safe(f.name) || 'עסק'}_${no}.pdf`;
          files[`${root}/${dir}/${name}`] = new Uint8Array(await (await store.invoiceBlob(x)).arrayBuffer());
          rows.push([`"${dir}"`, no, shortDate(x.date), `"${safe(x.supplier)}"`, x.taxId || '', invTopic(invTopicOf(x))[1], x.amount ?? '', `"${name}"`].join(','));
        }
      }
      files[`${root}/רשימה.csv`] = new TextEncoder().encode('\ufeff' + rows.join('\n'));
      const zip = new File([zipSync(files, { level: 0 })], `${folders.length === 1 ? safe(folders[0].name) : root}.zip`, { type: 'application/zip' });
      if (framed) { toast('בהדגמה בתוך Claude אי אפשר להוריד קבצים. באתר עצמו התיקיות יורדו כקובץ ZIP.'); setBusy(''); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = zip.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast(folders.length === 1 ? `התיקייה של ${folders[0].name} ירדה` : `${folders.length} תיקיות ירדו בקובץ אחד`);
    } catch (e) { toast(e.message || 'ההכנה נכשלה'); }
    setBusy('');
  };
  const unsend = async m => { await store.setMonthSent(m, false); setSent(s => s.filter(x => x !== m)); };

  return (
    <>
      <Head n={byMonth(cur).length} />
      <main>
        {fixed && <p className="muted small" role="status">{fixed}</p>}
        <NewInvoices news={{ ...news, items: news.items.map(x => raw.find(y => y.id === x.id)).filter(Boolean) }} onOpen={show} />
        {wa && <div className="due"><span>הקובץ ירד למכשיר. פותחים וואטסאפ ומצרפים אותו:</span><a className="btn pri" href={wa} target="_blank" rel="noopener" onClick={() => setWa('')}>פתיחת וואטסאפ</a></div>}
        {dueOpen && <div className="due">
          <span><b>סוף חודש:</b> {byMonth(due).length} חשבוניות של {monthName(due)} מחכות לרואה החשבון.</span>
          <button className="pri" disabled={!!busy} onClick={() => sendMonth(due)}>📲 שליחה אליי בוואטסאפ</button>
        </div>}
        <div className="card inbox">
          <h2 style={{ marginTop: 0 }}>משיכה מה-Gmail</h2>
          <PullNow profile={profile} url={rules[PULL_KEY]?.name || ''} count={raw.length} onSaved={u => setRules(r => ({ ...r, [PULL_KEY]: { name: u } }))} refresh={async () => { await load(); news.check?.(); }} />
          {addr && <>
            <button className="linklike small" onClick={() => setHowTo(!howTo)} aria-expanded={howTo}>או: כתובת להעברת מיילים</button>
            {howTo && <><div className="linkbox"><code dir="ltr">{addr}</code></div><button onClick={() => copy(addr, toast)}>העתקת הכתובת</button></>}
          </>}
          <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple className="sr-only" id="inv-up" onChange={upload} />
          <label htmlFor="inv-up" className="btn file-btn" style={{ marginTop: 10 }}>{busy || 'העלאת PDF ידנית'}</label>
        </div>

        {(raw.length > 0 || nBills > 0) && <div className="seg kind-tabs" role="tablist" aria-label="הוצאות או הכנסות">
          <button role="tab" aria-selected={kind === 'expense'} className={kind === 'expense' ? 'on' : ''} onClick={() => { setKind('expense'); setOpen(null); setOpenGroup(null); }}>הוצאות <span className="muted">({nExpense})</span></button>
          <button role="tab" aria-selected={kind === 'income'} className={kind === 'income' ? 'on' : ''} onClick={() => { setKind('income'); setOpen(null); setOpenGroup(null); }}>הכנסות <span className="muted">({nIncome})</span></button>
          {(nOther > 0 || kind === 'other') && <button role="tab" aria-selected={kind === 'other'} className={kind === 'other' ? 'on' : ''} onClick={() => { setKind('other'); setOpen(null); setOpenGroup(null); }}>לא חשבוניות <span className="muted">({nOther})</span></button>}
          <button role="tab" aria-selected={kind === 'bills'} className={kind === 'bills' ? 'on' : ''} onClick={() => { setKind('bills'); setQ(''); setOpen(null); setOpenGroup(null); }}>לטיפול {nBills > 0 && <span className="bill-n">{nBills}</span>}</button>
        </div>}
        {raw.length > 0 && <div className="search" role="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input id="inv-q" type="search" placeholder="חיפוש: עסק, סכום, תאריך, ח.פ, נושא…" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש בחשבוניות" />
          {q && <button className="ghost" onClick={() => setQ('')} aria-label="ניקוי החיפוש">✕</button>}
        </div>}
        {q.trim() ? (() => {
          const hits = searchInvoices(raw, q, rules);
          const total = hits.reduce((t, x) => t + (invKindOf(x) === 'expense' && !skip[x.id] ? owedOf(x) : 0), 0);
          return <section className="month search-res">
            <p className="muted small" style={{ margin: '8px 0' }} aria-live="polite">{hits.length ? `${hits.length === 1 ? 'נמצאה חשבונית אחת' : `נמצאו ${hits.length} חשבוניות`}${total ? ` · הוצאות ${money(total)}` : ''}` : 'לא נמצא. אפשר לחפש לפי שם העסק, סכום (למשל 350), תאריך (למשל 03.2026), ח.פ או נושא.'}</p>
            {hits.length > 0 && <ul className="inv-list">
              {hits.slice(0, 200).map(x => (
                <li key={x.id}>
                  <button className="ghost inv-main" onClick={() => show(x)}>
                    <b>{ruleFor(x, rules)?.name || x.supplier || x.fileName}</b>
                    <span className="muted small">{shortDate(x.date)}{x.amount != null ? ` · ${money(x.amount)}` : ''} · {invTopic(invTopicOf(x))[1]}{invKindOf(x) === 'income' ? ' · הכנסה' : invKindOf(x) === 'other' ? ' · לא חשבונית' : ''}{x.usage ? ` · ${usageText(x.usage)}` : ''}{x.subject ? ` · ${x.subject}` : ''}</span>
                  </button>
                  {followIds.has(x.id) && <PaidBtn inv={x} pay={pay} />}
                  <button className="ghost" onClick={() => setEdit(x)} aria-label={`עריכת ${x.supplier || x.fileName}`}>✎</button>
                </li>
              ))}
            </ul>}
          </section>;
        })() : kind === 'bills' ? <Bills filedAs={filedAs} rules={rules} list={raw} setRules={setRules} reload={load} show={show} openFolder={openFolder} /> : <>
        {kind === 'other' && <div className="kind-note">
          <p className="muted small">הצעות מחיר, תעודות משלוח, הזמנות וחשבונות עסקה. הם לא חשבוניות, ולכן לא נספרים בהכנסות ובהוצאות ולא נשלחים לרואה החשבון.</p>
          {list.length > 0 && <DeleteBtn items={list} label="לא חשבוניות" group onDone={load} />}
        </div>}
        {kind === 'income' && <p className="muted small kind-note">מסמכים שהפקת בחשבונית ירוקה (מורנינג) ועותק שלהם הגיע למייל. הם לא נכללים בהוצאות. ספק ששולח לך דרך חשבונית ירוקה מגיע לכאן גם הוא: פותחים ✎ ומעבירים להוצאות.</p>}
        {kind === 'income' && !list.length && <div className="empty">עוד אין כאן מסמכים מחשבונית ירוקה.</div>}
        {kind === 'expense' && <StoreBalance store={follow} pay={pay} show={show} choose={choose} owner={profile?.name} />}
        {raw.length > 0 && <OwnerNumber list={raw} rules={rules} onDone={load} />}
        {raw.length > 0 && <Recurring list={raw} />}
        {raw.length > 0 && <div className="row-gap" style={{ margin: '0 0 8px', alignItems: 'center' }}>
          <SmartSort list={raw} profile={profile} rules={rules} onDone={load} />
          <MergeIds list={raw} rules={rules} onDone={load} />
          <CleanOld list={raw} onDone={load} />
        </div>}
        {list.length > 0 && <div className="chips" role="radiogroup" aria-label="סידור">
          {[['sender', 'תיקייה לכל עסק'], ['month', 'לפי חודש'], ['topic', 'לפי נושא']].map(([k, t]) =>
            <button key={k} role="radio" aria-checked={by === k} className={by === k ? 'on' : ''} onClick={() => { setBy(k); setOpenGroup(null); }}>{t}</button>)}
        </div>}
        {by !== 'month' && (() => {
          // a supplier is one group even if its emails came under different names: grouped by ח.פ when known
          // the owner's own number is on their documents and on suppliers' invoices to them: never a folder
          const mineIds = new Set(ownerIdsOf(rules));  // saved by the owner ("זה המספר שלי"); never guessed here
          const rulesMine = { ...rules }; mineIds.forEach(id => { rulesMine[`owner:${id}`] = rulesMine[`owner:${id}`] || { name: '' }; });
          const tid = x => (mineIds.has(x.taxId) ? '' : x.taxId);
          const nameOf = {}; list.forEach(x => { if (tid(x) && x.supplier && !nameOf[x.taxId]) nameOf[x.taxId] = ruleFor(x, rules)?.name || x.supplier; });
          const { idOfName } = mergeByTaxId(list, rulesMine);
          const idOf = x => tid(x) || idOfName[normName(x.supplier)] || '';
          list.forEach(x => { const id = idOf(x); if (id && !nameOf[id]) nameOf[id] = ruleFor({ taxId: id }, rules)?.name || x.supplier; });
          const key = x => by === 'sender' ? (idOf(x) ? `id:${idOf(x)}` : (x.supplier || x.fileName || 'לא ידוע')) : invTopicOf(x);
          const groups = [...list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) || []), x]), new Map())]
            .map(([k, items]) => ({ k, items: items.slice().sort((a, b) => by === 'sender' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)), total: sumOf(items) }))
            .sort((a, b) => by === 'sender' ? folderName(a, nameOf).localeCompare(folderName(b, nameOf), 'he') : b.items.length - a.items.length || a.k.localeCompare(b.k));
          return <>
            {by === 'sender' && groups.length > 0 && <div className="row-gap folders-bar">
              <span className="muted small">{groups.length} תיקיות · מסודרות לפי שם העסק, ובתוך כל תיקייה לפי תאריך</span>
              <button className="pri" disabled={!!busy} onClick={() => downloadFolders(groups.map(g => ({ name: folderName(g, nameOf), items: g.items })), kind)}>הורדת כל התיקיות (ZIP)</button>
            </div>}
            {groups.map(g => {
            const isOpen = openGroup === g.k, isId = g.k.startsWith('id:');
            const title = by === 'topic' ? `${invTopic(g.k)[2]} ${invTopic(g.k)[1]}` : folderName(g, nameOf);
            const gRule = by === 'sender' ? ruleFor(g.items[0], rules) : null;
            // what is still owed to this business, or due back from it
            const mine = g.items.some(x => followIds.has(x.id)), debt = by === 'sender' && kind === 'expense' && (mine || !NO_DEBT.includes(gRule?.topic || invTopicOf(g.items[g.items.length - 1])));
            const canPay = x => followIds.has(x.id) || (debt && !skip[x.id] && !onSpot(x)), due = debt ? g.items.filter(x => canPay(x) && !x.paidAt) : [], left = owed(due);
            return (
              <section className="month" key={g.k}>
                <button className="month-head ghost" onClick={() => setOpenGroup(isOpen ? null : g.k)} aria-expanded={isOpen}>
                  <span>{by === 'sender' && <svg className="fico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2h7.4A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z"/></svg>}<b>{title}</b>{isId && <span className="muted small"> ח.פ {g.k.slice(3)}</span>}{gRule?.topic && <span className="muted small"> · {invTopic(gRule.topic)[2]}</span>} <span className="muted">· {g.items.length === 1 ? 'קובץ אחד' : `${g.items.length} קבצים`}{g.total ? ` · ${money(g.total)}` : ''}{(() => { const u = g.items.reduce((a, x) => ({ kwh: (a.kwh || 0) + (x.usage?.kwh || 0), m3: (a.m3 || 0) + (x.usage?.m3 || 0) }), {}); return u.kwh || u.m3 ? ` · ${usageText(u)}` : ''; })()}</span>{debt && Math.abs(left) > 0.009 && <span className={`owe-tag${left < 0 ? ' back' : ''}`}>{left < 0 ? 'לזיכוי' : 'יתרת חוב'} {money(Math.abs(left))}</span>}</span>
                  <span className="muted small">{shortDate(g.items[0].date)}</span>
                </button>
                {isOpen && <>
                  {debt && <div className={`owe${left < 0 ? ' back' : ''}`}><span>{left < 0 ? 'לזיכוי' : 'יתרת חוב'}<small className="muted">כולל מע"מ{due.some(x => x.amount == null) ? ` · ${due.filter(x => x.amount == null).length} בלי סכום` : ''}</small></span><b>{money(Math.abs(left))}</b>
                    {due.length > 0 && <button className="small" onClick={() => pay(due, today())}>סימון הכול כשולם</button>}</div>}
                  {by === 'sender' && <SupplierRule title={title} items={g.items} rule={gRule} onDone={load} />}
                  {by === 'sender' && <RenameSender name={title} items={g.items} onDone={load} />}
                  <ul className="inv-list">
                    {g.items.map(x => (
                      <li key={x.id}>
                        <span className="no" aria-hidden="true">{by === 'sender' ? String(g.items.indexOf(x) + 1).padStart(2, '0') : '📄'}</span>
                        <button className="ghost inv-main" onClick={() => show(x)}>
                          <b>{by === 'sender' ? `${shortDate(x.date)} · ${x.subject || x.fileName}` : (x.supplier || x.fileName)}</b>
                          <span className="muted small">{shortDate(x.date)}{x.amount != null ? ` · ${money(x.amount)}` : ''}{x.usage ? ` · ${usageText(x.usage)}` : ''}{skip[x.id] ? ` · ${skip[x.id]}` : ''}{by === 'topic' && x.subject ? ` · ${x.subject}` : ''}</span>
                        </button>
                        {canPay(x) && <PaidBtn inv={x} pay={pay} />}
                        <button className="ghost" onClick={() => setEdit(x)} aria-label={`עריכת ${x.supplier || x.fileName}`}>✎</button>
                        <DeleteBtn items={[x]} label={x.subject || x.supplier || x.fileName} onDone={load} />
                      </li>
                    ))}
                  </ul>
                  {by === 'sender' && <button className="small" disabled={!!busy} onClick={() => downloadFolders([{ name: title, items: g.items }], kind)}>הורדת התיקייה של {title}</button>}
                  <DeleteBtn items={g.items} label={title} group onDone={load} />
                </>}
              </section>
            );
          })}
          </>;
        })()}
        {!months.length && kind === 'expense' && <div className="empty">עוד אין חשבוניות. ברגע שיגיע מייל עם חשבונית, היא תופיע כאן.</div>}
        {by === 'month' && months.map(m => {
          const items = byMonth(m), total = sumOf(items), isOpen = open === m || (open === null && m === months[0]);
          const wasSent = sent.includes(m);
          return (
            <section className="month" key={m}>
              <button className="month-head ghost" onClick={() => setOpen(isOpen ? '' : m)} aria-expanded={isOpen}>
                <span><b>{monthName(m)}</b> <span className="muted">· {items.length === 1 ? 'חשבונית אחת' : `${items.length} חשבוניות`}{total ? ` · ${money(total)}` : ''}</span></span>
                {wasSent ? <span className="qs ok">✓ נשלח</span> : m < cur ? <span className="qs wait">לא נשלח</span> : <span className="muted small">החודש</span>}
              </button>
              {isOpen && <>
                <ol className="inv-list">
                  {items.map(x => (
                    <li key={x.id}>
                      <span className="no">{x.no}</span>
                      <button className="ghost inv-main" onClick={() => show(x)}>
                        <b>{x.supplier || x.fileName}</b>
                        <span className="muted small">{invTopic(invTopicOf(x))[2]} {shortDate(x.date)}{x.amount != null ? ` · ${money(x.amount)}` : ''}{x.usage ? ` · ${usageText(x.usage)}` : ''}{!x.dateChecked ? ' · קורא תאריך…' : ''}{x.source === 'upload' ? ' · הועלה ידנית' : ''}</span>
                      </button>
                      {followIds.has(x.id) && <PaidBtn inv={x} pay={pay} />}
                      <button className="ghost" onClick={() => setEdit(x)} aria-label={`עריכת חשבונית ${x.no}`}>✎</button>
                      <DeleteBtn items={[x]} label={`חשבונית ${x.no}`} onDone={load} />
                    </li>
                  ))}
                </ol>
                <div className="row-gap">
                  <button className={wasSent ? '' : 'pri'} disabled={!!busy} onClick={() => sendMonth(m)}>📲 {wasSent ? 'שליחה שוב' : 'שליחה אליי בוואטסאפ'}</button>
                  {wasSent && <button className="ghost" onClick={() => unsend(m)}>סימון כלא נשלח</button>}
                </div>
                <DeleteBtn items={items} label={monthName(m)} group onDone={load} />
              </>}
            </section>
          );
        })}
        </>}
      </main>
      <Sheet open={!!view} onClose={closeView} label="חשבונית">
        {view && <>
          <h3>{view.inv.supplier || view.inv.fileName}</h3>
          <iframe className="pdf" title="החשבונית" src={view.url} />
          <div className="row-gap">{followIds.has(view.inv.id) && <PaidBtn inv={raw.find(x => x.id === view.inv.id) || view.inv} pay={pay} />}<a className="btn" href={view.url} download={view.inv.fileName || 'invoice.pdf'}>הורדה</a><button className="ghost" onClick={closeView}>סגירה</button></div>
        </>}
      </Sheet>
      <EditInvoice inv={edit} all={raw} onClose={() => setEdit(null)} onDone={async () => { await keep(edit); load(); }} />
    </>
  );
}

const Head = ({ n }) => <header className="top"><div className="bar"><div><h1>חשבוניות</h1><p>{n ? (n === 1 ? 'חשבונית אחת החודש' : `${n} חשבוניות החודש`) : 'נאספות מהמייל ונשלחות לרואה החשבון כל חודש'}</p></div></div></header>;

// Paid or not: one tap marks it, another tap takes it back. Shown on the invoices of the store being followed.
function PaidBtn({ inv, pay, day }) {
  const on = !!inv.paidAt;
  return <button className={`paid-btn${on ? ' on' : ''}`} aria-pressed={on} onClick={() => pay([inv], on ? null : day || today())}
    aria-label={on ? `שולם ב-${shortDate(inv.paidAt)}. ביטול הסימון` : 'לא שולם. סימון כשולם'}>{on ? '✓ שולם' : 'לא שולם'}</button>;
}

// The store whose payments are followed: the one the owner chose, or else the materials supplier with the most invoices.
// The choice is kept with the supplier list, so it is the same on every device.
const BALANCE_KEY = 'balance:store', AMOUNTS_KEY = 'amounts:v2';
export function followed(list, rules) {
  const names = folderNamesOf(list, rules), n = {}, mat = {};
  list.forEach(x => { if (invKindOf(x) !== 'expense') return; const k = names[x.id]; n[k] = (n[k] || 0) + 1; if (invTopicOf(x) === 'materials') mat[k] = (mat[k] || 0) + 1; });
  const all = Object.keys(n).sort((a, b) => a.localeCompare(b, 'he')), saved = rules[BALANCE_KEY]?.name;
  const name = n[saved] ? saved : Object.keys(mat).sort((a, b) => mat[b] - mat[a] || a.localeCompare(b, 'he'))[0] || '';
  // a receipt is a payment, not a debt; the same document saved twice (same number) is counted once
  const seen = new Set(), once = x => { const no = docNo(x); if (!no) return true; if (seen.has(no)) return false; seen.add(no); return true; };
  const mine = name ? list.filter(x => invKindOf(x) === 'expense' && names[x.id] === name && !isReceipt(x)) : [];
  // of two copies, the one already marked as paid is kept
  const items = mine.sort((a, b) => !!b.paidAt - !!a.paidAt).filter(once).sort((a, b) => a.date.localeCompare(b.date));
  return { name, all, items };
}
const docText = x => `${x.subject || ''} ${x.fileName || ''}`;
const docNo = x => docText(x).match(/(?<![A-Z0-9])[A-Z]{2}\d{8,}(?!\d)/)?.[0] || '';
const isReceipt = x => /קבלה|receipt/i.test(docText(x)) && !/חשבונית|חש\.|invoice/i.test(docText(x));
// A credit note is taken off what is owed.
export const isCredit = x => /זיכוי|credit note/i.test(`${x.subject || ''} ${x.fileName || ''}`);
// What is counted in the totals of the expenses, and why a file is not: the same document that arrived twice, or a receipt for an invoice that is counted.
export function notCounted(list, rules) {
  const names = folderNamesOf(list, rules), exp = list.filter(x => invKindOf(x) === 'expense'), out = {}, seen = new Set();
  const billed = new Set(exp.filter(x => !isReceipt(x)).map(x => names[x.id]));
  for (const x of exp.slice().sort((a, b) => !!b.paidAt - !!a.paidAt)) {
    const no = docNo(x), k = `${names[x.id]}|${no || `${x.date}|${x.amount}|${x.fileName}`}`;
    if (isReceipt(x) && billed.has(names[x.id])) out[x.id] = 'קבלה על תשלום, לא נספרת';
    else if ((no || (x.amount && x.fileName)) && seen.has(k)) out[x.id] = 'עותק נוסף, לא נספר';
    else seen.add(k);
  }
  return out;
}
// Bills charged by a standing order are not a debt to follow; an invoice that is also a receipt was paid on the spot.
const NO_DEBT = ['utilities', 'phone', 'insurance', 'software', 'bank', 'tax'];
const onSpot = x => /קבלה|receipt/i.test(docText(x));
const owedOf = x => (isCredit(x) ? -Math.abs(x.amount || 0) : x.amount || 0);
export const owedSum = xs => owed(xs);
const owed = xs => xs.reduce((t, x) => t + owedOf(x), 0);
function StoreBalance({ store: { name, all, items }, pay, show, choose, owner }) {
  const [open, setOpen] = useState(false), [until, setUntil] = useState(''), [paidToo, setPaidToo] = useState(false), [day, setDay] = useState(today());
  if (!all.length) return null;
  const due = items.filter(x => !x.paidAt), noAmount = due.filter(x => x.amount == null).length, shown = paidToo ? items : due;
  const months = [...new Set(due.map(x => x.date.slice(0, 7)))], upTo = months.includes(until) ? until : months[months.length - 1];
  const part = due.filter(x => x.date.slice(0, 7) <= upTo);
  return (
    <section className="balance" aria-label="יתרה לתשלום">
      <button className="ghost balance-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span><b>יתרה לתשלום{name ? `: ${name}` : ''}</b><small className="muted">{!name ? 'צריך לבחור חנות' : !due.length ? 'הכול שולם' : due.length === 1 ? 'חשבונית אחת לא שולמה' : `${due.length} חשבוניות לא שולמו`} · {open ? 'סגירה ▲' : 'פירוט ▼'}</small></span><b className="balance-sum">{money(owed(due))}</b>
      </button>
      {open && <>
        <label>החנות<select value={name} onChange={e => choose(e.target.value)}>{!name && <option value="">בחירה</option>}{all.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        {due.length > 0 && <label>תאריך התשלום לסימון<input type="date" value={day} max={today()} onChange={e => setDay(e.target.value && e.target.value <= today() ? e.target.value : today())} /></label>}
        <ul className="inv-list">{shown.map(x => <li key={x.id}>
          <button className="ghost inv-main" onClick={() => show(x)}><b>{shortDate(x.date)}{isCredit(x) ? ' · זיכוי' : ''}</b><span className="muted small">{x.amount == null ? 'בלי סכום' : money(owedOf(x))}{x.paidAt ? ` · שולם ${shortDate(x.paidAt)}` : ''}{x.subject ? ` · ${x.subject}` : ''}</span></button>
          <PaidBtn inv={x} pay={pay} day={day} /></li>)}</ul>
        {items.length > due.length && <button className="linklike small" onClick={() => setPaidToo(!paidToo)}>{paidToo ? 'הסתרת חשבוניות ששולמו' : `הצגת ${items.length - due.length} ששולמו`}</button>}
        {due.length > 1 && <div className="pay-until">
          <label>שולמו עד סוף<select value={upTo} onChange={e => setUntil(e.target.value)}>{months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>
          <button className="pri" onClick={() => pay(part, day)}>סימון {part.length === 1 ? 'חשבונית אחת' : `${part.length} חשבוניות`} כשולמו ({money(owed(part))})</button>
        </div>}
        <YearReport name={name} items={items} owner={owner} />
      </>}
      {noAmount > 0 && <p className="muted small">{noAmount === 1 ? 'חשבונית אחת בלי סכום לא נכללת ביתרה.' : `${noAmount} חשבוניות בלי סכום לא נכללות ביתרה.`} אפשר להוסיף סכום ב-✎.</p>}
    </section>
  );
}

// The yearly report of the payments made to the followed store: PDF to share or save, or a file for Excel.
function YearReport({ name, items, owner }) {
  const toast = useToast();
  const years = [...new Set([today().slice(0, 4), ...items.filter(x => x.paidAt).map(x => x.paidAt.slice(0, 4))])].sort().reverse();
  const [pick, setPick] = useState(''), [busy, setBusy] = useState(false);
  const year = years.includes(pick) ? pick : years[0], r = yearReport(items.map(x => ({ ...x, owed: owedOf(x) })), year);
  const send = async kind => {
    setBusy(true);
    try {
      const blob = kind === 'csv' ? reportCsv(r, name) : await reportPdf(r, name, owner, today());
      const said = await shareFile(blob, `תשלומים ${safe(name)} ${year}.${kind}`);
      if (said) toast(said);
    } catch (e) { toast(e.message || 'הפקת הדוח נכשלה'); }
    setBusy(false);
  };
  return (
    <div className="year-report">
      <b>דוח תשלומים שנתי</b>
      <label>שנת התשלום<select value={year} onChange={e => setPick(e.target.value)}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
      <p className="small">{r.paid.length ? <>{r.paid.length === 1 ? 'חשבונית אחת שולמה' : `${r.paid.length} חשבוניות שולמו`} · <b>{money(r.total)}</b></> : `עוד לא סומנו תשלומים ב-${year}.`}</p>
      {r.paid.length > 0 && <div className="row-gap"><button className="pri" disabled={busy} onClick={() => send('pdf')}>{busy ? 'מכין…' : 'דוח PDF'}</button><button disabled={busy} onClick={() => send('csv')}>קובץ לאקסל</button></div>}
    </div>
  );
}

function EditInvoice({ inv, all, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState(null);
  useEffect(() => { if (inv) setF({ date: inv.date, supplier: inv.supplier, amount: inv.amount ?? '', topic: invTopicOf(inv), kind: invKindOf(inv), forAll: true }); }, [inv]);
  const same = inv && all ? all.filter(x => x.id !== inv.id && !x.manual && ((inv.taxId && x.taxId === inv.taxId) || (x.supplier && x.supplier === inv.supplier))) : [];
  if (!inv || !f) return <Sheet open={false} onClose={onClose} />;
  const save = async e => {
    e.preventDefault();
    try { await store.saveInvoice({ id: inv.id, date: f.date, dateChecked: true, supplier: f.supplier.trim(), amount: f.amount === '' ? null : Number(f.amount), topic: f.topic, kind: f.kind, manual: true });
      if (f.forAll) {
        const name = f.supplier.trim();
        await store.saveSupplierRules(ruleKeys({ taxId: inv.taxId, supplier: name }), { name, topic: f.topic, kind: f.kind }).catch(() => {});
        for (const x of same) await store.saveInvoice({ id: x.id, topic: f.topic, kind: f.kind, ...(inv.taxId && x.taxId === inv.taxId ? { supplier: name } : {}) });
      }
      onClose(); onDone(); toast(f.forAll && same.length ? `נשמר, ועודכנו עוד ${same.length} קבצים של הספק` : 'נשמר'); }
    catch (x) { toast(x.message || 'השמירה נכשלה'); }
  };
  const remove = async () => { try { await store.deleteInvoice(inv); onClose(); onDone(); toast('החשבונית נמחקה'); } catch (x) { toast(x.message); } };
  return (
    <Sheet open onClose={onClose} label="עריכת חשבונית">
      <form onSubmit={save}>
        <h3>עריכה</h3>
        <label htmlFor="iv-date">תאריך החשבונית</label><input id="iv-date" type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} required />
        {inv.subject && <p className="muted small" style={{ margin: '6px 0 0' }}>נושא המייל: {inv.subject}</p>}
        <label htmlFor="iv-sup">שולח / ספק</label><input id="iv-sup" value={f.supplier} onChange={e => setF({ ...f, supplier: e.target.value })} />
        <label htmlFor="iv-kind">סוג</label>
        <select id="iv-kind" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="expense">הוצאה</option><option value="income">הכנסה</option><option value="other">לא חשבונית (הצעת מחיר וכו׳)</option></select>
        <label htmlFor="iv-topic">נושא</label>
        <select id="iv-topic" value={f.topic} onChange={e => setF({ ...f, topic: e.target.value })}>{INV_TOPICS.map(([k, t, ic]) => <option key={k} value={k}>{ic} {t}</option>)}</select>
        <label htmlFor="iv-amt">סכום (₪)</label><input id="iv-amt" inputMode="decimal" dir="ltr" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} />
        {inv.taxId && <p className="muted small" style={{ margin: '6px 0 0' }}>ח.פ / ע.מ של הספק: <span dir="ltr">{inv.taxId}</span></p>}
        <label className="check"><input type="checkbox" checked={f.forAll} onChange={e => setF({ ...f, forAll: e.target.checked })} /> לזכור את הספק: אותו נושא וסוג לכל הקבצים שלו{same.length ? ` (עוד ${same.length} עכשיו, וגם בעתיד)` : ' (גם בעתיד)'}</label>
        <p className="muted small">שינוי התאריך מעביר את החשבונית לחודש הנכון ומעדכן את המספור.</p>
        <div className="row-gap"><button className="pri">שמירה</button><button type="button" className="danger" onClick={remove}>מחיקה</button><button type="button" onClick={onClose}>ביטול</button></div>
      </form>
    </Sheet>
  );
}

// One name for a sender that arrives under several names (or a clearer one): renames all their files at once.
function RenameSender({ name, items, onDone }) {
  const toast = useToast();
  const [v, setV] = useState(null);
  if (v === null) return <button className="linklike small" style={{ margin: '0 0 6px' }} onClick={() => setV(name)}>שינוי שם השולח בכל הקבצים</button>;
  const save = async e => {
    e.preventDefault(); const n = v.trim(); if (!n || n === name) { setV(null); return; }
    try { for (const x of items) await store.saveInvoice({ id: x.id, supplier: n }); toast(`עודכן ל"${n}"`); setV(null); onDone(); }
    catch (x) { toast(x.message || 'השמירה נכשלה'); }
  };
  return (
    <form className="rename" onSubmit={save}>
      <label htmlFor={`rn-${name}`} className="sr-only">שם חדש</label>
      <input id={`rn-${name}`} value={v} onChange={e => setV(e.target.value)} autoFocus />
      <button className="pri">שמירה</button><button type="button" className="ghost" onClick={() => setV(null)}>ביטול</button>
    </form>
  );
}

// One press brings in everything that has not come in yet from Gmail. Not pressed: the same script runs by itself at 20:00.
function PullNow({ profile, url, count, onSaved, refresh }) {
  const toast = useToast(), [busy, setBusy] = useState(false), [setup, setSetup] = useState(false), [msg, setMsg] = useState(null);
  const now = useRef(count), gone = useRef(false); now.current = count;
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const pull = async (at = url) => {
    if (!at) { setSetup(true); setMsg({ t: 'הכפתור עוד לא מחובר לגוגל. ארבעה צעדים, פעם אחת בלבד:' }); return; }
    const before = count; setBusy(true); setMsg(null);
    try {
      const r = await pullNow(at, profile?.inboxToken || await store.ensureInboxToken(), refresh, () => gone.current);
      if (gone.current) return;
      await refresh(); await new Promise(x => setTimeout(x, 100));
      const n = Math.max(0, now.current - before);
      setMsg({ ok: true, t: (n === 0 ? 'אין חשבוניות חדשות במייל. הכול כבר במערכת.' : n === 1 ? 'נכנסה חשבונית אחת.' : `נכנסו ${n} חשבוניות.`) + (r.more || r.busy ? ' הסקריפט עוד ממשיך לבד.' : '') });
    } catch (e) { if (!gone.current) setMsg({ t: e.message || 'המשיכה נכשלה' }); }
    if (!gone.current) setBusy(false);
  };
  return (
    <>
      <button className="pri pull" onClick={() => pull()} disabled={busy}>{busy ? 'מושך חשבוניות מהמייל…' : 'משיכת חשבוניות עכשיו'}</button>
      {busy ? <p className="muted small" role="status">זה יכול לקחת כמה דקות. אפשר לסגור, המשיכה תמשיך לבד.</p> : msg && <p className={msg.ok ? 'pull-ok' : 'err'} role="status">{msg.t}</p>}
      <p className="muted small" style={{ margin: '6px 0' }}>גם בלי ללחוץ, החשבוניות נכנסות לבד כל יום ב-20:00, ומייל סיכום מגיע אליך.</p>
      {store.mode === 'local' && <p className="demo-note">מצב הדגמה: הקבצים כאן הם דוגמאות. באתר האמיתי הסקריפט מכיל את המפתח הפרטי שלך.</p>}
      <GmailSetup profile={profile} open={setup} setOpen={setSetup} url={url} onSaved={u => { onSaved(u); toast('הכפתור מחובר. מתחיל למשוך.'); pull(u); }} />
    </>
  );
}

// Step by step: the owner's own Google Apps Script reads Gmail (read-only) and sends the PDFs here.
function GmailSetup({ profile, open, setOpen, url, onSaved }) {
  const toast = useToast();
  const [run, setRun] = useState(url), [checking, setChecking] = useState(false), [runErr, setRunErr] = useState('');
  const saveRun = async () => {
    const u = run.trim(); setRunErr('');
    if (!isPullUrl(u)) { setRunErr('הכתובת צריכה להתחיל ב-https://script.google.com/macros/s/ ולהסתיים ב-/exec'); return; }
    setChecking(true);
    try { await checkPull(u, token); await store.saveSupplierRules([PULL_KEY], { name: u, topic: '', kind: '' }); setOpen(false); onSaved(u); }
    catch (e) { setRunErr(e.message || 'השמירה נכשלה'); }
    setChecking(false);
  };
  const [all, setAll] = useState(false);
  const [fromYear, setFromYear] = useState(2026);
  const [token, setToken] = useState(profile?.inboxToken || '');
  const [err, setErr] = useState('');
  useEffect(() => { if (open) prepare(); }, [open]); // eslint-disable-line
  const prepare = async () => {
    setErr('');
    if (!token) { try { setToken(await store.ensureInboxToken()); } catch (e) { setErr(e.message || 'לא הצלחנו להכין מפתח'); } }
  };
  const [fnUrl, setFnUrl] = useState(() => localStorage.getItem('gmail-fn-url') || '');
  const urlOk = !fnUrl || /^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/[\w-]+\/?$/.test(fnUrl.trim());
  const setUrl = v => { setFnUrl(v); localStorage.setItem('gmail-fn-url', v.trim()); };
  let code = gmailScript(fnUrl.trim() && urlOk ? fnUrl.trim().replace(/\/$/, '') : store.importUrl(), token, fromYear, location.href.split('#')[0]);
  if (all) code = code.replace(GMAIL_QUERY, 'has:attachment filename:pdf -subject:"הצעת מחיר"');
  return (
    <>
      <button className="linklike small" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'הסתרת ההוראות' : 'הגדרות החיבור ל-Gmail'}</button>
      {err && <p className="err" role="alert">{err}</p>}
      {open && !token && !err && <p className="muted small">מכין מפתח…</p>}
      {open && token && <>
        <p className="small" style={{ margin: '10px 0 4px' }}><b>חיבור חד-פעמי, במחשב.</b> אחריו לוחצים על הכפתור והכול קורה לבד. הסקריפט רק קורא מיילים, לא משנה ולא מוחק, ועונה רק למפתח הפרטי שלך.</p>
        <ol className="howto small">
        <li>מעתיקים את הקוד ופותחים את הסקריפט בגוגל (אם הרשימה ריקה: <b dir="ltr">New project</b>):
          <div className="row-gap" style={{ marginTop: 6 }}><button type="button" className="pri" onClick={() => copy(code, toast)}>העתקת הקוד</button><a className="btn" href="https://script.google.com/home" target="_blank" rel="noopener">פתיחת הסקריפט</a></div></li>
        <li>לוחצים בתוך הקוד הישן, <b dir="ltr">Ctrl+A</b>, <b dir="ltr">Ctrl+V</b> ואז <b dir="ltr">Ctrl+S</b>.</li>
        <li><b dir="ltr">Deploy</b> ← <b dir="ltr">New deployment</b> ← ⚙️ ← <b dir="ltr">Web app</b>. ב-<b dir="ltr">Who has access</b> בוחרים <b dir="ltr">Anyone</b> ולוחצים <b dir="ltr">Deploy</b>. אם גוגל מבקש אישור: <b dir="ltr">Authorize access</b> ← החשבון שלך ← <b dir="ltr">Allow</b>. אם מופיע "Google hasn’t verified this app", זה בגלל שזה סקריפט שלך: <b dir="ltr">Advanced</b> ← <b dir="ltr">Go to …</b></li>
        <li>מעתיקים את הכתובת שמתחת ל-<b dir="ltr">Web app URL</b> ומדביקים כאן. המשיכה מתחילה מיד:
          <input id="gq-run" dir="ltr" placeholder="https://script.google.com/macros/s/…/exec" value={run} onChange={e => setRun(e.target.value)} style={{ marginTop: 6 }} aria-label="כתובת הסקריפט" />
          {runErr && <p className="err" role="alert">{runErr}</p>}
          <div className="row-gap" style={{ marginTop: 6 }}><button type="button" className="pri" onClick={saveRun} disabled={checking || !run.trim()}>{checking ? 'בודק…' : 'חיבור הכפתור'}</button></div></li>
        </ol>
        <details className="small"><summary>אפשרויות נוספות</summary><ul className="howto">
        <li>מה למשוך:
          <div className="seg" role="radiogroup" style={{ marginTop: 6 }}>
            <label><input type="radio" name="gq" checked={!all} onChange={() => setAll(false)} />רק חשבוניות וקבלות</label>
            <label><input type="radio" name="gq" checked={all} onChange={() => setAll(true)} />כל קבצי ה-PDF</label>
          </div>
          <label htmlFor="gq-year" style={{ marginTop: 8 }}>ממיילים משנת</label>
          <select id="gq-year" value={fromYear} onChange={e => setFromYear(Number(e.target.value))}>
            {Array.from({ length: 8 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y} והלאה</option>)}
          </select></li>
        <li>כתובת הפונקציה: ב-Supabase ← Edge Functions, בשורה של invoices-import לוחצים 📋 ליד הכתובת (URL) ומדביקים כאן:
          <input id="gq-url" dir="ltr" placeholder={store.importUrl()} value={fnUrl} onChange={e => setUrl(e.target.value)} style={{ marginTop: 6 }} aria-invalid={!urlOk} />
          {!urlOk && <span className="err">זו לא כתובת של פונקציה ב-Supabase. היא צריכה להתחיל ב-https:// ולהכיל /functions/v1/</span>}
          {fnUrl && urlOk && <span className="muted"> ✓ הכתובת תיכנס לקוד לבד, לא צריך לשנות כלום בקוד.</span>}</li>
        <li>כדי שהגישה תהיה לקריאה בלבד: ⚙️ <b>Project Settings</b> ← מסמנים <b dir="ltr">Show "appsscript.json" manifest file in editor</b>. חוזרים לעורך, פותחים את <b dir="ltr">appsscript.json</b>, מוחקים הכול ומדביקים:
          <div className="row-gap" style={{ marginTop: 6 }}><button type="button" onClick={() => copy(gmailManifest, toast)}>העתקת ההגדרות</button></div></li>
        <li>בפעם הבאה שמחליפים את הקוד: אחרי השמירה לוחצים <b dir="ltr">Deploy</b> ← <b dir="ltr">Manage deployments</b> ← ✏️ ← <b dir="ltr">New version</b> ← <b dir="ltr">Deploy</b>. הכתובת נשארת אותה כתובת.</li>
        </ul></details>
      </>}
    </>
  );
}

// Delete everything older than a chosen year, in one go (with a second click to confirm).
function CleanOld({ list, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(2026);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const day = `${year}-01-01`, n = list.filter(x => x.date < day).length;
  const years = Array.from({ length: 8 }, (_, i) => new Date().getFullYear() + 1 - i);
  const run = async () => {
    setBusy(true);
    try { const k = await store.deleteInvoicesBefore(day); toast(k === 1 ? 'נמחקה חשבונית אחת' : `נמחקו ${k} חשבוניות`); setSure(false); setOpen(false); onDone(); }
    catch (e) { toast(e.message || 'המחיקה נכשלה'); }
    setBusy(false);
  };
  if (!open) return <button className="linklike small" onClick={() => setOpen(true)}>מחיקת חשבוניות ישנות</button>;
  return (
    <div className="card clean-old">
      <label htmlFor="co-year">מחיקת כל החשבוניות מלפני שנת</label>
      <select id="co-year" value={year} onChange={e => { setYear(Number(e.target.value)); setSure(false); }}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select>
      <p className="small" style={{ margin: '8px 0' }}>{n ? <>יימחקו <b>{n}</b> חשבוניות עם תאריך לפני 01.01.{year}, יחד עם הקבצים. אי אפשר לשחזר.</> : `אין חשבוניות לפני ${year}.`}</p>
      <div className="row-gap">
        {n > 0 && (sure
          ? <button className="danger" disabled={busy} onClick={run}>{busy ? 'מוחק…' : `כן, למחוק ${n}`}</button>
          : <button className="danger" onClick={() => setSure(true)}>מחיקה</button>)}
        <button className="ghost" onClick={() => { setOpen(false); setSure(false); }}>ביטול</button>
      </div>
    </div>
  );
}

// What the document itself says: topic, income/expense and a clearer supplier name. Never touches what was set by hand.
// First the supplier list (by ח.פ, then by name), then what the words in the document suggest.
// read = what readInvoicePdf found (text, logos). list = the other files, to know a logo seen before.
function smartFields(inv, read, profile, rules = {}, list = []) {
  const text = read?.text, logos = read?.logos || [];
  const bill = readBill(text);
  if (inv.manual) {
    // set by hand: only a company's bill filed under another company is moved, and the usage is added
    const out = { ...(logos.length ? { logos } : {}), ...(bill.usage ? { usage: bill.usage } : {}) };
    // (the company's own number in the document moves it from any folder)
    // (its company number or full registered name moves it from any folder, unless another business's number is on it)
    const other = bill.brand && !bill.byId ? classifyDoc(text || '', inv, [profile?.name, 'MOR ELECTRIC'].filter(Boolean), ownerIdsOf(rules)).taxId : '';
    const strong = bill.byId || (bill.full && (!other || BRAND_IDS[other] === bill.brand));
    if (bill.brand && bill.brand !== inv.supplier && (strong || isBrand(inv.supplier) || isVagueSupplier(inv.supplier))) Object.assign(out, { supplier: bill.brand, topic: bill.topic, kind: 'expense', taxId: bill.byId || '', brand: true });
    return out;
  }
  if (!text && !logos.length) return {};
  const owners = [profile?.name, 'MOR ELECTRIC', 'מור אלקטריק', 'מור חשמל'].filter(Boolean);
  const mine = ownerIdsOf(rules);
  const c = classifyDoc(text || '', inv, owners, mine);
  const out = { topic: c.topic, ...(c.kind ? { kind: c.kind } : {}), ...(c.supplier ? { supplier: c.supplier } : {}), ...(c.taxId ? { taxId: c.taxId } : {}), ...(logos.length ? { logos } : {}) };
  // no company number in the text, and no clear name: the logo tells who it is
  const vague = isVagueSupplier(inv.supplier, owners);
  // the owner's own number is never a supplier's
  if (mine.includes(inv.taxId) && !c.taxId) out.taxId = '';
  const hasId = c.taxId || (inv.taxId && !mine.includes(inv.taxId));
  if (!hasId && (vague || !c.supplier)) {
    const m = supplierByLogo(logos, list, inv.id, inv.sender);
    if (m && (vague || !inv.supplier)) { out.supplier = m.supplier; if (m.taxId) out.taxId = m.taxId; if (m.kind && !c.kind) out.kind = m.kind; out.byLogo = true; }
    else if (m && m.taxId && normName(m.supplier) === normName(inv.supplier)) { out.taxId = m.taxId; out.byLogo = true; }
    // nothing known: a new business gets its own folder, named after its email domain (noreply@dhl.co.il → DHL)
    else if (!m && vague && !c.supplier && companyDomain(inv.sender)) out.supplier = nameFromDomain(companyDomain(inv.sender));
  }
  const r = ruleFor({ taxId: out.taxId || inv.taxId, supplier: out.supplier || inv.supplier }, rules);
  if (r) { if (r.topic) out.topic = r.topic; if (r.kind) out.kind = r.kind; if (r.name) out.supplier = r.name; }
  // a quote stays a quote, even from a supplier whose invoices are income or expense
  if (notInvoice(`${inv.subject || ''} ${inv.fileName || ''}`) || c.kind === 'other') out.kind = 'other';
  if (out.byLogo && !c.supplier && out.topic === 'other') { const same = list.find(x => x.supplier === out.supplier && x.topic); if (same) out.topic = same.topic; }
  // an electricity, water or phone bill: the company named in it, whoever forwarded the email
  // (not when the document has another business's number on it, nor for the owner's own documents)
  if (bill.brand && (!c.taxId || c.taxId === bill.byId) && out.kind !== 'income') { out.supplier = bill.brand; out.topic = bill.topic; if (out.kind !== 'other') out.kind = 'expense'; out.taxId = bill.byId || ''; out.manual = true; out.brand = true; delete out.byLogo; }
  else if (bill.topic && (out.topic === 'other' || out.topic === 'materials')) out.topic = bill.topic;
  if (bill.usage) out.usage = bill.usage;
  return out;
}

// One category for a whole supplier, remembered for its next invoices too.
function SupplierRule({ title, items, rule, onDone }) {
  const toast = useToast();
  const [topic, setTopic] = useState(rule?.topic || invTopicOf(items[0]));
  const [kind, setKind] = useState(rule?.kind || invKindOf(items[0]));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const keys = [...new Set(items.flatMap(x => ruleKeys(x)).concat(ruleKeys({ supplier: title })))];
      await store.saveSupplierRules(keys, { name: title, topic, kind });
      let n = 0; for (const x of items) if (!x.manual) { await store.saveInvoice({ id: x.id, topic, kind }); n++; }
      toast(`${title}: ${invTopic(topic)[1]} · ${n} קבצים עודכנו, וגם הבאים ימוינו כך`); onDone();
    } catch (e) { toast(e.message || 'השמירה נכשלה'); }
    setBusy(false);
  };
  return (
    <div className="sup-rule">
      <label htmlFor={`sr-t-${title}`} className="small">קטגוריה לספק</label>
      <select id={`sr-t-${title}`} value={topic} onChange={e => setTopic(e.target.value)}>{INV_TOPICS.map(([k, t, ic]) => <option key={k} value={k}>{ic} {t}</option>)}</select>
      <select aria-label="הכנסה או הוצאה" value={kind} onChange={e => setKind(e.target.value)}><option value="expense">הוצאה</option><option value="income">הכנסה</option><option value="other">לא חשבונית</option></select>
      <button className="pri" disabled={busy} onClick={save}>{busy ? 'שומר…' : 'שמירה לכל הקבצים'}</button>
    </div>
  );
}

// Reads every file (not only the sender's name) and sorts it again.
function SmartSort({ list, profile, rules, onDone }) {
  const toast = useToast();
  const [prog, setProg] = useState(null);
  const run = async () => {
    // files set by hand are read too when they are bills (phone, electricity, water): to check the company and read the usage
    const todo = list.filter(x => !x.manual || isBrand(x.supplier) || ['phone', 'utilities'].includes(x.topic));
    if (!todo.length) { toast('כל הקבצים כבר סווגו ידנית'); return; }
    let changed = 0, moved = 0, failed = 0, byLogo = 0, withLogo = 0, brands = 0, used = 0;
    const reads = new Map();
    for (let i = 0; i < todo.length; i++) {
      const x = todo[i]; setProg(`קורא ${i + 1} מתוך ${todo.length}…`);
      try { reads.set(x.id, await readInvoicePdf(await store.invoiceBlob(x), dateBounds(x))); } catch { failed++; }
    }
    // what each file says about itself (number, name, logos), so the logos can teach each other
    const known = list.map(x => {
      const r = reads.get(x.id); if (!r) return x;
      const c = classifyDoc(r.text || '', x, [profile?.name, 'MOR ELECTRIC'].filter(Boolean), ownerIdsOf(rules));
      return { ...x, logos: r.logos?.length ? r.logos : x.logos, ...(c.taxId ? { taxId: c.taxId } : {}), ...(c.supplier && !x.supplier ? { supplier: c.supplier } : {}) };
    });
    setProg('ממיין…');
    for (const x of todo) {
      const r = reads.get(x.id); if (!r) continue;
      if (r.logos?.length) withLogo++;
      try {
        const { byLogo: bl, brand, ...f } = smartFields(x, r, profile, rules, known);
        if (bl) byLogo++;
        if (brand && f.supplier !== x.supplier) brands++;
        if (f.usage) used++;
        const date = x.manual ? x.date : r.date || (x.date > soon() ? fallbackDay(x) : x.date);
        const upd = x.manual ? f : { ...f, ...(x.amount == null && r.amount ? { amount: r.amount } : {}), ...(date !== x.date ? { date } : {}), dateChecked: true };
        if (!Object.keys(upd).length) continue;
        if (date !== x.date) changed++;
        if ((f.topic && f.topic !== invTopicOf(x)) || (f.kind && f.kind !== invKindOf(x)) || (f.supplier && f.supplier !== x.supplier)) changed++;
        if (f.kind && f.kind !== invKindOf(x)) moved++;
        await store.saveInvoice({ id: x.id, ...upd });
      } catch { failed++; }
    }
    // then: one supplier per company number
    let fresh = await store.listInvoices();
    for (const c of mergeByTaxId(fresh, rules).changes) await store.saveInvoice(c).catch(() => {});
    fresh = await store.listInvoices();
    for (const c of mergeByLogo(fresh, rules).changes) await store.saveInvoice(c).catch(() => {});
    fresh = await store.listInvoices();
    for (const c of mergeByTaxId(fresh, rules).changes) await store.saveInvoice(c).catch(() => {});
    // a phone company's bill far above its usual monthly amount: its electricity bill
    fresh = await store.listInvoices();
    const energy = energyByAmount(fresh);
    for (const { usual, amount, ...c } of energy) await store.saveInvoice(c).catch(() => {});
    brands += energy.length;
    setProg(null); onDone();
    toast(`נקראו ${todo.length - failed} קבצים · ${changed} עודכנו${moved ? ` · ${moved} עברו בין הכנסות להוצאות` : ''}${` · לוגו נמצא ב-${withLogo}`}${byLogo ? ` · ${byLogo} זוהו לפי הלוגו` : ''}${brands ? ` · ${brands} חשבונות עברו לחברה הנכונה` : ''}${used ? ` · צריכה נקראה ב-${used}` : ''}${failed ? ` · ${failed} לא נקראו` : ''}`);
  };
  return <button className="small" disabled={!!prog} onClick={run}>{prog || 'מיון חכם לפי תוכן הקבצים'}</button>;
}

// Date limits for reading a PDF: not after the email arrived (or the file was added), not more than 3 years before it.
const soon = () => { const d = new Date(Date.now() + 2 * 864e5); return d.toISOString().slice(0, 10); };
const dayOf = iso => (iso ? new Date(iso) : new Date()).toISOString().slice(0, 10);
function dateBounds(inv) {
  const arrived = inv.emailDate || (!inv.dateChecked && inv.date <= soon() ? inv.date : dayOf(inv.receivedAt));
  const max = arrived > soon() ? soon() : arrived;
  const y = +max.slice(0, 4) - 3;
  return { max: max.replace(/^(\d{4})-(\d\d)-(\d\d)$/, (_, a, b, c) => { const d = new Date(Date.UTC(+a, +b - 1, +c + 2)); return d.toISOString().slice(0, 10); }), min: `${y}${max.slice(4)}` };
}
const fallbackDay = inv => inv.emailDate || (inv.date <= soon() ? inv.date : dayOf(inv.receivedAt));

// 🗑 next to an invoice, or "delete all N" under a group. A second click confirms; nothing is deleted by one tap.
function DeleteBtn({ items, label, group, onDone }) {
  const toast = useToast();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 5000); return () => clearTimeout(t); }, [sure]);
  const run = async () => {
    setBusy(true);
    try { const n = await store.deleteInvoices(items); toast(n === 1 ? 'נמחק' : `נמחקו ${n} קבצים`); onDone(); }
    catch (e) { toast(e.message || 'המחיקה נכשלה'); setBusy(false); setSure(false); }
  };
  if (!group) return sure
    ? <button className="danger del-one" disabled={busy} onClick={run} aria-label={`אישור מחיקת ${label}`}>{busy ? '…' : 'למחוק?'}</button>
    : <button className="ghost del-one" onClick={() => setSure(true)} aria-label={`מחיקת ${label}`}>🗑</button>;
  return (
    <div className="del-group">
      {sure
        ? <><span className="small">למחוק את כל {items.length} הקבצים של "{label}"? אי אפשר לשחזר.</span>
            <button className="danger" disabled={busy} onClick={run}>{busy ? 'מוחק…' : 'כן, למחוק'}</button>
            <button className="ghost" onClick={() => setSure(false)}>ביטול</button></>
        : <button className="linklike small" onClick={() => setSure(true)}>🗑 מחיקת כל {items.length === 1 ? 'הקובץ' : `${items.length} הקבצים`} בקבוצה</button>}
    </div>
  );
}

// One business = one folder: same ח.פ (any format), or the same logo even when different people sent the files.
function MergeIds({ list, rules, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      let all = list, n = 0;
      const apply = async changes => { for (const c of changes) { await store.saveInvoice(c); n++; } all = await store.listInvoices(); };
      const byId = mergeByTaxId(all, rules); await apply(byId.changes);
      const byLogo = mergeByLogo(all, rules); await apply(byLogo.changes);
      await apply(mergeByTaxId(all, rules).changes);
      const noLogos = !list.some(x => x.logos?.length);
      toast(n ? `אוחד: ${n} קבצים עברו לתיקייה של העסק שלהם${byLogo.merged ? ` · ${byLogo.merged} עסקים זוהו לפי לוגו` : ''}`
        : noLogos ? 'עוד אין לוגואים שמורים. מריצים קודם את המיון החכם, שקורא אותם מהקבצים.' : 'הכול כבר מאוחד');
      onDone();
    } catch (e) { toast(e.message || 'האיחוד נכשל'); }
    setBusy(false);
  };
  return <button className="small" disabled={busy} onClick={run}>{busy ? 'מאחד…' : 'איחוד עסקים לפי ח.פ ולוגו'}</button>;
}

// The folder's name: the business name (from the supplier list when set), never an email address
function folderName(g, nameOf) {
  if (g.k.startsWith('id:')) return nameOf[g.k.slice(3)] || g.items.find(x => x.supplier)?.supplier || `עסק ${g.k.slice(3)}`;
  return g.k;
}

// The owner's own business number appears on their invoices to clients and on suppliers' invoices to them.
// Taken for a supplier's, it puts everything in one folder: asked once, then never used as a supplier's number.
function OwnerNumber({ list, rules, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const known = ownerIdsOf(rules);
  const g = known.length ? null : guessOwnerTaxId(list);
  if (!g) return null;
  const yes = async () => {
    setBusy(true);
    try {
      await store.saveSupplierRules([`owner:${g.id}`], { name: 'מספר העוסק שלי', topic: '', kind: '' });
      const bad = list.filter(x => x.taxId === g.id && !x.manual);
      for (const x of bad) await store.saveInvoice({ id: x.id, taxId: '', ...(isVagueSupplier(x.supplier) ? {} : {}) });
      toast(`נשמר. ${bad.length} קבצים שוחררו מהתיקייה המשותפת. עכשיו מריצים את המיון החכם.`); onDone();
    } catch (e) { toast(e.message || 'השמירה נכשלה'); }
    setBusy(false);
  };
  return (
    <div className="due" role="alert">
      <span>המספר <b dir="ltr">{g.id}</b> מופיע ב-{g.n} מסמכים של עסקים שונים. <b>זה מספר העוסק שלך?</b> אם כן, הוא לא ישמש לזיהוי ספקים, והמסמכים יחולקו לתיקיות של העסקים האמיתיים.</span>
      <div className="row-gap">
        <button className="pri" disabled={busy} onClick={yes}>{busy ? 'שומר…' : 'כן, זה המספר שלי'}</button>
      </div>
    </div>
  );
}

// Recurring bills, learned from the dates of each business's invoices; a missing one is shown first.
function Recurring({ list }) {
  const [open, setOpen] = useState(false);
  const bills = recurringBills(list, today());
  if (!bills.length) return null;
  const missing = bills.filter(b => b.missing);
  return (
    <div className="recurring">
      {missing.map(b => (
        <div className="due" role="alert" key={b.name}>
          <span>⚠️ <b>חסרה חשבונית של {b.name}</b>: היא מגיעה {b.label === 'חודשית' ? 'כל חודש' : b.label}, והאחרונה הייתה ב-{shortDate(b.last)}. הבאה הייתה צפויה בסביבות {shortDate(b.next)}.</span>
        </div>
      ))}
      <button className="ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>🔁 חשבוניות קבועות: {bills.length}{missing.length ? ` · ${missing.length} חסרות` : ' · הכול הגיע'} {open ? '▲' : '▼'}</button>
      {open && <ul className="rec-list">
        {bills.map(b => (
          <li key={b.name}>
            <b>{b.name}</b> <span className="muted small">· {b.label} · {b.count} חשבוניות · אחרונה {shortDate(b.last)} · </span>
            {b.missing ? <span className="rec-miss">חסרה (צפויה {shortDate(b.next)})</span> : <span className="muted small">הבאה בסביבות {shortDate(b.next)}</span>}
          </li>
        ))}
      </ul>}
    </div>
  );
}

// every word must appear in the invoice: name, subject, file, ח.פ, topic, kind, amount or date (25.03, 03.2026, 2026-03)
export function searchInvoices(list, q, rules = {}) {
  const words = q.trim().toLowerCase().replace(/[₪,]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return list.filter(x => {
    const [y, m, d] = (x.date || '').split('-');
    const amt = x.amount != null ? [String(x.amount), String(Math.round(x.amount)), x.amount.toFixed(2)] : [];
    const hay = [ruleFor(x, rules)?.name, x.supplier, x.subject, x.fileName, x.from, x.taxId, invTopic(invTopicOf(x))[1],
      { income: 'הכנסה הכנסות', other: 'לא חשבונית הצעת מחיר' }[invKindOf(x)] || 'הוצאה הוצאות', x.date, `${d}.${m}`, `${d}.${m}.${y}`, `${d}/${m}/${y}`, `${m}.${y}`, `${m}/${y}`, MONTHS[+m - 1], x.usage ? usageText(x.usage) : '', x.usage?.kwh, x.usage?.m3, ...amt]
      .filter(Boolean).join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }).sort((a, b) => b.date.localeCompare(a.date));
}

// The folder each invoice sits in under "by business", as the Invoices tab shows it (merged by ח.פ). Used by the price comparison.
export function folderNamesOf(list, rules) {
  const mineIds = new Set(ownerIdsOf(rules));
  const rulesMine = { ...rules }; mineIds.forEach(id => { rulesMine[`owner:${id}`] = rulesMine[`owner:${id}`] || { name: '' }; });
  const tid = x => (mineIds.has(x.taxId) ? '' : x.taxId);
  const nameOf = {}; list.forEach(x => { if (tid(x) && x.supplier && !nameOf[x.taxId]) nameOf[x.taxId] = ruleFor(x, rules)?.name || x.supplier; });
  const { idOfName } = mergeByTaxId(list, rulesMine);
  const idOf = x => tid(x) || idOfName[normName(x.supplier)] || '';
  list.forEach(x => { const id = idOf(x); if (id && !nameOf[id]) nameOf[id] = ruleFor({ taxId: id }, rules)?.name || x.supplier; });
  const out = {};
  list.forEach(x => { const id = idOf(x); out[x.id] = id ? (nameOf[id] || x.supplier || `עסק ${id}`) : (x.supplier || x.fileName || 'לא ידוע'); });
  return out;
}
