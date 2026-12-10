import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  type AuthConfig,
  createSessionToken,
  emailAllowed,
  safeNext,
  verifyIdToken,
  verifySessionToken,
} from '../lib/auth';

const cfg: AuthConfig = {
  clientId: 'client-123.apps.googleusercontent.com',
  clientSecret: 'client-secret',
  secret: 'unit-test-signing-secret-0123456789',
  baseUrl: 'https://dash.example',
  allowedDomains: ['rb2f.com'],
  allowedEmails: new Set(['owner@gmail.com']),
};

// ── emailAllowed: the access gate ──
test('emailAllowed accepts the allowed domain and the allowlist, rejects everything else', () => {
  assert.equal(emailAllowed(cfg, 'alice@rb2f.com'), true);
  assert.equal(emailAllowed(cfg, 'owner@gmail.com'), true); // allowlisted personal email
  assert.equal(emailAllowed(cfg, 'OWNER@Gmail.com'), true); // case-insensitive
  assert.equal(emailAllowed(cfg, 'eve@gmail.com'), false); // other domain
  assert.equal(emailAllowed(cfg, 'eve@rb2f.com.evil.com'), false); // lookalike domain
  assert.equal(emailAllowed(cfg, 'notanemail'), false);
});

test('emailAllowed uses the verified hd claim when present', () => {
  assert.equal(emailAllowed(cfg, 'alice@rb2f.com', 'rb2f.com'), true);
  assert.equal(emailAllowed(cfg, 'alice@rb2f.com', 'other.com'), false);
});

// ── safeNext: open-redirect guard ──
test('safeNext allows same-origin paths', () => {
  assert.equal(safeNext('/'), '/');
  assert.equal(safeNext('/ingest?brand=x'), '/ingest?brand=x');
});

test('safeNext neutralizes open-redirect forms', () => {
  assert.equal(safeNext('//evil.com'), '/');
  assert.equal(safeNext('/\\evil.com'), '/'); // backslash -> slash for http(s)
  assert.equal(safeNext('/\tevil'), '/'); // control char
  assert.equal(safeNext('https://evil.com'), '/');
  assert.equal(safeNext(''), '/');
  assert.equal(safeNext(null), '/');
  assert.equal(safeNext(undefined), '/');
});

// ── session cookie: sign / verify ──
test('session token round-trips and rejects tampering, wrong key, and expiry', async () => {
  const token = await createSessionToken(cfg, { email: 'alice@rb2f.com', name: 'Alice' });
  assert.equal((await verifySessionToken(cfg, token))?.email, 'alice@rb2f.com');

  assert.equal(await verifySessionToken(cfg, token.slice(0, -2) + 'xx'), null); // tampered sig
  assert.equal(await verifySessionToken({ ...cfg, secret: 'different' }, token), null); // wrong key
  assert.equal(await verifySessionToken(cfg, 'not-a-token'), null);

  const longAgo = Math.floor(Date.now() / 1000) - 10 * 24 * 60 * 60;
  const expired = await createSessionToken(cfg, { email: 'a@rb2f.com' }, longAgo);
  assert.equal(await verifySessionToken(cfg, expired), null);
});

// ── Google ID-token verification ──
async function signIdToken(claims: Record<string, unknown>, kid = 'test-kid') {
  const { publicKey, privateKey } = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b64({ alg: 'RS256', kid })}.${b64(claims)}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(body))
  );
  const token = `${body}.${Buffer.from(sig).toString('base64url')}`;
  const getKey = async (k: string) => (k === kid ? publicKey : undefined);
  return { token, getKey };
}

test('verifyIdToken accepts a valid token', async () => {
  const now = Math.floor(Date.now() / 1000);
  const { token, getKey } = await signIdToken({
    iss: 'https://accounts.google.com',
    aud: cfg.clientId,
    exp: now + 300,
    nonce: 'N',
    email: 'alice@rb2f.com',
    email_verified: true,
    name: 'Alice',
    hd: 'rb2f.com',
  });
  const id = await verifyIdToken(cfg, token, 'N', getKey, now);
  assert.equal(id.email, 'alice@rb2f.com');
  assert.equal(id.hostedDomain, 'rb2f.com');
});

test('verifyIdToken rejects bad audience, nonce, expiry, and unverified email', async () => {
  const now = Math.floor(Date.now() / 1000);
  const base = {
    iss: 'https://accounts.google.com',
    aud: cfg.clientId,
    exp: now + 300,
    nonce: 'N',
    email: 'a@rb2f.com',
    email_verified: true,
  };
  const bad = [
    { ...base, aud: 'another-client' },
    { ...base, nonce: 'WRONG' },
    { ...base, exp: now - 100 },
    { ...base, email_verified: false },
    { ...base, iss: 'https://evil.example' },
  ];
  for (const claims of bad) {
    const { token, getKey } = await signIdToken(claims);
    await assert.rejects(() => verifyIdToken(cfg, token, 'N', getKey, now));
  }
});

test('verifyIdToken rejects a non-RS256 algorithm', async () => {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tok = `${b64({ alg: 'none' })}.${b64({ iss: 'https://accounts.google.com', aud: cfg.clientId, exp: now + 300, nonce: 'N', email: 'a@rb2f.com', email_verified: true })}.`;
  await assert.rejects(() => verifyIdToken(cfg, tok, 'N', async () => undefined, now));
});

test('emailAllowed accepts every domain in a multi-domain allowlist (rb2f + revboosters)', () => {
  const multi: AuthConfig = { ...cfg, allowedDomains: ['rb2f.com', 'revboosters.com'] };
  assert.equal(emailAllowed(multi, 'alice@rb2f.com'), true);
  assert.equal(emailAllowed(multi, 'bob@revboosters.com'), true);
  assert.equal(emailAllowed(multi, 'carol@revboosters.com', 'revboosters.com'), true); // verified hd claim
  assert.equal(emailAllowed(multi, 'eve@gmail.com'), false); // still rejects other domains
});
