// Supabase Edge Function: the bridge to Morning (Green Invoice).
// The browser never sees the Morning API secret: it is saved here, in a table the browser cannot read,
// and every call to Morning is made from this function.
//
// Deploy:  supabase functions deploy morning
// Actions (POST JSON with the user's login token):
//   { action: 'status' }                         -> { connected, sandbox }
//   { action: 'save_keys', id, secret, sandbox } -> checks the keys with Morning, then saves them
//   { action: 'preview', doc }                   -> { file }  base64 PDF of the quote, nothing is created
//   { action: 'create', doc }                    -> { id, number, url }  the document is created (and emailed if the client has an email)
//
// TO VERIFY against Morning's API reference before going live (not checked from here):
//   POST /documents/preview -> { file },
//   POST /documents -> { id, number, url }, document type 10 = price quote, and the vatType codes.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const API = { live: 'https://api.greeninvoice.co.il/api/v1', sandbox: 'https://sandbox.d.greeninvoice.co.il/api/v1' };
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Morning's sign-in for API keys. Newer keys use OAuth client credentials on Morning's IdP host;
// keys from before that use the older /account/token on the API host. Try the newer one first, then the older one,
// and report what Morning said so a failure can be understood.
const IDP = { live: 'https://api.morning.co/idp/v1/oauth/token', sandbox: 'https://api.sandbox.morning.dev/idp/v1/oauth/token' };
const why = (d: any) => d?.error_description || d?.errorMessage || d?.message || d?.description || d?.error || '';
async function tryPost(url: string, body: unknown) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, d };
  } catch (e) { return { ok: false, status: 0, d: { message: String((e as Error)?.message || e) } }; }
}
async function morningToken(sandbox: boolean, id: string, secret: string) {
  const env = sandbox ? 'sandbox' : 'live';
  const a = await tryPost(IDP[env], { grant_type: 'client_credentials', client_id: id, client_secret: secret });
  if (a.ok && a.d.accessToken) return a.d.accessToken as string;
  const b = await tryPost(`${API[env]}/account/token`, { id, secret });
  if (b.ok && b.d.token) return b.d.token as string;
  throw new Error(`מורנינג לא אישר את המפתחות (${sandbox ? 'סביבת בדיקות' : 'חשבון רגיל'}). ` +
    `חדש: ${a.status || 'אין חיבור'} ${why(a.d)} · ישן: ${b.status || 'אין חיבור'} ${why(b.d)}`.trim());
}

// Only the fields the app sends; anything else in the request is dropped.
// Document types: 10 price quote, 300 transaction account, 305 tax invoice, 320 tax invoice/receipt, 330 credit invoice, 400 receipt.
// Payment types: 1 cash, 2 cheque, 3 credit card, 4 bank transfer, 10 payment app, 11 other.
const TYPES = [10, 300, 305, 320, 330, 400];
const PAYS = [1, 2, 3, 4, 10, 11];
function cleanDoc(doc: any) {
  const s = (v: unknown, n = 300) => String(v ?? '').slice(0, n);
  const type = TYPES.includes(Number(doc.type)) ? Number(doc.type) : 10;
  const vat = doc.vatIncluded ? 1 : 0;
  const out: any = {
    type, lang: 'he', currency: 'ILS', vatType: vat,
    description: s(doc.description, 120),
    remarks: s(doc.remarks, 1500),
    client: { name: s(doc.client?.name, 80), phone: s(doc.client?.phone, 20), address: s(doc.client?.address, 160), city: s(doc.client?.city, 60),
      emails: doc.client?.email ? [s(doc.client.email, 120)] : [], add: true },
  };
  if (type !== 400) out.income = (doc.rows || []).slice(0, 20).map((r: any) => ({ description: s(r.description, 200), quantity: Number(r.quantity) || 1,
    price: Number(r.price) || 0, currency: 'ILS', vatType: vat }));
  if (type === 320 || type === 400) out.payment = (doc.payment || []).slice(0, 5).map((p: any) => {
    const pay: any = { type: PAYS.includes(Number(p.type)) ? Number(p.type) : 11, price: Number(p.price) || 0, currency: 'ILS',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(p.date)) ? p.date : new Date().toISOString().slice(0, 10) };
    if (pay.type === 2 && p.chequeNum) pay.chequeNum = s(p.chequeNum, 20);
    return pay;
  });
  const links = (doc.linkedDocumentIds || []).filter((id: unknown) => /^[\w-]{6,64}$/.test(String(id))).slice(0, 5);
  if (type !== 10 && links.length) { out.linkedDocumentIds = links; out.linkType = 'link'; }
  return out;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'צריך להתחבר' }, 401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json();

    if (body.action === 'save_keys') {
      await morningToken(!!body.sandbox, String(body.id || '').trim(), String(body.secret || '').trim());
      const { error } = await admin.from('morning_keys').upsert({ owner: user.id, key_id: String(body.id || '').trim(), key_secret: String(body.secret || '').trim(), sandbox: !!body.sandbox });
      if (error) throw error;
      return json({ connected: true, sandbox: !!body.sandbox });
    }
    const { data: keys } = await admin.from('morning_keys').select('*').eq('owner', user.id).maybeSingle();
    if (body.action === 'status') return json({ connected: !!keys, sandbox: !!keys?.sandbox });
    if (body.action === 'disconnect') { await admin.from('morning_keys').delete().eq('owner', user.id); return json({ connected: false }); }
    if (!keys) return json({ error: 'מורנינג לא מחובר. מחברים בהגדרות.' }, 400);

    const base = keys.sandbox ? API.sandbox : API.live;
    const token = await morningToken(!!keys.sandbox, keys.key_id, keys.key_secret);
    const path = body.action === 'preview' ? '/documents/preview' : body.action === 'create' ? '/documents' : null;
    if (!path) return json({ error: 'unknown action' }, 400);
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(cleanDoc(body.doc)) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: d.errorMessage || `מורנינג החזיר שגיאה (${r.status})` }, 502);
    return json(body.action === 'preview' ? { file: d.file } : { id: d.id, number: d.number, url: d.url?.he || d.url?.origin || '' });
  } catch (e) {
    return json({ error: (e as Error).message || 'שגיאה' }, 500);
  }
});
