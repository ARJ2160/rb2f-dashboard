/**
 * App-level Google sign-in (see project doc "Auth & RBAC — design of record", step 2).
 *
 * Hand-rolled so we add zero dependencies and keep the strict CSP: the whole flow is a
 * server-side redirect (no Google JS in the browser), with PKCE + state + nonce and full
 * ID-token claim checks. The signed-in person is carried in an HMAC-signed, HttpOnly,
 * Secure, SameSite=Lax session cookie — the same WebCrypto pattern already used to verify
 * IAP assertions in api-proxy.ts.
 *
 * Everything here is Web-API only (crypto.subtle, fetch, TextEncoder, btoa/atob), so it runs
 * unchanged in the Edge middleware and in the Node route handlers.
 */

export const SESSION_COOKIE = 'rb2f_session';
/** Short-lived cookies that hold the OAuth handshake between /auth/login and /auth/callback. */
export const OAUTH_STATE_COOKIE = 'rb2f_oauth';

/** Session lifetime. Re-login after this; refresh tokens are intentionally not stored. */
const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
/** The handshake cookie only has to survive the round-trip to Google. */
export const OAUTH_TTL_SEC = 10 * 60;

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

// ── Config ──

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  secret: string;
  /** Base URL of this web app, e.g. https://dash.rb2f.com (no trailing slash). */
  baseUrl: string | null;
  allowedDomains: string[];
  allowedEmails: Set<string>;
}

function splitList(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

let cachedConfig: AuthConfig | null | undefined;

/** Parsed auth config, or null when Google sign-in is not configured (local dev). */
export function authConfig(): AuthConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;
  const clientId = process.env.AUTH_GOOGLE_ID?.trim();
  const clientSecret = process.env.AUTH_GOOGLE_SECRET?.trim();
  const secret = process.env.AUTH_SECRET?.trim();
  if (!clientId || !clientSecret || !secret) {
    cachedConfig = null;
    return null;
  }
  cachedConfig = {
    clientId,
    clientSecret,
    secret,
    baseUrl: process.env.AUTH_URL?.trim().replace(/\/+$/, '') || null,
    allowedDomains: splitList(process.env.ALLOWED_EMAIL_DOMAINS),
    allowedEmails: new Set(splitList(process.env.AUTH_ALLOWED_EMAILS)),
  };
  return cachedConfig;
}

/**
 * Whether the session gate is active. Off until Google sign-in is configured, so the code can
 * be deployed (or run locally) without locking anyone out — the same "no-op until ready" stance
 * the API takes with AUTH_RBAC_ENFORCED.
 */
export function authEnforced(): boolean {
  return authConfig() !== null;
}

/** redirect_uri registered with Google. Prefers AUTH_URL; falls back to the request's own origin. */
export function redirectUri(cfg: AuthConfig, reqUrl: string): string {
  const base = cfg.baseUrl ?? new URL(reqUrl).origin;
  return `${base}/auth/callback`;
}

/**
 * Base origin for browser-facing redirects. Prefers AUTH_URL so links use the public origin even
 * when the server sees an internal host — Cloud Run listens on 0.0.0.0:8080, which must never leak
 * into a Location header. Falls back to the request's own origin.
 */
export function appBase(cfg: AuthConfig | null, reqUrl: string): string {
  return cfg?.baseUrl ?? new URL(reqUrl).origin;
}

/** An email may sign in if its domain is allow-listed, or it is named explicitly. */
export function emailAllowed(cfg: AuthConfig, email: string, hostedDomain?: string | null): boolean {
  const e = email.trim().toLowerCase();
  if (!e.includes('@')) return false;
  if (cfg.allowedEmails.has(e)) return true;
  const domain = (hostedDomain?.trim().toLowerCase() || e.split('@')[1]) ?? '';
  return cfg.allowedDomains.includes(domain);
}

// ── base64url (Edge + Node safe; no Buffer) ──

function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const norm = s
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(s.length + ((4 - (s.length % 4)) % 4), '=');
  const bin = atob(norm);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** UTF-8 bytes in a fresh ArrayBuffer-backed view — WebCrypto's BufferSource wants
 *  ArrayBuffer, not the ArrayBufferLike that TextEncoder.encode is now typed to return. */
function te(s: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(enc.encode(s));
}

// ── Random / PKCE ──

/** URL-safe random token for state, nonce and the PKCE verifier. */
export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64urlEncode(a);
}

/** S256 PKCE challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', te(verifier)));
  return b64urlEncode(digest);
}

// ── HMAC session token ──

async function hmacKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', te(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usages);
}

export interface SessionPayload {
  email: string;
  name?: string;
  picture?: string;
  /** Issued-at and expiry, epoch seconds. */
  iat: number;
  exp: number;
}

/** Sign `<payload>.<sig>` where payload is the base64url JSON and sig is HMAC-SHA256 over it. */
export async function createSessionToken(
  cfg: AuthConfig,
  data: { email: string; name?: string; picture?: string },
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const payload: SessionPayload = {
    email: data.email,
    ...(data.name ? { name: data.name } : {}),
    ...(data.picture ? { picture: data.picture } : {}),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  };
  const body = b64urlEncode(te(JSON.stringify(payload)));
  const key = await hmacKey(cfg.secret, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, te(body)));
  return `${body}.${b64urlEncode(sig)}`;
}

/** Verified session payload, or null if the signature is bad, the token is malformed, or it expired. */
export async function verifySessionToken(
  cfg: AuthConfig,
  token: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<SessionPayload | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  let ok = false;
  try {
    const key = await hmacKey(cfg.secret, ['verify']);
    ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(sig), te(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload: SessionPayload;
  try {
    payload = JSON.parse(dec.decode(b64urlToBytes(body))) as SessionPayload;
  } catch {
    return null;
  }
  if (typeof payload.exp !== 'number' || payload.exp < nowSec) return null;
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) return null;
  return payload;
}

// ── OAuth: authorization URL ──

export interface Handshake {
  state: string;
  nonce: string;
  verifier: string;
  /** Where to send the user after a successful sign-in (same-origin path). */
  next: string;
}

export function buildAuthUrl(
  cfg: AuthConfig,
  redirect: string,
  hs: { state: string; nonce: string; challenge: string }
): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', hs.state);
  url.searchParams.set('nonce', hs.nonce);
  url.searchParams.set('code_challenge', hs.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  // No `hd` restriction: it would hide personal accounts from Google's chooser and break the
  // AUTH_ALLOWED_EMAILS exception. Domain + allowlist are enforced server-side on the ID token.
  return url.toString();
}

// ── OAuth: token exchange + ID-token verification ──

interface TokenResponse {
  id_token?: string;
  access_token?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeCode(
  cfg: AuthConfig,
  code: string,
  redirect: string,
  verifier: string
): Promise<string> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirect,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  const data = (await res.json()) as TokenResponse;
  if (!res.ok || !data.id_token) {
    throw new Error(data.error_description || data.error || `token endpoint returned ${res.status}`);
  }
  return data.id_token;
}

type JwtPart = Record<string, unknown>;

function jwtJson(part: string | undefined): JwtPart | null {
  try {
    return JSON.parse(dec.decode(b64urlToBytes(part ?? ''))) as JwtPart;
  } catch {
    return null;
  }
}

let jwks: { fetchedAt: number; byKid: Map<string, CryptoKey> } | null = null;

/** Google's RS256 signing keys, cached an hour; refetched at most once a minute for an unknown kid. */
async function googleKey(kid: string): Promise<CryptoKey | undefined> {
  const age = jwks ? Date.now() - jwks.fetchedAt : Infinity;
  if (age > 60 * 60_000 || (!jwks?.byKid.has(kid) && age > 60_000)) {
    const res = await fetch(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`Google JWKS: HTTP ${res.status}`);
    const { keys } = (await res.json()) as { keys: Array<JsonWebKey & { kid: string }> };
    const byKid = new Map<string, CryptoKey>();
    for (const k of keys) {
      if (k.kty !== 'RSA' || !k.n || !k.e) continue;
      byKid.set(
        k.kid,
        await crypto.subtle.importKey(
          'jwk',
          { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true },
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          false,
          ['verify']
        )
      );
    }
    jwks = { fetchedAt: Date.now(), byKid };
  }
  return jwks?.byKid.get(kid);
}

export interface VerifiedIdentity {
  email: string;
  name?: string;
  picture?: string;
  hostedDomain?: string | null;
}

/**
 * Verify a Google ID token's RS256 signature and claims (iss, aud, exp, nonce, email_verified).
 * Returns the identity on success; throws with a short reason otherwise.
 */
export async function verifyIdToken(
  cfg: AuthConfig,
  idToken: string,
  expectedNonce: string,
  getKey: (kid: string) => Promise<CryptoKey | undefined> = googleKey,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<VerifiedIdentity> {
  const [h, p, s] = idToken.split('.');
  const header = jwtJson(h);
  const payload = jwtJson(p);
  if (!header || !payload || !s) throw new Error('malformed ID token');
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('unexpected token header');
  const key = await getKey(header.kid);
  if (!key) throw new Error('no matching Google signing key');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), te(`${h}.${p}`));
  if (!ok) throw new Error('bad token signature');
  if (typeof payload.iss !== 'string' || !GOOGLE_ISSUERS.has(payload.iss)) throw new Error('bad issuer');
  if (payload.aud !== cfg.clientId) throw new Error('token not for this app');
  if (typeof payload.exp !== 'number' || payload.exp < nowSec - 30) throw new Error('token expired');
  if (payload.nonce !== expectedNonce) throw new Error('nonce mismatch');
  if (payload.email_verified !== true && payload.email_verified !== 'true')
    throw new Error('email not verified');
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  if (!email.includes('@')) throw new Error('no email on token');
  return {
    email,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    hostedDomain: typeof payload.hd === 'string' ? payload.hd : null,
  };
}

/** Parse the `cookie` header into a map. Small and dependency-free (used by the API proxy). */
export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k) out[k] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

// ── Generic signed cookie blob (used for the short-lived OAuth handshake) ──

/** base64url(JSON).sig — HMAC-signed, no expiry of its own (the cookie's Max-Age bounds it). */
export async function signBlob(secret: string, obj: unknown): Promise<string> {
  const body = b64urlEncode(te(JSON.stringify(obj)));
  const key = await hmacKey(secret, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, te(body)));
  return `${body}.${b64urlEncode(sig)}`;
}

export async function verifyBlob<T>(secret: string, token: string | undefined): Promise<T | null> {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  try {
    const key = await hmacKey(secret, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(token.slice(dot + 1)), te(body));
    if (!ok) return null;
    return JSON.parse(dec.decode(b64urlToBytes(body))) as T;
  } catch {
    return null;
  }
}

/** Only allow post-login redirects to a same-origin path, never an absolute URL (open-redirect guard). */
export function safeNext(next: string | null | undefined): string {
  if (!next) return '/';
  if (!next.startsWith('/') || next.startsWith('//')) return '/';
  return next;
}
