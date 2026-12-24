// Supabase Edge Function: push notifications to the owner's phone (Web Push).
// Deploy with "Verify JWT" OFF: the minute job (pg_cron) calls it with no login.
//
//   { action: 'key' }                  -> { key } the public VAPID key; the key pair is made on first use and
//                                         kept in push_state, a table the browser cannot read (no secret to paste anywhere)
//   { action: 'test' }  + login token  -> sends a test notification to that user's devices
//   { action: 'tick' }                 -> called every 2 minutes by pg_cron:
//        • new client requests the owner has not seen (opened the app since): a notification at once,
//          then again every 10 minutes until the app is opened
//        • a client accepted a quote: one notification
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const REPEAT_MIN = 10;

async function keys() {
  const { data } = await db.from('push_state').select('vapid_public,vapid_private').eq('id', 1).maybeSingle();
  if (data?.vapid_public) return { publicKey: data.vapid_public, privateKey: data.vapid_private };
  const k = webpush.generateVAPIDKeys();
  // only the first writer wins, so two callers at once still end with one key pair
  await db.from('push_state').upsert({ id: 1, vapid_public: k.publicKey, vapid_private: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
  const { data: d2 } = await db.from('push_state').select('vapid_public,vapid_private').eq('id', 1).single();
  return { publicKey: d2.vapid_public, privateKey: d2.vapid_private };
}

async function sendTo(owner: string, msg: { title: string; body: string; url: string; tag: string }) {
  const k = await keys();
  webpush.setVapidDetails('mailto:noreply@morelectric.app', k.publicKey, k.privateKey);
  const { data: subs } = await db.from('push_subs').select('endpoint,sub').eq('owner', owner);
  let sent = 0;
  for (const s of subs || []) {
    try { await webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: 3600, urgency: 'high' }); sent++; }
    catch (e) { if ([404, 410].includes((e as any)?.statusCode)) await db.from('push_subs').delete().eq('endpoint', s.endpoint); else console.log('push failed', (e as any)?.statusCode, (e as any)?.body); }
  }
  return sent;
}

async function tick() {
  // run at most once a minute, whoever calls
  const now = new Date();
  const { data: st } = await db.from('push_state').select('last_run').eq('id', 1).maybeSingle();
  if (st?.last_run && now.getTime() - new Date(st.last_run).getTime() < 50_000) return { skipped: true };
  await db.from('push_state').upsert({ id: 1, last_run: now.toISOString() }, { onConflict: 'id' });

  const { data: owners } = await db.from('push_subs').select('owner');
  const ids = [...new Set((owners || []).map(o => o.owner))];
  let n = 0;
  for (const owner of ids) {
    const { data: p } = await db.from('profiles').select('last_seen,last_req_push').eq('id', owner).single();
    // requests that arrived after the owner last opened the app
    let q = db.from('jobs').select('id,client_name,created_at,category').eq('owner', owner).eq('kind', 'request').eq('status', 'pending').order('created_at', { ascending: false });
    if (p?.last_seen) q = q.gt('created_at', p.last_seen);
    const { data: fresh } = await q;
    if (fresh?.length) {
      const last = p?.last_req_push ? new Date(p.last_req_push).getTime() : 0;
      const newer = fresh.some(j => new Date(j.created_at).getTime() > last);
      if (newer || now.getTime() - last >= (REPEAT_MIN * 60 - 30) * 1000) {
        const names = [...new Set(fresh.map(j => j.client_name).filter(Boolean))].slice(0, 3).join(', ');
        n += await sendTo(owner, {
          title: fresh.length === 1 ? 'בקשה חדשה מחכה לך' : `${fresh.length} בקשות חדשות מחכות לך`,
          body: `${names ? names + ' · ' : ''}לחץ כדי לאשר או לדחות`, url: '#/requests', tag: 'requests',
        });
        await db.from('profiles').update({ last_req_push: now.toISOString() }).eq('id', owner);
      }
    }
    // quotes the client accepted, once each
    const { data: ok } = await db.from('jobs').select('id,client_name,price,day').eq('owner', owner).eq('quote_status', 'accepted').is('quote_pushed_at', null);
    for (const j of ok || []) {
      const [, m, d] = String(j.day).split('-');
      n += await sendTo(owner, {
        title: `${j.client_name || 'לקוח'} אישר/ה את הצעת המחיר`,
        body: `${j.price != null ? '₪' + Number(j.price).toLocaleString('he-IL') + ' · ' : ''}${+d}.${+m}`, url: '#/', tag: `quote-${j.id}`,
      });
      await db.from('jobs').update({ quote_pushed_at: now.toISOString() }).eq('id', j.id);
    }
  }
  return { owners: ids.length, sent: n };
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { action } = await req.json().catch(() => ({}));
    if (action === 'key') return json({ key: (await keys()).publicKey });
    if (action === 'tick') return json(await tick());
    if (action === 'test') {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
      const { data: { user } } = await db.auth.getUser(token);
      if (!user) return json({ error: 'צריך להתחבר' }, 401);
      const sent = await sendTo(user.id, { title: 'MOR ELECTRIC', body: 'ההתראות עובדות ✓', url: '#/settings', tag: 'test' });
      return json({ sent });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) { console.log(e); return json({ error: String((e as Error)?.message || e) }, 500); }
});
