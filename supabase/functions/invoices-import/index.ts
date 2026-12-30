// Supabase Edge Function: receives invoice PDFs from the Google Apps Script that runs inside the owner's own Gmail
// (read-only access, given by the owner to their own script). Each call carries one attachment.
//
// Deploy with "Verify JWT" OFF: the script authenticates with the owner's private inbox token (profiles.inbox_token),
// which the app shows inside the script it gives the owner.
//
// POST JSON { token, messageId, index, from, fromName, subject, date, fileName, data (base64 PDF) }
// or { token, bills: [{ id, date, name, subject, lost, file, link, url }] } -> { bills: n, closed: [id] }: bills that came without a file.
//   -> { saved: true, supplier } | { duplicate: true } | { error }
// The same attachment (messageId + index) is never saved twice, so the script can safely run again over old mail.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Common mail domains say nothing about the sender, so the display name is used there.
const PERSONAL = /^(gmail|googlemail|walla|hotmail|outlook|live|yahoo|icloud|me|bezeqint|012|netvision|zahav)\./i;
const NOREPLY = /^(no-?reply|do-?not-?reply|invoices?|billing|noreply|mailer|info|service|support|receipts?|accounts?)$/i;
function supplierOf(fromName: string, from: string) {
  const name = String(fromName || '').replace(/["'<>]/g, '').replace(/\s+/g, ' ').trim();
  const addr = String(from || '').toLowerCase().match(/[\w.+-]+@([\w-]+(\.[\w-]+)+)/);
  const domain = addr?.[1] || '';
  const fromDomain = domain && !PERSONAL.test(domain)
    ? domain.replace(/^(mail|email|e|info|billing|invoice|invoices|noreply|news|my)\./, '').split('.')[0] : '';
  // A real name wins unless it is just "noreply" or the address itself
  if (name && !NOREPLY.test(name.replace(/\s/g, '')) && !name.includes('@')) return name.slice(0, 80);
  return (fromDomain ? fromDomain.charAt(0).toUpperCase() + fromDomain.slice(1) : name || addr?.[0] || 'לא ידוע').slice(0, 80);
}

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let m: any;
  try { m = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const token = String(m.token || '').trim();
  if (!/^[\w-]{16,64}$/.test(token)) return json({ error: 'bad token' }, 403);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: owner } = await db.from('profiles').select('id').eq('inbox_token', token).maybeSingle();
  if (!owner) return json({ error: 'unknown token' }, 403);

  // A check from the script: is the key right, and what is already saved (by year of the invoice date)?
  if (m.ping) {
    const { data: rows } = await db.from('invoices').select('invoice_date').eq('owner', owner.id);
    const byYear: Record<string, number> = {};
    for (const r of rows || []) { const y = String(r.invoice_date).slice(0, 4); byYear[y] = (byYear[y] || 0) + 1; }
    return json({ ok: true, total: (rows || []).length, byYear });
  }

  // Bills that came without a PDF (only a link): listed in the app under חשבוניות > לטיפול. One settings row per email;
  // a row that exists is left alone, so what the owner already handled stays handled.
  if (Array.isArray(m.bills)) {
    const text = (v: unknown, n: number) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
    // the invoice's own page, opened from the list
    const webUrl = (v: unknown) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(v || '')) ? String(v).slice(0, 1500) : '');
    const rows = m.bills.slice(0, 200).filter((b: any) => /^[\w-]{1,80}$/.test(String(b?.id || ''))).map((b: any) => ({
      owner: owner.id, key: `bill:${b.id}`, name: text(b.name, 80), kind: 'open',
      topic: JSON.stringify({ date: /^\d{4}-\d\d-\d\d$/.test(String(b.date)) ? b.date : '', subject: text(b.subject, 160), lost: !!b.lost, file: text(b.file, 120),
        link: /^https:\/\/mail\.google\.com\//.test(String(b.link)) ? String(b.link).slice(0, 400) : '', ...(webUrl(b.url) ? { url: webUrl(b.url) } : {}) }),
    }));
    if (rows.length) {
      const { error } = await db.from('supplier_rules').upsert(rows, { onConflict: 'owner,key', ignoreDuplicates: true });
      if (error) return json({ error: error.message }, 500);
      // rows listed before the page's address was kept: it is added to those still open, and nothing else in them changes
      const url = new Map(m.bills.map((b: any) => [`bill:${b?.id}`, webUrl(b?.url)]));
      const { data: open } = await db.from('supplier_rules').select('key,topic').eq('owner', owner.id).in('key', rows.map((r: any) => r.key)).eq('kind', 'open');
      for (const r of open || []) {
        let t: any; try { t = JSON.parse(r.topic) || {}; } catch { t = {}; }
        if (url.get(r.key) && t.url !== url.get(r.key)) await db.from('supplier_rules').update({ topic: JSON.stringify({ ...t, url: url.get(r.key) }) }).eq('owner', owner.id).eq('key', r.key).eq('kind', 'open');
      }
    }
    // closed: bills the owner already handled in the app. The script does not download those.
    const { data: gone } = await db.from('supplier_rules').select('key').eq('owner', owner.id).like('key', 'bill:%').in('kind', ['done', 'skip']);
    return json({ bills: rows.length, closed: (gone || []).map((r: any) => String(r.key).slice(5)) });
  }

  // Quotes and the like are not invoices: not saved
  if (/הצעת מחיר|quotation|תעודת משלוח/i.test(String(m.subject || '')) && !/חשבונית מס|חשבונית זיכוי/.test(String(m.subject || ''))) return json({ skipped: 'not an invoice' });

  const key = `gmail:${String(m.messageId || '').slice(0, 80)}:${Number(m.index) || 0}`;
  if (!m.messageId) return json({ error: 'missing messageId' }, 400);
  const { data: seen } = await db.from('invoices').select('id').eq('owner', owner.id).eq('source_key', key).maybeSingle();
  const sender = String((String(m.from || '').match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0]).toLowerCase().slice(0, 120);
  // the bill's file is in: it leaves the לטיפול list
  const billDone = () => db.from('supplier_rules').update({ kind: 'done' }).eq('owner', owner.id).eq('key', `bill:${m.messageId}`).eq('kind', 'open');
  // the same file was already saved from another email
  if (m.known) { await billDone(); return json({ duplicate: true }); }
  if (seen) { await billDone(); if (sender) await db.from('invoices').update({ sender }).eq('id', seen.id).is('sender', null); return json({ duplicate: true }); }

  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(String(m.data || '')), c => c.charCodeAt(0)); } catch { return json({ error: 'bad file' }, 400); }
  if (bytes.length < 100 || bytes.length > 20 * 1024 * 1024) return json({ error: 'file size' }, 400);
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') return json({ error: 'not a pdf' }, 400);

  const sent = new Date(m.date || Date.now());
  const day = isNaN(+sent) ? new Date().toISOString().slice(0, 10) : sent.toISOString().slice(0, 10);
  const supplier = supplierOf(m.fromName, m.from);
  const path = `${owner.id}/${crypto.randomUUID()}.pdf`;
  const up = await db.storage.from('invoices').upload(path, bytes, { contentType: 'application/pdf' });
  if (up.error) return json({ error: up.error.message }, 500);
  // The date is the email's date for now; the app reads the real invoice date from the PDF the first time it opens.
  const row: Record<string, unknown> = { owner: owner.id, invoice_date: day, email_date: day, supplier, sender,
    subject: String(m.subject || '').slice(0, 160), file_path: path, file_name: String(m.fileName || 'invoice.pdf').slice(0, 120),
    source: 'gmail', source_key: key, ...(m.kind === 'expense' ? { kind: 'expense' } : {}) };
  let { error } = await db.from('invoices').insert(row);
  // schema.sql not re-run yet: save without the sender rather than lose the file
  if (error && /sender|email_date/.test(error.message)) { delete row.sender; delete row.email_date; ({ error } = await db.from('invoices').insert(row)); }
  if (error) {
    await db.storage.from('invoices').remove([path]);
    if (/duplicate|unique/i.test(error.message)) return json({ duplicate: true });
    return json({ error: error.message }, 500);
  }
  await billDone();
  return json({ saved: true, supplier });
});
