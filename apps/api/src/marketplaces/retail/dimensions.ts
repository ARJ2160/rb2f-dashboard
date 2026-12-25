// The GCS worker and API can run in different processes. Share concurrent
// reads, but don't keep a completed mapper snapshot across dashboard refreshes.
export function dimensionLoader<T>(build: (profileId: string) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  function get(profileId: string) {
    const existing = pending.get(profileId);
    if (existing) return existing;
    const result = build(profileId).finally(() => {
      if (pending.get(profileId) === result) pending.delete(profileId);
    });
    pending.set(profileId, result);
    return result;
  }
  return { get, invalidate: (profileId: string) => pending.delete(profileId) };
}
