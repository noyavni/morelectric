// Supabase Edge Function: automatic WhatsApp messages through the WhatsApp Business Platform (Meta Cloud API).
// The access token never reaches the browser: it is saved in a table the browser cannot read.
//
// Two kinds of callers:
//  1. The app (with the user's login token), POST JSON:
//       { action: 'status' }                               -> { connected, phone, name, template }
//       { action: 'save_keys', phoneId, token, template, lang } -> checks the number with Meta, then saves
//       { action: 'disconnect' }
//       { action: 'send_transfer', jobId, link }           -> sends the colleague the approved template, saves the message id
//  2. Meta's webhook (set "Verify JWT" OFF for this function):
//       GET  ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...  -> echoes the challenge
//       POST { object: 'whatsapp_business_account', entry: [...] }        -> delivery and read receipts
//     Environment: WA_VERIFY_TOKEN (any text you choose, the same one typed in Meta),
//                  WA_APP_SECRET (optional; the Meta app secret, to check that deliveries really come from Meta).
//
// The template (category Utility, language Hebrew) must be approved in WhatsApp Manager first. Its body has 6 variables:
//   {{1}} colleague's first name, {{2}} business name, {{3}} when, {{4}} what is needed, {{5}} address, {{6}} the approval link.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const GRAPH = 'https://graph.facebook.com/v24.0';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const hm = (t: string) => String(t || '').slice(0, 5).replace(/^0/, '');
const when = (day: string, s: string, e: string) => { const d = new Date(`${day}T12:00:00`); return `יום ${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}, ${hm(s)} עד ${hm(e)}`; };
const intl = (phone: string) => { const d = String(phone || '').replace(/\D/g, ''); return d.startsWith('972') ? d : d.startsWith('0') ? `972${d.slice(1)}` : d; };
const metaError = (d: any, status: number) => d?.error?.error_user_msg || d?.error?.message || `וואטסאפ החזיר שגיאה (${status})`;
// A template parameter may not hold new lines, tabs or 4+ spaces in a row
const param = (v: unknown, n = 300) => String(v ?? '').replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, ' ').trim().slice(0, n) || '-';

async function hmacOk(raw: string, header: string | null, secret: string) {
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === header.slice(7);
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // ---- Meta webhook: verification ----
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const want = Deno.env.get('WA_VERIFY_TOKEN');
    if (want && q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === want) return new Response(q.get('hub.challenge') || '', { status: 200 });
    return new Response('forbidden', { status: 403 });
  }

  const raw = await req.text();
  let body: any = {};
  try { body = JSON.parse(raw || '{}'); } catch { return json({ error: 'bad json' }, 400); }

  // ---- Meta webhook: delivery / read receipts ----
  if (body.object === 'whatsapp_business_account') {
    const secret = Deno.env.get('WA_APP_SECRET');
    if (secret && !(await hmacOk(raw, req.headers.get('x-hub-signature-256'), secret))) return new Response('bad signature', { status: 401 });
    const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
    for (const e of body.entry || []) for (const c of e.changes || []) for (const s of c.value?.statuses || []) {
      if (!s?.id || !rank[s.status]) continue;
      const { data: jobs } = await admin.from('jobs').select('id, transferred_to').eq('transferred_to->>wamid', s.id);
      for (const j of jobs || []) {
        const t = j.transferred_to || {};
        if ((rank[t.waStatus] || 0) >= rank[s.status] && s.status !== 'failed') continue; // receipts can arrive out of order
        const at = s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : new Date().toISOString();
        await admin.from('jobs').update({ transferred_to: { ...t, waStatus: s.status, [`${s.status}At`]: at,
          ...(s.status === 'failed' ? { waError: param(s.errors?.[0]?.title || s.errors?.[0]?.message || 'failed', 200) } : {}) } }).eq('id', j.id);
      }
    }
    return new Response('ok', { status: 200 }); // Meta retries anything that isn't 200
  }

  // ---- The app ----
  try {
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'צריך להתחבר' }, 401);

    if (body.action === 'save_keys') {
      const phoneId = String(body.phoneId || '').trim(), token = String(body.token || '').trim();
      const template = String(body.template || 'job_transfer').trim(), lang = String(body.lang || 'he').trim();
      if (!/^\d{6,30}$/.test(phoneId) || token.length < 20) return json({ error: 'צריך מזהה מספר טלפון (ספרות בלבד) וטוקן גישה' }, 400);
      const r = await fetch(`${GRAPH}/${phoneId}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: `וואטסאפ לא אישר: ${metaError(d, r.status)}` }, 400);
      const { error } = await admin.from('whatsapp_keys').upsert({ owner: user.id, phone_id: phoneId, token, template, lang,
        phone: d.display_phone_number || '', name: d.verified_name || '', updated_at: new Date().toISOString() });
      if (error) throw error;
      return json({ connected: true, phone: d.display_phone_number || '', name: d.verified_name || '', template });
    }
    const { data: keys } = await admin.from('whatsapp_keys').select('*').eq('owner', user.id).maybeSingle();
    if (body.action === 'status') return json({ connected: !!keys, phone: keys?.phone || '', name: keys?.name || '', template: keys?.template || '' });
    if (body.action === 'disconnect') { await admin.from('whatsapp_keys').delete().eq('owner', user.id); return json({ connected: false }); }
    if (!keys) return json({ error: 'וואטסאפ אוטומטי לא מחובר. מחברים בהגדרות.' }, 400);

    if (body.action === 'send_transfer') {
      const link = String(body.link || '');
      if (!/^https:\/\/\S+#\/transfer\/[\w-]+$/.test(link)) return json({ error: 'קישור לא תקין' }, 400);
      const { data: job } = await admin.from('jobs').select('*').eq('id', body.jobId).eq('owner', user.id).maybeSingle();
      const t = job?.transferred_to;
      if (!job || !t?.token || !link.endsWith(`/transfer/${t.token}`)) return json({ error: 'ההעברה לא נמצאה' }, 404);
      const { data: prof } = await admin.from('profiles').select('name').eq('id', user.id).maybeSingle();
      const what = job.title || job.note || 'עבודה';
      const params = [String(t.name || '').trim().split(/\s+/)[0], prof?.name || '', when(job.day, job.start_time, job.end_time), what, job.address || '-', link]
        .map(v => ({ type: 'text', text: param(v) }));
      const r = await fetch(`${GRAPH}/${keys.phone_id}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${keys.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: intl(t.phone), type: 'template',
          template: { name: keys.template, language: { code: keys.lang }, components: [{ type: 'body', parameters: params }] } }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.messages?.[0]?.id) return json({ error: `ההודעה לא נשלחה: ${metaError(d, r.status)}` }, 502);
      const next = { ...t, wamid: d.messages[0].id, waStatus: 'sent', auto: true, sentAt: new Date().toISOString() };
      await admin.from('jobs').update({ transferred_to: next }).eq('id', job.id);
      return json({ sent: true, transferTo: next });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'שגיאה' }, 500);
  }
});
