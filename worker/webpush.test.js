// Tests for Web Push (worker/webpush.js): the payload decrypts the way a browser decrypts it
// (RFC 8291), and the VAPID token verifies with the public key.
import { describe, it, expect } from 'vitest';
import { makeVapidKeys, vapidAuth, encryptPayload, b64url, unb64url, cleanSubscription } from './webpush.js';

const enc = new TextEncoder();

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
const cat = (...p) => Uint8Array.from(p.flatMap((x) => [...x]));
const hkdf = async (salt, ikm, info, n) => (await hmac(await hmac(salt, ikm), cat(info, [1]))).slice(0, n);

/** A browser's side: a subscription's keys, and decrypting what it receives. */
async function browser() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    keys: { p256dh: b64url(pub), auth: b64url(auth) },
    async decrypt(body) {
      const salt = body.slice(0, 16);
      const idlen = body[20];
      const asPublic = body.slice(21, 21 + idlen);
      const sealed = body.slice(21 + idlen);
      const asKey = await crypto.subtle.importKey(
        'raw',
        asPublic,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
      const shared = new Uint8Array(
        await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, pair.privateKey, 256),
      );
      const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), pub, asPublic), 32);
      const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
      const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
      const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, sealed));
      expect(plain.at(-1)).toBe(2); // the last record's delimiter
      return new TextDecoder().decode(plain.slice(0, -1));
    },
  };
}

describe('web push', () => {
  it('encrypts a payload the subscriber can decrypt', async () => {
    const b = await browser();
    const body = await encryptPayload('{"title":"Your turn"}', b.keys);
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(await b.decrypt(body)).toBe('{"title":"Your turn"}');
  });

  it('matches the worked example in RFC 8291 (appendix A)', async () => {
    const asPublic = unb64url(
      'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    );
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
      x: b64url(asPublic.slice(1, 33)),
      y: b64url(asPublic.slice(33, 65)),
    };
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const publicKey = await crypto.subtle.importKey(
      'raw',
      asPublic,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      [],
    );
    const body = await encryptPayload(
      'When I grow up, I want to be a watermelon',
      {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      { salt: unb64url('DGv6ra1nlYgDCS1FRnbzlw'), serverKeys: { publicKey, privateKey } },
    );
    expect(b64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('signs a VAPID token for the push service, verifiable with the public key', async () => {
    const keys = await makeVapidKeys();
    const header = await vapidAuth('https://web.push.apple.com/abc', keys, { now: 1_000_000_000 });
    const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(k).toBe(keys.publicKey);
    const [h, c, sig] = jwt.split('.');
    const claims = JSON.parse(new TextDecoder().decode(unb64url(c)));
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', exp: 1_000_000 + 12 * 3600 });
    const pub = await crypto.subtle.importKey(
      'raw',
      unb64url(keys.publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pub,
      unb64url(sig),
      enc.encode(`${h}.${c}`),
    );
    expect(ok).toBe(true);
  });

  it('accepts only well-formed subscriptions', () => {
    const keys = { p256dh: 'BAbc-_', auth: 'xyz' };
    expect(cleanSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys, extra: 1 })).toEqual({
      endpoint: 'https://fcm.googleapis.com/x',
      keys,
    });
    expect(cleanSubscription({ endpoint: 'http://x', keys })).toBe(null);
    expect(cleanSubscription({ endpoint: 'https://x', keys: { p256dh: 'a b', auth: 'x' } })).toBe(null);
    expect(cleanSubscription(null)).toBe(null);
  });
});
