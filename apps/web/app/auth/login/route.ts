import { NextResponse, type NextRequest } from 'next/server';

import {
  OAUTH_STATE_COOKIE,
  OAUTH_TTL_SEC,
  authConfig,
  buildAuthUrl,
  pkceChallenge,
  randomToken,
  redirectUri,
  safeNext,
  signBlob,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Start the Google sign-in: mint PKCE + state + nonce, stash them in a signed cookie, 302 to Google. */
export async function GET(req: NextRequest): Promise<Response> {
  const cfg = authConfig();
  if (!cfg) return NextResponse.redirect(new URL('/', req.url));

  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const challenge = await pkceChallenge(verifier);
  const next = safeNext(req.nextUrl.searchParams.get('next'));

  const redirect = redirectUri(cfg, req.url);
  const authUrl = buildAuthUrl(cfg, redirect, { state, nonce, challenge });

  const res = NextResponse.redirect(authUrl);
  res.cookies.set(OAUTH_STATE_COOKIE, await signBlob(cfg.secret, { state, nonce, verifier, next }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_TTL_SEC,
  });
  return res;
}
