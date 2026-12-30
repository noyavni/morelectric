import { useState } from 'react';
import { MessageSheet } from './components.jsx';
import MorningDoc from './screens/MorningDoc.jsx';
import { FinishSheet, docFor } from './screens/FinishJob.jsx';
import { JobSheet, TransferSheet } from './screens/Calendar.jsx';
import { CostSheet } from './screens/Profit.jsx';
import { phoneKey } from './util.js';

// Everything that can be done to a job, in one place: its details, "סיימתי", documents, materials, hand-over and messages.
// Each screen that lists jobs gets the same set of functions and renders `sheets` once.
export function useJobSheets({ profile, jobs, clients = [], reload, setProfile }) {
  const [job, open] = useState(null), [fin, finish] = useState(null), [md, doc] = useState(null), [cost, costs] = useState(null), [tr, transfer] = useState(null), [msg, message] = useState(null);
  const who = j => clients.find(c => c.key === phoneKey(j.phone)) || {};
  const bill = (j, payType) => doc(docFor(j, who(j), payType));
  const morning = (j, type = 320) => doc({ job: j, who: who(j), price: j.price, priceNote: j.priceNote, type });
  const leave = f => j => { open(null); f(j); };
  const sheets = <>
    <JobSheet job={job} profile={profile} jobs={jobs} onClose={() => open(null)} reload={reload} onMessage={message} onCosts={leave(costs)} onFinish={leave(finish)} onBill={leave(bill)} onTransfer={leave(transfer)} onMorning={leave(morning)} />
    <CostSheet job={cost} jobs={jobs} onClose={() => costs(null)} reload={reload} />
    <FinishSheet job={fin} profile={profile} jobs={jobs} onClose={() => finish(null)} reload={reload} onBill={bill} />
    <MorningDoc req={md} profile={profile} reload={reload} onClose={() => doc(null)} onMessage={message} />
    <TransferSheet job={tr} profile={profile} setProfile={setProfile} onClose={() => transfer(null)} reload={reload} />
    <MessageSheet msg={msg} onClose={() => message(null)} />
  </>;
  return { open, finish, bill, morning, costs, transfer, message, sheets };
}
