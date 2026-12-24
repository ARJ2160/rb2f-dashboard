'use client';

import { isRetailMarket } from '@dash/shared';
import { RetailDashboard } from '@/features/retail/dashboard';
import { MARKETPLACES } from '@/config/marketplaces';
import { FilesTable, SyncStatus, fmtWhen } from './sync-status';
import { useDashboard, fmtWait } from './use-dashboard';
import { ErrorBox } from '@/components/notes';
import { BlinkitDashboard } from '@/features/blinkit/blinkit-dashboard';
import { ZeptoDashboard } from '@/features/zepto/zepto-dashboard';
import { ReportsDashboard } from '@/features/amazon/reports-dashboard';
import { MarketplaceLogo } from '@/components/shell/marketplace-logo';
import { Select } from '@/components/report-controls';

export default function DashboardPage() {
  const {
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
  } = useDashboard();
  if (info && !info.configured) {
    return (
      <div className="max-w-2xl space-y-3 rounded-box border border-line bg-surface shadow-sm px-5 py-4 text-sm">
        <h1 className="text-base font-semibold">Connect the GCS warehouse</h1>
        <p className="text-muted">{info.error}</p>
        <ol className="list-decimal space-y-1 pl-5 text-muted">
          <li>
            Create (or reuse) a service account with the <b className="text-ink">Storage Object Viewer</b>{' '}
            role on <code className="font-mono text-xs">gs://{info.bucket}</code>.
          </li>
          <li>
            Download a JSON key for it and save it next to the API, e.g.{' '}
            <code className="font-mono text-xs">apps/api/gcs-service-account.json</code>.
          </li>
          <li>
            Add <code className="font-mono text-xs">GCS_CREDENTIALS_FILE=./gcs-service-account.json</code> to{' '}
            <code className="font-mono text-xs">apps/api/.env</code> and restart the API.
          </li>
        </ol>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-2xl border border-line bg-surface px-5 py-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="mr-auto">
            <h1 className="text-base font-semibold tracking-tight">GCS warehouse</h1>
            <p className="font-mono text-xs text-muted">
              gs://{info?.bucket ?? '…'}/{current?.folder ?? '<brand>'}/{info?.marketplace ?? 'amazon'}/ ·
              read-only
            </p>
          </div>

          <div
            className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-line bg-side p-1"
            role="radiogroup"
            aria-label="Marketplace"
          >
            {MARKETPLACES.map((m) => {
              const on = marketplace === m.id;
              return (
                <button
                  key={m.id}
                  role="radio"
                  aria-checked={on}
                  onClick={() => setMarketplace(m.id)}
                  className={`flex h-9 items-center gap-2 rounded-lg pl-1.5 pr-3.5 text-sm transition-all ${
                    on
                      ? 'bg-surface font-semibold text-ink shadow-[0_1px_3px_rgb(20_23_28/0.12)] ring-1 ring-line'
                      : 'text-ink/65 hover:text-ink'
                  }`}
                  title={`Sync and view each brand's ${m.id}/ folder`}
                >
                  <span className={on ? '' : 'opacity-60 grayscale-[35%]'}>
                    <MarketplaceLogo id={m.id} size={24} />
                  </span>
                  {m.label}
                </button>
              );
            })}
          </div>

          {info && info.brands.length > 0 && (
            <Select
              label="Brand"
              value={brand}
              onChange={setBrand}
              allLabel={null}
              options={info.brands.map((b) => ({ value: b.brand, label: b.brand }))}
            />
          )}
          <button
            onClick={() => void load(true)}
            className="btn btn-ghost btn-xs font-normal text-muted"
            title="Re-read the brand folders from the bucket"
          >
            Refresh brands
          </button>

          {current && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => void sync(false)}
                disabled={running || requesting || syncWait > 0}
                className="btn btn-sm btn-neutral"
                title={
                  syncWait > 0
                    ? 'Just synced — available again shortly'
                    : 'Pull new or changed files from GCS'
                }
              >
                {running ? 'Syncing…' : syncWait > 0 ? `Sync again in ${fmtWait(syncWait)}` : 'Sync now'}
              </button>
              <button
                onClick={() => void sync(true)}
                disabled={running || requesting || reingestWait > 0}
                className="btn btn-sm btn-outline border-line font-normal"
                title={
                  reingestWait > 0
                    ? `Re-ingest is available again in ${fmtWait(reingestWait)}`
                    : "Re-ingest every file, even ones that haven't changed"
                }
              >
                {reingestWait > 0 ? `Re-ingest in ${fmtWait(reingestWait)}` : 'Re-ingest all'}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {current && <SyncStatus brand={current} />}
          {current && (current.filesSynced > 0 || job) && (
            <button
              onClick={() => setShowFiles(!showFiles)}
              className="text-xs font-medium text-ink/70 underline-offset-2 hover:text-ink hover:underline"
            >
              {showFiles ? 'Hide files' : `Show files (${current.filesSynced || job?.filesTotal || 0})`}
            </button>
          )}
        </div>
        {info?.error && <ErrorBox message={info.error} />}
        {error && <ErrorBox message={error} />}
        {current && showFiles && (
          <FilesTable
            brand={current.brand}
            version={version}
            marketplace={marketplace ?? 'amazon'}
            job={job?.state === 'done' ? job.results : null}
          />
        )}
      </section>

      {info && info.brands.length === 0 && !info.error && (
        <div className="rounded-box border border-line bg-surface shadow-sm px-4 py-6 text-sm text-muted">
          No brand folders found in gs://{info.bucket}.
        </div>
      )}

      {current && marketplace === 'blinkit' && (
        <BlinkitDashboard
          key={`bk:${current.profileId}:${version}`}
          profileId={current.profileId}
          title={current.brand}
          subtitle={`Blinkit data from GCS · last synced ${fmtWhen(current.lastSyncedAt)}`}
          emptyState={
            running ? (
              <>
                Pulling {current.brand}&apos;s Blinkit files from GCS — the reports appear as soon as the sync
                finishes.
              </>
            ) : (
              <>
                No Blinkit data synced for {current.brand} yet — expected under{' '}
                <code className="font-mono text-xs">
                  gs://{info?.bucket}/{current.folder}/{info?.marketplace}/
                </code>{' '}
                (ads_sales/…, total_sales, sku_mapper, campaign_mapper, inventory).{' '}
                <button onClick={() => void sync(false)} className="font-medium text-accent underline">
                  Sync now
                </button>
              </>
            )
          }
        />
      )}

      {current && marketplace === 'swiggy_instamart' && (
        <BlinkitDashboard
          market="instamart"
          key={`im:${current.profileId}:${version}`}
          profileId={current.profileId}
          title={current.brand}
          subtitle={`Swiggy Instamart data from GCS · last synced ${fmtWhen(current.lastSyncedAt)}`}
          emptyState={
            running ? (
              <>
                Pulling {current.brand}&apos;s Instamart files from GCS — the reports appear as soon as the
                sync finishes.
              </>
            ) : (
              <>
                No Instamart data synced for {current.brand} yet — expected under{' '}
                <code className="font-mono text-xs">
                  gs://{info?.bucket}/{current.folder}/{info?.marketplace}/
                </code>{' '}
                (sales, ads, sku_mapper).{' '}
                <button onClick={() => void sync(false)} className="font-medium text-accent underline">
                  Sync now
                </button>
              </>
            )
          }
        />
      )}

      {current && marketplace === 'zepto' && (
        <ZeptoDashboard
          key={`zp:${current.profileId}:${version}`}
          profileId={current.profileId}
          title={current.brand}
          subtitle={`Zepto data from GCS · last synced ${fmtWhen(current.lastSyncedAt)}`}
          emptyState={
            running ? (
              <>
                Pulling {current.brand}&apos;s Zepto files from GCS — the reports appear as soon as the sync
                finishes.
              </>
            ) : (
              <>
                No Zepto data synced for {current.brand} yet — expected under{' '}
                <code className="font-mono text-xs">
                  gs://{info?.bucket}/{current.folder}/{info?.marketplace}/
                </code>{' '}
                (total sales, SP/SB/SD campaign·keyword·product, inventory, SKU &amp; campaign mappers).{' '}
                <button onClick={() => void sync(false)} className="font-medium text-accent underline">
                  Sync now
                </button>
              </>
            )
          }
        />
      )}

      {current && isRetailMarket(marketplace) && (
        <RetailDashboard
          key={`${marketplace}:${current.profileId}:${version}`}
          market={marketplace}
          profileId={current.profileId}
          brand={current.brand}
          running={running}
          lastSync={fmtWhen(current.lastSyncedAt)}
        />
      )}

      {current && marketplace === 'amazon' && (
        <ReportsDashboard
          key={`${current.profileId}:${version}`}
          profileId={current.profileId}
          title={current.brand}
          subtitle={`Amazon data from GCS · last synced ${fmtWhen(current.lastSyncedAt)}`}
          emptyState={
            running ? (
              <>
                Pulling {current.brand}&apos;s Amazon files from GCS — the reports appear as soon as the sync
                finishes.
              </>
            ) : (
              <>
                No data synced for {current.brand} yet.{' '}
                <button onClick={() => void sync(false)} className="font-medium text-accent underline">
                  Sync now
                </button>{' '}
                to pull its Amazon files from GCS.
              </>
            )
          }
        />
      )}
    </div>
  );
}
