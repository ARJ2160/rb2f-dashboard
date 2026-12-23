/** Same origin: this app forwards /api/* to the API service (app/api/[...path]/route.ts). */
export const API_URL = '';

export async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = body as { error?: string; requestId?: string };
    const msg = b.error ?? `Request failed (${res.status})`;
    throw new Error(b.requestId ? msg + ' (ref ' + b.requestId + ')' : msg);
  }
  return body as T;
}

export const qs = (p: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1])).toString();
