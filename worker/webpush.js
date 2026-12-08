/*
 * Web Push from the Worker, with nothing but WebCrypto: turn notifications to the installed app on
 * phones (iPhone from iOS 16.4, Android) while it's closed. A push service (Apple's, Google's,
 * Mozilla's) accepts a message for a subscription when it's signed with our VAPID key (RFC 8292)
 * and its payload encrypted to the subscription's keys (RFC 8291, aes128gcm, RFC 8188).
 * The VAPID key pair is made once and kept by the Lobby Durable Object (vapidKeys there), so
 * there's no secret to configure.
 */

const enc = new TextEncoder();

/** Bytes to base64url (no padding) and back. */
export const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const unb64url = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) =>
    c.charCodeAt(0),
  );

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
};

/** HMAC-SHA-256 of `data` with `key` (both bytes). */
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** HKDF-SHA-256 (RFC 5869), for up to 32 bytes: extract with `salt`, expand with `info`. */
async function hkdf(salt, ikm, info, length) {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/** A new VAPID key pair: { publicKey (base64url, raw 65-byte point), privateJwk }. */
export async function makeVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  return {
    publicKey: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

/** The VAPID Authorization header for a push service at `endpoint` (RFC 8292). */
export async function vapidAuth(
  endpoint,
  keys,
  { subject = 'https://radgammon.com', now = Date.now() } = {},
) {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject };
  const unsigned = `${header}.${b64url(enc.encode(JSON.stringify(claims)))}`;
  const key = await crypto.subtle.importKey(
    'jwk',
    keys.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto's ECDSA signature is r || s, which is what a JWT's ES256 wants.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${keys.publicKey}`;
}

/**
 * Encrypt `payload` (a string) for a subscription's keys ({ p256dh, auth }, base64url) as one
 * aes128gcm record (RFC 8291). `salt` and `serverKeys` can be given for tests.
 */
export async function encryptPayload(payload, { p256dh, auth }, { salt, serverKeys } = {}) {
  const uaPublic = unb64url(p256dh);
  const authSecret = unb64url(auth);
  salt ??= crypto.getRandomValues(new Uint8Array(16));
  serverKeys ??= await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));
  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, serverKeys.privateKey, 256),
  );
  // The input keying material, mixing in the subscription's auth secret and both public keys.
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2])); // 2: the last (only) record
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  // Header: salt, record size, the server's public key; then the record.
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/**
 * Send `data` (JSON) to a push subscription ({ endpoint, keys: { p256dh, auth } }). `topic`
 * replaces an earlier message with the same topic still waiting for delivery. Resolves with the
 * HTTP status: 201 sent; 404 / 410 the subscription is gone (forget it).
 */
export async function sendPush(sub, data, keys, { topic, ttl = 24 * 3600 } = {}) {
  const body = await encryptPayload(JSON.stringify(data), sub.keys);
  const headers = {
    authorization: await vapidAuth(sub.endpoint, keys),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(ttl),
    urgency: 'high',
  };
  if (topic) headers.topic = topic.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body });
  return res.status;
}

/** A push subscription from a page, checked: { endpoint, keys: { p256dh, auth } }, or null. */
export function cleanSubscription(sub) {
  const { endpoint, keys } = sub ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !endpoint.startsWith('https://')) return null;
  const ok = (s, n) => typeof s === 'string' && /^[A-Za-z0-9_-]+=*$/.test(s) && s.length <= n;
  if (!ok(keys?.p256dh, 120) || !ok(keys?.auth, 40)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}
