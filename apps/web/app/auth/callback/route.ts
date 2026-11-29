import { NextResponse, type NextRequest } from 'next/server';

import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  appBase,
  authConfig,
  createSessionToken,
  emailAllowed,
  exchangeCode,
  redirectUri,
  safeNext,
  verifyBlob,
  verifyIdToken,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface Handshake {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}

/** Send the user back to the login page with a short error code (no sensitive detail in the URL). */
function fail(req: NextRequest, code: string): Response {
  const url = new URL('/login', appBase(authConfig(), req.url));
  url.searchParams.set('error', code);
  const res = NextResponse.redirect(url);
  res.cookies.delete(OAUTH_STATE_COOKIE);
  return res;
}

export async function GET(req: NextRequest): Promise<Response> {
  const cfg = authConfig();
  if (!cfg) return NextResponse.redirect(new URL('/', req.url));

  const params = req.nextUrl.searchParams;
  if (params.get('error')) return fail(req, 'google');
  const code = params.get('code');
  const state = params.get('state');
  if (!code || !state) return fail(req, 'invalid');

  const hs = await verifyBlob<Handshake>(cfg.secret, req.cookies.get(OAUTH_STATE_COOKIE)?.value);
  if (!hs || hs.state !== state) return fail(req, 'state');

  let identity;
  try {
    const idToken = await exchangeCode(cfg, code, redirectUri(cfg, req.url), hs.verifier);
    identity = await verifyIdToken(cfg, idToken, hs.nonce);
  } catch {
    return fail(req, 'exchange');
  }

  if (!emailAllowed(cfg, identity.email, identity.hostedDomain)) return fail(req, 'denied');

  const res = NextResponse.redirect(new URL(safeNext(hs.next), appBase(cfg, req.url)));
  res.cookies.set(
    SESSION_COOKIE,
    await createSessionToken(cfg, { email: identity.email, name: identity.name, picture: identity.picture }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    }
  );
  res.cookies.delete(OAUTH_STATE_COOKIE);
  return res;
}
