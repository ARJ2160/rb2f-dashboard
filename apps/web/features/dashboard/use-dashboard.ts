'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GcsBrand, GcsBrandsResponse, Marketplace } from '@dash/shared';
import { getGcsBrands, startGcsSync } from '@/features/ingestion/api';
import { BRAND_KEY, MARKETPLACE_KEY, MARKETPLACES } from '@/config/marketplaces';

/** Milliseconds until an ISO time (0 when it has passed or is unset). */
function msUntil(iso: string | null | undefined, now: number): number {
  return iso ? Math.max(0, Date.parse(iso) - now) : 0;
}

export function fmtWait(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** Current time, re-read every second while `active` (drives the cooldown countdowns). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function useDashboard() {
  const [info, setInfo] = useState<GcsBrandsResponse | null>(null);
  const [brand, setBrandState] = useState<string>('');
  const [marketplace, setMarketplaceState] = useState<Marketplace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [showFiles, setShowFiles] = useState(false);
  /** A sync request is in flight — blocks double clicks. */
  const [requesting, setRequesting] = useState(false);
  const autoStarted = useRef(new Set<string>());
  const lastFinished = useRef<string | null | undefined>(undefined);

  // Remembered marketplace (Amazon unless Blinkit was picked last time).
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(MARKETPLACE_KEY);
    } catch {
      /* storage unavailable */
    }
    setMarketplaceState(MARKETPLACES.find((m) => m.id === saved)?.id ?? 'amazon');
  }, []);

  const selectedMarket = useRef(marketplace);
  selectedMarket.current = marketplace;
  const load = useCallback(
    async (refresh = false, opts?: { quiet?: boolean }) => {
      if (!marketplace) return null;
      try {
        const r = await getGcsBrands(refresh, marketplace);
        if (marketplace !== selectedMarket.current) return null;
        setInfo(r);
        return r;
      } catch (e) {
        // While a sync runs the dashboard polls every 1.5s; one poll can hit a
        // transient 502/503 (e.g. the API busy finishing a file). Keep the last
        // good data and let the next tick recover instead of flashing an error.
        if (!opts?.quiet && selectedMarket.current === marketplace) setError((e as Error).message);
        return null;
      }
    },
    [marketplace]
  );

  const setMarketplace = (m: Marketplace) => {
    if (m === marketplace) return;
    selectedMarket.current = m;
    setInfo(null);
    setShowFiles(false);
    setError(null);
    lastFinished.current = undefined;
    setMarketplaceState(m);
    try {
      localStorage.setItem(MARKETPLACE_KEY, m);
    } catch {
      /* ignore */
    }
  };

  // First load (and on marketplace change): brand list + remembered brand.
  useEffect(() => {
    void load().then((r) => {
      if (!r) return;
      let saved = '';
      try {
        saved = localStorage.getItem(BRAND_KEY) ?? '';
      } catch {
        /* storage unavailable */
      }
      const pick = r.brands.find((b) => b.brand === saved)?.brand ?? r.brands[0]?.brand ?? '';
      setBrandState(pick);
    });
  }, [load]);

  const setBrand = (b: string) => {
    setBrandState(b);
    setShowFiles(false);
    try {
      localStorage.setItem(BRAND_KEY, b);
    } catch {
      /* ignore */
    }
  };

  const current: GcsBrand | undefined = info?.brands.find((b) => b.brand === brand);
  const job = current?.job ?? null;
  const running = job?.state === 'running';

  // Cooldowns from the API: after a sync, "Sync now" waits a couple of minutes and "Re-ingest all" longer.
  const now = useNow(Boolean(current?.syncAvailableAt || current?.reingestAvailableAt));
  const syncWait = msUntil(current?.syncAvailableAt, now);
  const reingestWait = msUntil(current?.reingestAvailableAt, now);
  const reingestEvery = info?.limits?.reingestCooldownMin;

  const sync = useCallback(
    async (force = false) => {
      if (!brand || requesting) return;
      if (
        force &&
        !window.confirm(
          `Re-ingest every ${MARKETPLACES.find((m) => m.id === marketplace)?.label ?? marketplace} file for ${brand}?\n\n` +
            'This re-processes the whole folder and can take several minutes' +
            (reingestEvery ? `; it can run once every ${reingestEvery} minutes per brand.` : '.')
        )
      )
        return;
      setError(null);
      setRequesting(true);
      try {
        await startGcsSync(brand, force, marketplace ?? 'amazon');
      } catch (e) {
        setError((e as Error).message);
      } finally {
        await load();
        setRequesting(false);
      }
    },
    [brand, load, marketplace, requesting, reingestEvery]
  );

  // Poll while a sync runs…
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => void load(false, { quiet: true }), 1500);
    return () => clearInterval(t);
  }, [running, load]);

  // …and remount the reports whenever a sync finishes, so they show the new data.
  const finishedAt = job?.finishedAt ?? null;
  useEffect(() => {
    if (lastFinished.current !== undefined && finishedAt && finishedAt !== lastFinished.current)
      setVersion((v) => v + 1);
    lastFinished.current = finishedAt;
  }, [finishedAt]);

  // A brand that has never been synced is pulled automatically on first open (per marketplace).
  useEffect(() => {
    const key = `${marketplace}:${current?.brand}`;
    if (!current || current.job || current.filesSynced > 0 || autoStarted.current.has(key)) return;
    autoStarted.current.add(key);
    void sync(false);
  }, [current, sync, marketplace]);

  return {
    info,
    brand,
    marketplace,
    error,
    version,
    showFiles,
    setShowFiles,
    requesting,
    load,
    setMarketplace,
    setBrand,
    current,
    job,
    running,
    syncWait,
    reingestWait,
    reingestEvery,
    sync,
  };
}
