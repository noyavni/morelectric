// Supabase Edge Function: sign in with Face ID / fingerprint (passkeys, WebAuthn). Deploy with "Verify JWT" OFF:
// signing in happens before there is a login. The phone keeps the private key; this function keeps only the public key.
//
//   { action: 'register-options' }       + login token -> options for the phone to make a passkey
//   { action: 'register', response }     + login token -> checks it and saves the public key
//   { action: 'remove', id }             + login token -> deletes one of the user's passkeys
//   { action: 'login-options' }                       -> a challenge for the phone to sign
//   { action: 'login', response }                     -> checks the signature, returns { token_hash } for a one-time sign-in
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from 'npm:@simplewebauthn/server@13.3.0';
import { isoBase64URL } from 'npm:@simplewebauthn/server@13.3.0/helpers';

const ORIGINS = ['https://noyavni.github.io', 'http://localhost:5173'];  // the site's own addresses only
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const FRESH_MS = 5 * 60 * 1000;

async function userOf(req: Request) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const { data } = await db.auth.getUser(token);
  return data.user;
}
// the challenge inside the phone's answer must be one we issued, recently, and is used once
async function takeChallenge(response: any, kind: string) {
  const client = JSON.parse(new TextDecoder().decode(isoBase64URL.toBuffer(response?.response?.clientDataJSON || '')));
  const { data } = await db.from('passkey_challenges').delete().eq('challenge', client.challenge).eq('kind', kind).select().maybeSingle();
  if (!data || Date.now() - new Date(data.created_at).getTime() > FRESH_MS) throw new Error('הבקשה פגה. נסה שוב.');
  return data;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const origin = req.headers.get('Origin') || '';
    if (!ORIGINS.includes(origin)) return json({ error: 'כתובת לא מוכרת' }, 403);
    const rpID = new URL(origin).hostname;
    const { action, response, id } = await req.json().catch(() => ({}));
    await db.from('passkey_challenges').delete().lt('created_at', new Date(Date.now() - FRESH_MS).toISOString());

    if (action === 'login-options') {
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: [] });
      await db.from('passkey_challenges').insert({ challenge: options.challenge, kind: 'login' });
      return json(options);
    }
    if (action === 'login') {
      const ch = await takeChallenge(response, 'login');
      const { data: pk } = await db.from('passkeys').select('*').eq('id', response?.id).maybeSingle();
      if (!pk) return json({ error: 'המפתח הזה לא מוכר. נכנסים עם סיסמה ומפעילים מחדש בהגדרות.' }, 404);
      const v = await verifyAuthenticationResponse({
        response, expectedChallenge: ch.challenge, expectedOrigin: ORIGINS, expectedRPID: rpID, requireUserVerification: true,
        credential: { id: pk.id, publicKey: isoBase64URL.toBuffer(pk.public_key), counter: Number(pk.counter), transports: pk.transports || undefined },
      });
      if (!v.verified) return json({ error: 'הזיהוי לא אומת' }, 401);
      await db.from('passkeys').update({ counter: v.authenticationInfo.newCounter, last_used: new Date().toISOString() }).eq('id', pk.id);
      const { data: u } = await db.auth.admin.getUserById(pk.owner);
      if (!u?.user?.email) return json({ error: 'המשתמש לא נמצא' }, 404);
      // a one-time sign-in token for that user; no email is sent
      const { data: link, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: u.user.email });
      if (error) throw error;
      return json({ token_hash: link.properties.hashed_token });
    }

    const user = await userOf(req);
    if (!user) return json({ error: 'צריך להתחבר' }, 401);
    if (action === 'register-options') {
      const { data: mine } = await db.from('passkeys').select('id,transports').eq('owner', user.id);
      const options = await generateRegistrationOptions({
        rpName: 'MOR ELECTRIC', rpID, userName: user.email || 'MOR', userDisplayName: 'MOR ELECTRIC',
        userID: new TextEncoder().encode(user.id), attestationType: 'none',
        excludeCredentials: (mine || []).map(m => ({ id: m.id, transports: m.transports || undefined })),
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      });
      await db.from('passkey_challenges').insert({ challenge: options.challenge, kind: 'register', owner: user.id });
      return json(options);
    }
    if (action === 'register') {
      const ch = await takeChallenge(response, 'register');
      if (ch.owner !== user.id) return json({ error: 'הבקשה לא שייכת למשתמש הזה' }, 403);
      const v = await verifyRegistrationResponse({ response, expectedChallenge: ch.challenge, expectedOrigin: ORIGINS, expectedRPID: rpID, requireUserVerification: true });
      if (!v.verified || !v.registrationInfo) return json({ error: 'הרישום לא אומת' }, 400);
      const c = v.registrationInfo.credential;
      await db.from('passkeys').upsert({ id: c.id, owner: user.id, public_key: isoBase64URL.fromBuffer(c.publicKey), counter: c.counter, transports: c.transports || null, device: (req.headers.get('User-Agent') || '').slice(0, 120) });
      return json({ id: c.id });
    }
    if (action === 'remove') {
      await db.from('passkeys').delete().eq('id', id).eq('owner', user.id);
      return json({ ok: true });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) { console.log(e); return json({ error: String((e as Error)?.message || e) }, 500); }
});
