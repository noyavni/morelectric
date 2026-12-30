import { useState } from 'react';
import { Icon, Sheet, useToast } from './components.jsx';
import { AddSheet } from './screens/Calendar.jsx';
import { hasInvoice } from './screens/FinishJob.jsx';
import { useJobSheets } from './jobSheets.jsx';
import { addDays, dayLabel, hh, today } from './util.js';

// The round button in the middle of the bar: everything new starts here.
export default function Plus({ onFiles, ...props }) {
  const { profile, jobs, reload } = props, toast = useToast();
  const [step, setStep] = useState(''), act = useJobSheets(props);  // '' | menu | quote | bill | new:job | new:quote | new:bill
  const close = () => setStep('');
  const nm = j => j.clientName || j.title || j.note || 'עבודה';
  const asked = jobs.filter(j => j.kind !== 'block' && j.status === 'pending').sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
  const done = jobs.filter(j => j.kind !== 'block' && j.status === 'approved' && !hasInvoice(j) && !j.billedAt && j.day >= addDays(today(), -60) && j.day <= addDays(today(), 7))
    .sort((a, b) => !!b.finishedAt - !!a.finishedAt || b.day.localeCompare(a.day) || b.start - a.start);
  const pick = f => j => { close(); f(j); };
  const files = e => {
    const list = [...e.target.files].filter(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name)); e.target.value = '';
    if (!list.length) { toast('רק קבצי PDF'); return; }
    close(); onFiles(list); location.hash = '#/invoices';
  };
  const list = (items, f) => <ul className="plus-jobs">{items.slice(0, 30).map(j => <li key={j.id}><button className="ghost" onClick={() => f(j)}><span><b>{nm(j)}</b><small className="muted">{[j.clientName && (j.title || j.note), `${dayLabel(j.day)}, ${hh(j.start)}`].filter(Boolean).join(' · ')}</small></span><i aria-hidden="true">‹</i></button></li>)}</ul>;
  const kind = step.startsWith('new:') ? step.slice(4) : '';
  return <>
    <button type="button" className="plus" aria-label="הוספה" aria-haspopup="dialog" onClick={() => setStep('menu')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
    <Sheet open={['menu', 'quote', 'bill'].includes(step)} onClose={() => setStep(s => (s.startsWith('new:') ? s : ''))} label="הוספה">
      {step === 'menu' && <>
        <h3>מה מוסיפים?</h3>
        <div className="plus-menu">
          <button onClick={() => setStep('new:job')}><Icon name="cal" />עבודה חדשה</button>
          <button onClick={() => setStep(asked.length ? 'quote' : 'new:quote')}><Icon name="tag" />הצעת מחיר</button>
          <button onClick={() => setStep(done.length ? 'bill' : 'new:bill')}><Icon name="coin" />חשבונית ללקוח</button>
          <label className="btn"><Icon name="doc" />העלאת PDF<input type="file" accept="application/pdf,.pdf" multiple onChange={files} /></label>
        </div>
      </>}
      {step === 'quote' && <><h3>הצעת מחיר: למי?</h3><button className="pri plus-new" onClick={() => setStep('new:quote')}>+ לקוח חדש</button><p className="muted small">או אחת מהבקשות שמחכות:</p>{list(asked, pick(j => act.morning(j, 10)))}</>}
      {step === 'bill' && <><h3>חשבונית: על איזו עבודה?</h3><button className="pri plus-new" onClick={() => setStep('new:bill')}>+ עבודה שלא ביומן</button><p className="muted small">או עבודה מהיומן שעוד לא חויבה:</p>{list(done, pick(j => (j.finishedAt ? act.bill(j) : act.morning(j))))}</>}
      <button className="ghost plus-close" onClick={close}>סגירה</button>
    </Sheet>
    <AddSheet add={kind ? { any: kind } : null} day={today()} profile={profile} jobs={jobs} onClose={close} reload={reload}
      onSaved={j => { if (kind === 'quote') act.morning(j, 10); else if (kind === 'bill') act.morning(j); }} />
    {act.sheets}
  </>;
}
