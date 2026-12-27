import { useCallback, useEffect, useRef, useState } from 'react';
import * as store from './store.js';
import { useToast } from './components.jsx';
import { invKindOf, money, dmyDay } from './util.js';

// Tells the owner about every invoice that came in by itself (from Gmail or by email) until they mark it as seen.
// "Seen until" is kept with the owner's own settings, so marking on the phone also clears the computer.
const SEEN = 'invoices:seen';
const FIRST = '2026-12-25T00:00:00Z';  // invoices from before this feature are not news
const at = x => Date.parse(x.receivedAt) || 0;
export const freshInvoices = (list, seen) => list.filter(x => x.source !== 'upload' && invKindOf(x) !== 'other' && at(x) > Date.parse(seen || FIRST)).sort((a, b) => at(b) - at(a));

export function useNewInvoices(ready) {
  const toast = useToast(), [items, setItems] = useState([]), last = useRef(0);
  const check = useCallback(async () => {
    last.current = Date.now();
    try { const [l, r] = await Promise.all([store.listInvoices(), store.listSupplierRules()]); setItems(freshInvoices(l, r[SEEN]?.name)); } catch { /* checked again later */ }
  }, []);
  useEffect(() => {
    if (!ready) return;
    check();
    const again = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 60_000) check(); };
    const t = setInterval(again, 5 * 60_000); document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [ready, check]);
  const markSeen = async () => {
    const old = items; if (!old.length) return;
    setItems([]);
    try { await store.saveSupplierRules([SEEN], { name: new Date(Math.max(...old.map(at))).toISOString() }); }
    catch (e) { setItems(old); toast(e.message || 'השמירה נכשלה'); }
  };
  return { items, markSeen, check };
}

export function NewInvoices({ news, onOpen }) {
  const [all, setAll] = useState(false), n = news.items.length;
  if (!n) return null;
  return <section className="new-inv" aria-label="חשבוניות חדשות">
    <div className="new-inv-top"><b>{n === 1 ? 'נכנסה חשבונית חדשה' : `נכנסו ${n} חשבוניות חדשות`}</b><button className="ghost small" onClick={news.markSeen}>ראיתי</button></div>
    <ul>{(all ? news.items : news.items.slice(0, 4)).map(x => {
      const body = <><span><b>{x.supplier || 'ספק לא ידוע'}</b><small className="muted">{dmyDay(x.date)}{invKindOf(x) === 'income' ? ' · הכנסה' : ''}{x.subject ? ` · ${x.subject}` : ''}</small></span>{x.amount != null && <b className="num">{money(x.amount)}</b>}</>;
      return <li key={x.id}>{onOpen ? <button className="ghost" onClick={() => onOpen(x)}>{body}</button> : <a href="#/invoices">{body}</a>}</li>;
    })}</ul>
    {n > 4 && <button className="linklike small" onClick={() => setAll(!all)}>{all ? 'הצגת פחות' : `עוד ${n - 4}`}</button>}
  </section>;
}
