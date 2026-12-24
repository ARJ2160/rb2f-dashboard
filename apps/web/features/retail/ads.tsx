'use client';

import { retailReports, type AdMetrics, type RetailAds, type RetailMarket } from '@dash/shared';
import { useEffect, useState } from 'react';
import { HBars } from '@/components/charts';
import { useLoad } from '@/components/shell/use-load';
import {
  AdCells,
  AdHeader,
  Card,
  CHART_METRICS,
  fmtFor,
  MCell,
  Select,
  TABLE_WRAP,
  THEAD,
  ViewShell,
  type RangeProps,
} from '@/components/report-controls';
import { marketplaceReport } from '@/features/retail/api';
import { fmtInt, fmtPct } from '@/lib/format';

const sorts = CHART_METRICS.filter((m) =>
  ['spend', 'adSales', 'adUnits', 'clicks', 'impressions'].includes(m.value)
);

function Names({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-muted">—</span>;
  return (
    <div className="min-w-40 max-w-64 text-xs">
      {items.slice(0, 3).map((v) => (
        <div key={v} className="truncate" title={v}>
          {v}
        </div>
      ))}
      {items.length > 3 && (
        <details>
          <summary className="cursor-pointer text-brand">{items.length - 3} more</summary>
          {items.slice(3).map((v) => (
            <div key={v} className="break-words">
              {v}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

export function AdsView({
  market,
  view,
  profileId,
  from,
  to,
  compare,
}: RangeProps & {
  market: RetailMarket;
  view: 'placements' | 'search';
}) {
  const search = view === 'search';
  const noun = search ? (market === 'firstcry' ? 'Keyword' : 'Search term') : 'Placement';
  const [category, setCategory] = useState('');
  const [campaign, setCampaign] = useState('');
  const [draft, setDraft] = useState('');
  const [term, setTerm] = useState('');
  const [metric, setMetric] = useState<keyof AdMetrics>('spend');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(draft.trim()), 300);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => setPage(1), [term, category, campaign, metric, from, to]);
  const {
    data: result,
    loading,
    error,
  } = useLoad(
    () =>
      marketplaceReport<{ data: RetailAds; prev: RetailAds | null }>(market, 'dashboard/' + view, profileId, {
        from,
        to,
        term,
        category,
        campaign,
        sort: search ? metric : 'spend',
        page: String(page),
        prevFrom: compare?.from,
        prevTo: compare?.to,
      }),
    [market, view, profileId, from, to, term, category, campaign, metric, page, compare?.from, compare?.to]
  );
  const data = result?.data,
    prev = result?.prev;
  const byName = new Map(prev?.rows.map((r) => [r.name, r]));
  const comparing = !!prev;
  const pages = Math.ceil((data?.count ?? 0) / 100);
  const options = (values: string[] | undefined, current: string) => [
    ...new Set([...(values ?? []), current].filter(Boolean)),
  ];
  const selectMetric = (
    <Select
      label={search ? 'Sort by' : 'Metric'}
      value={metric}
      allLabel={null}
      options={search ? sorts : CHART_METRICS}
      onChange={(v) => setMetric(v as keyof AdMetrics)}
    />
  );
  const notes = [...new Set([...(data?.notes ?? []), ...(prev?.notes ?? [])])];
  return (
    <ViewShell
      loading={loading}
      error={error}
      notes={notes}
      toolbar={
        <>
          {search && (
            <input
              type="search"
              className="input input-sm w-52"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={'Find ' + noun.toLowerCase()}
              placeholder={'Find ' + noun.toLowerCase() + '…'}
            />
          )}
          <Select
            label="Category"
            value={category}
            onChange={setCategory}
            options={options(data?.categories, category)}
          />
          <Select
            label="Campaign"
            value={campaign}
            onChange={setCampaign}
            options={options(data?.campaigns, campaign)}
          />
          {search && selectMetric}
          {(category || campaign || draft) && (
            <button
              className="btn btn-link btn-sm"
              onClick={() => {
                setCategory('');
                setCampaign('');
                setDraft('');
              }}
            >
              Clear filters
            </button>
          )}
        </>
      }
    >
      {data &&
        !error &&
        !loading &&
        (!data.count ? (
          <p className="rounded-xl bg-side p-5 text-sm">
            {category || campaign || term
              ? 'No matches. Try clearing your filters.'
              : 'No matching ' +
                retailReports[market][view] +
                ' report. Select its complete export period or upload the report.'}
          </p>
        ) : (
          <>
            {(!search || page === 1) && (
              <Card
                title={
                  search
                    ? 'Top 10 ' +
                      noun.toLowerCase() +
                      's by ' +
                      sorts.find((m) => m.value === metric)?.label.toLowerCase()
                    : 'Placements'
                }
                right={!search && selectMetric}
              >
                <HBars
                  fmt={fmtFor(metric)}
                  comparing={comparing}
                  items={data.rows
                    .slice(0, search ? 10 : undefined)
                    .filter((r) => r[metric] != null)
                    .map((r) => ({ label: r.name, value: r[metric]!, prev: byName.get(r.name)?.[metric] }))}
                />
              </Card>
            )}
            <div className={TABLE_WRAP}>
              <table className="table table-sm">
                <thead className={THEAD}>
                  <tr className="text-xs text-muted">
                    <th className="sticky left-0 z-30 min-w-44 bg-side text-left">{noun}</th>
                    {search && (
                      <>
                        <th className="text-left">Category</th>
                        <th className="whitespace-nowrap text-left">Match type</th>
                      </>
                    )}
                    <th className="text-left">Campaigns</th>
                    <th className="whitespace-nowrap text-right">Spend share</th>
                    <AdHeader />
                  </tr>
                  <tr className="border-b border-line bg-accent-soft font-semibold">
                    <td className="sticky left-0 z-30 whitespace-nowrap bg-accent-soft">
                      Total · {fmtInt(data.count)}
                    </td>
                    <td colSpan={search ? 3 : 1} />
                    <td className="num text-right">{data.total.spend ? '100%' : '—'}</td>
                    <AdCells
                      m={data.total}
                      prev={prev?.count ? prev.total : undefined}
                      comparing={comparing}
                    />
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => {
                    const prior = byName.get(r.name);
                    return (
                      <tr
                        key={r.name}
                        className="border-b border-line/60 align-top odd:bg-surface even:bg-stripe hover:bg-accent-soft"
                      >
                        <th
                          className="sticky left-0 z-10 max-w-72 break-words bg-inherit text-left font-medium"
                          scope="row"
                        >
                          {r.name}
                        </th>
                        {search && (
                          <>
                            <td>
                              <Names items={r.categories} />
                            </td>
                            <td className="text-xs">{r.matches.join(', ') || '—'}</td>
                          </>
                        )}
                        <td>
                          {search ? (
                            <Names items={r.campaigns} />
                          ) : (
                            <span title={r.campaigns.join('\n')}>{r.campaigns.length || '—'}</span>
                          )}
                        </td>
                        <MCell v={r.share} prev={prior?.share} fmt={fmtPct} comparing={comparing} />
                        <AdCells m={r} prev={prior} comparing={comparing} />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex items-center justify-end gap-3 text-xs">
                <button
                  disabled={page <= 1}
                  className="btn btn-outline btn-xs"
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                Page {page} of {pages}
                <button
                  disabled={page >= pages}
                  className="btn btn-outline btn-xs"
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        ))}
    </ViewShell>
  );
}
