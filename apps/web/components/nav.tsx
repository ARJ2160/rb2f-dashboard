'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

const LINKS = [{ href: '/ingest', label: 'Ingest' }];

interface SessionInfo {
  enforced: boolean;
  email: string | null;
  name?: string | null;
  picture?: string | null;
}

export function Nav() {
  const pathname = usePathname();
  const [session, setSession] = useState<SessionInfo | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/auth/session', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<SessionInfo>) : null))
      .then((s) => alive && s && setSession(s))
      .catch(() => {
        /* ignore — the nav just omits the account chip */
      });
    return () => {
      alive = false;
    };
  }, [pathname]);

  // The login and OAuth pages have no app chrome.
  if (pathname === '/login' || pathname.startsWith('/auth/')) return null;

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <span className="inline-block size-2 rounded-full bg-brand" aria-hidden />
          <span className="text-brand">RB2F</span> Dashboard
        </Link>
        <nav className="flex gap-1">
          {LINKS.map((l) => {
            const active = l.href === '/' ? pathname === '/' : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`btn btn-sm ${active ? 'btn-soft btn-primary' : 'btn-ghost font-normal text-muted'}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>

        {session?.enforced && session.email && (
          <div className="ml-auto flex items-center gap-2.5">
            {session.picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.picture}
                alt=""
                width={28}
                height={28}
                referrerPolicy="no-referrer"
                className="size-7 rounded-full ring-1 ring-line"
              />
            ) : (
              <span className="flex size-7 items-center justify-center rounded-full bg-brand-soft text-xs font-medium text-brand">
                {session.email[0]?.toUpperCase()}
              </span>
            )}
            <span
              className="hidden max-w-[220px] truncate text-xs text-muted sm:inline"
              title={session.email}
            >
              {session.email}
            </span>
            <form action="/auth/logout" method="post">
              <button type="submit" className="btn btn-ghost btn-xs font-normal text-muted">
                Sign out
              </button>
            </form>
          </div>
        )}
      </div>
    </header>
  );
}
