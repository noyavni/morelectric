// Face ID / fingerprint lock: the phone's own biometric check (WebAuthn, platform authenticator) before the app opens.
// Nothing leaves the phone: the face or finger is checked by the phone, and only a credential id is kept here.
import { framed } from './util.js';

const KEY = 'mor-lock', AWAY = 60_000;  // locks again after a minute in the background
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export const lockOn = () => !!localStorage.getItem(KEY);
export const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const lockName = isIOS ? 'Face ID' : 'זיהוי פנים או טביעת אצבע';

export async function lockSupported() {
  if (framed || !window.PublicKeyCredential || !window.isSecureContext) return false;
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

export async function enableLock() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rand(32), rp: { name: 'MOR ELECTRIC', id: location.hostname },
    user: { id: rand(16), name: 'MOR', displayName: 'MOR ELECTRIC' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000, attestation: 'none',
  } });
  localStorage.setItem(KEY, toB64(cred.rawId));
  markUnlocked();
}
export const disableLock = () => { localStorage.removeItem(KEY); };

export async function unlock() {
  await navigator.credentials.get({ publicKey: {
    challenge: rand(32), rpId: location.hostname, userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: fromB64(localStorage.getItem(KEY)), transports: ['internal'] }],
  } });
  markUnlocked();
}

// unlocked for this visit; leaving the app for over a minute locks it again
export const markUnlocked = () => { sessionStorage.setItem(KEY, '1'); };
export const isLocked = () => lockOn() && !sessionStorage.getItem(KEY);
let hiddenAt = 0;
export function watchAway(onLock) {
  const f = () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AWAY && lockOn()) { sessionStorage.removeItem(KEY); onLock(); }
  };
  document.addEventListener('visibilitychange', f);
  return () => document.removeEventListener('visibilitychange', f);
}
