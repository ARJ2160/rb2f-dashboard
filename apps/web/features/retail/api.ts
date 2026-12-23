import { API_URL, json, qs } from '@/lib/http';

export async function marketplaceReport<T>(
  market: import('@dash/shared').RetailMarket,
  report: string,
  profileId: string,
  filters: Record<string, string | undefined> = {}
): Promise<T> {
  return json(
    await fetch(`${API_URL}/api/${market}/${report}?${qs({ profileId, ...filters })}`, { cache: 'no-store' })
  );
}
