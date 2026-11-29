import { NextResponse, type NextRequest } from 'next/server';

import { SESSION_COOKIE, authConfig, verifySessionToken } from '@/lib/auth';

/**
 * Page gate: every request for a page must carry a valid session, otherwise it is bounced to /login
 * (so the first render for anyone without a token is the login page). The gate is a no-op until Google
 * sign-in is configured, so the app still runs locally and a deploy can't lock the team out before the
 * OAuth client exists.
 *
 * `/api/*` is deliberately left alone here — the proxy (lib/api-proxy.ts) enforces it and returns a 401
 * JSON instead of an HTML redirect, which is what a fetch() expects. `/auth/*` and `/login` must stay
 * reachable without a session.
 */
export async function middleware(req: NextRequest): Promise<Response> {
  const cfg = authConfig();
  if (!cfg) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (pathname === '/login' || pathname.startsWith('/auth/') || pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(cfg, token) : null;
  if (session) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  url.searchParams.set('next', pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  // Run on everything except Next internals and obvious static files.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|txt|xml)$).*)'],
};
