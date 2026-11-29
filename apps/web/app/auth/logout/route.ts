import { NextResponse, type NextRequest } from 'next/server';

import { SESSION_COOKIE, appBase, authConfig } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Clear the session and return to the login page. POST only, so a cross-site GET can't force a sign-out. */
export async function POST(req: NextRequest): Promise<Response> {
  const res = NextResponse.redirect(new URL('/login', appBase(authConfig(), req.url)));
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
