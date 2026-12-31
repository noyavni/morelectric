import { useEffect, useRef, useState } from 'react';
import * as store from './store.js';
// The lines of delivery notes and of the invoices that list them, read from each file once and remembered on the device.
const saved = id => { try { return JSON.parse(localStorage.getItem(`mor-goods1-${id}`)); } catch { return null; } };
const save = (id, d) => { try { localStorage.setItem(`mor-goods1-${id}`, JSON.stringify(d)); } catch { /* the device's storage is full: read again next time */ } };
export const readGoodsFile = async blob => { const { readGoods } = await import('./pdf.js'); const d = await readGoods(blob); return { pages: d.pages, text: d.text.trim().slice(0, 300), invoice: /חשבונית מס/.test(d.text) && !/תעודת משלוח/.test(d.text) }; };
export function useGoods(files) {
  const [docs, setDocs] = useState({}), known = useRef(docs); known.current = docs;
  const put = (id, d) => { known.current = { ...known.current, [id]: d }; setDocs(m => ({ ...m, [id]: d })); };
  useEffect(() => {
    let off = false;
    (async () => {
      for (const f of files) {
        if (off) return; if (known.current[f.id]) continue;
        let d = saved(f.id);
        if (!d) try { d = await readGoodsFile(await store.invoiceBlob(f)); save(f.id, d); } catch (e) { d = { err: e.message || 'הקריאה נכשלה' }; }
        if (!off) put(f.id, d);
      }
    })();
    return () => { off = true; };
  }, [files]); // eslint-disable-line
  return { docs, left: files.filter(f => !docs[f.id]).length, keep: (id, d) => { save(id, d); put(id, d); } };
}
