import { NextResponse, type NextRequest } from 'next/server';

import { SESSION_COOKIE, authConfig, verifySessionToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Lightweight "who is signed in" for the Nav. No RBAC here — roles come from /api/me later. */
export async function GET(req: NextRequest): Promise<Response> {
  const cfg = authConfig();
  if (!cfg) return NextResponse.json({ enforced: false, email: null });
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(cfg, token) : null;
  return NextResponse.json({
    enforced: true,
    email: session?.email ?? null,
    name: session?.name ?? null,
    picture: session?.picture ?? null,
  });
}
