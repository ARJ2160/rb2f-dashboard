import type { Metadata } from 'next';

import { safeNext } from '@/lib/auth';

export const metadata: Metadata = { title: 'Sign in · RB2F Dashboard' };

/** Human-readable reasons for a bounced sign-in. Keys match the codes set in /auth/callback. */
const ERRORS: Record<string, string> = {
  denied: 'That account isn’t allowed. Sign in with your RB2F email, or ask an admin to add you.',
  state: 'Your sign-in session expired. Please try again.',
  exchange: 'Google sign-in didn’t complete. Please try again.',
  invalid: 'Something was missing from the sign-in response. Please try again.',
  google: 'Google reported an error during sign-in. Please try again.',
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.05l3.01-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.47.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  );
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  const dest = safeNext(next);
  const loginHref = `/auth/login?next=${encodeURIComponent(dest)}`;
  const message = error ? (ERRORS[error] ?? 'Sign-in failed. Please try again.') : null;

  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <div className="w-full max-w-sm space-y-6 rounded-box border border-line bg-surface px-7 py-8 shadow-sm">
        <div className="space-y-1.5 text-center">
          <div className="flex items-center justify-center gap-2 text-sm font-semibold tracking-tight">
            <span className="inline-block size-2 rounded-full bg-brand" aria-hidden />
            <span className="text-brand">RB2F</span> Dashboard
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-ink">Sign in</h1>
          <p className="text-sm text-muted">Use your RB2F Google account to continue.</p>
        </div>

        {message && (
          <div
            role="alert"
            className="rounded-field border border-error/30 bg-error/5 px-3 py-2 text-sm text-error"
          >
            {message}
          </div>
        )}

        <a
          href={loginHref}
          className="btn btn-neutral w-full gap-2.5 font-medium"
          data-testid="google-signin"
        >
          <GoogleMark />
          Continue with Google
        </a>

        <p className="text-center text-xs text-muted">
          Access is limited to RB2F accounts. Trouble signing in? Contact an administrator.
        </p>
      </div>
    </div>
  );
}
