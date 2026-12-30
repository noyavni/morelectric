import { useEffect, useState } from 'react';
import * as store from './store.js';
import { followed, owedSum } from './screens/Invoices.jsx';
import { billsOf } from './screens/Bills.jsx';

// What the owner owes the supplier they follow, and how many bills still need a file. Remembered, so coming back shows it at once.
let last = null;
export function useMoney() {
  const [m, setM] = useState(last), [err, setErr] = useState(false);
  useEffect(() => {
    let on = true;
    Promise.all([store.listInvoices(), store.listSupplierRules()]).then(([list, rules]) => {
      const f = followed(list, rules), due = f.items.filter(x => !x.paidAt);
      last = { name: f.name, count: due.length, sum: owedSum(due), bills: billsOf(rules, list).filter(b => b.state === 'open').length };
      if (on) setM(last);
    }).catch(() => on && setErr(true));
    return () => { on = false; };
  }, []);
  return [m, err];
}
