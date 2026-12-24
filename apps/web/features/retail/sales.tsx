'use client';

import {
  enumerateDates,
  pct,
  retailColumns,
  retailReports,
  type RetailColumn,
  type RetailMarket,
  type RetailMetrics,
  type RetailPerformance,
} from '@dash/shared';
import type { FkDurResponse } from '@dash/shared/flipkart';
import type { MyDurResponse } from '@dash/shared/myntra';
import type { MeDurResponse } from '@dash/shared/meesho';
import type { NkDurResponse } from '@dash/shared/nykaa';
import type { FcDurResponse } from '@dash/shared/firstcry';
import { useState } from 'react';
import { HBars } from '@/components/charts';
import { DurTable } from '@/components/dur-table';
import { useLoad } from '@/components/shell/use-load';
import {
  Card,
  MCell,
  Select,
  TABLE_WRAP,
  THEAD,
  useCompareReport,
  ViewShell,
  type RangeProps,
} from '@/components/report-controls';
import { marketplaceReport } from '@/features/retail/api';
import { fmtDateLong, fmtInt, fmtMoney, fmtPct } from '@/lib/format';

type Props = RangeProps & { market: RetailMarket; category: string };
type Units = FkDurResponse | MyDurResponse | MeDurResponse | NkDurResponse | FcDurResponse;
const format = { money: fmtMoney, int: fmtInt, pct: fmtPct, ratio: fmtMoney };

export function UnitsView({ market, profileId, category, from, to, metric }: Props & { metric: string }) {
  const [query, setQuery] = useState('');
  const { data, error, loading } = useLoad(
    () => marketplaceReport<Units>(market, 'dur', profileId, { from, to, category, metric }),
    [market, profileId, from, to, category, metric]
  );
  const id = retailReports[market].item;
  const dates = data && !error ? enumerateDates(from, to) : [];
  const needle = query.trim().toLowerCase();
  const rows =
    !loading && !error
      ? (data?.rows
          .map((r) => {
            const asin = 'fsn' in r ? r.fsn : 'style' in r ? r.style : r.sku;
            return {
              asin,
              itemName: r.name,
              category: r.category,
              totals: r.total,
              avg: r.total / dates.length,
              values: Object.fromEntries(data.dates.map((day, i) => [day, r.values[i] ?? null])),
            };
          })
          .filter((r) => !needle || (r.asin + ' ' + r.itemName).toLowerCase().includes(needle)) ?? [])
      : [];
  return (
    <ViewShell
      loading={loading}
      error={error}
      toolbar={
        <>
          <input
            type="search"
            className="input input-sm w-64"
            placeholder={'Search by ' + id + ' or name'}
            aria-label={'Find ' + id + ' or name'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="text-xs text-muted">Average per calendar day in the selected period</span>
        </>
      }
    >
      {data &&
        !loading &&
        !error &&
        (rows.length ? (
          <DurTable
            data={{ dates, days: dates.length, rows }}
            format={metric === 'rev' ? fmtMoney : fmtInt}
            idLabel={id}
            nameLabel="Product"
          />
        ) : (
          <p className="py-5 text-sm text-muted">
            {needle
              ? 'No matching products.'
              : market === 'myntra'
                ? 'Daily units require dates and Style IDs in Total Sales. State summaries appear in DSR.'
                : 'No matching product rows in this period.'}
          </p>
        ))}
    </ViewShell>
  );
}

type SalesRows = RetailPerformance['daily'];
const rowClass = 'border-b border-line/60 odd:bg-surface even:bg-stripe hover:bg-accent-soft';
export function MetricsTable({
  label,
  columns,
  rows,
  total,
  previous,
  priorTotal,
  select,
  selected,
}: {
  label: string;
  columns: RetailColumn[];
  rows: SalesRows;
  total: RetailMetrics;
  previous?: SalesRows;
  priorTotal?: RetailMetrics;
  select?: (value: string) => void;
  selected?: string;
}) {
  const prev = new Map(previous?.map((r) => [r.key, r.metrics]));
  const share = total.sales == null && total.netSales != null ? 'netSales' : 'sales';
  const cells = (m: RetailMetrics, b?: RetailMetrics) => (
    <>
      {label !== 'Date' && (
        <MCell
          v={pct(m[share], total[share])}
          prev={pct(b?.[share], priorTotal?.[share])}
          fmt={fmtPct}
          comparing={!!priorTotal}
        />
      )}
      {columns.map((c) => (
        <MCell
          key={c.key}
          metric={c.key}
          v={m[c.key]}
          prev={b?.[c.key]}
          fmt={format[c.format]}
          comparing={!!priorTotal}
        />
      ))}
    </>
  );
  return (
    <div className={TABLE_WRAP}>
      <table className="table table-sm">
        <thead className={THEAD}>
          <tr className="text-xs text-muted">
            <th className="sticky left-0 z-30 bg-side text-left">{label}</th>
            {label !== 'Date' && (
              <th className="whitespace-nowrap text-right">
                {share === 'sales' ? 'Sales share' : 'Net share'}
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} className="whitespace-nowrap px-3 py-2 text-right font-medium">
                {c.label}
              </th>
            ))}
          </tr>
          <tr className="border-b border-line bg-accent-soft font-semibold">
            <td className="sticky left-0 z-30 whitespace-nowrap bg-accent-soft">Total</td>
            {cells(total, priorTotal)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={rowClass}>
              <th
                scope="row"
                className="sticky left-0 z-10 whitespace-nowrap bg-inherit text-left font-medium"
              >
                {select ? (
                  <button
                    className="text-brand underline-offset-2 hover:underline aria-pressed:underline"
                    aria-pressed={selected === r.key}
                    onClick={() => select(selected === r.key ? '' : r.key)}
                  >
                    {r.key}
                  </button>
                ) : (
                  r.key
                )}
              </th>
              {cells(r.metrics, prev.get(r.key))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SalesView(props: Props & { view: 'dsr' | 'category' }) {
  const { market, profileId, category, view } = props;
  const [detail, setDetail] = useState('');
  const [metric, setMetric] = useState<keyof RetailMetrics>('sales');
  const { data, prev, error, loading } = useCompareReport(
    (p) =>
      marketplaceReport<RetailPerformance>(market, 'dashboard/performance', profileId, { ...p, category }),
    [market, category],
    props
  );
  const isCategory = view === 'category';
  const ads = !!(data?.adDays || prev?.adDays) && !(isCategory && market === 'meesho');
  const columns = retailColumns(market, ads);
  const options = columns.filter((c) => data?.categories.some((r) => r.metrics[c.key] != null));
  const chart = options.find((c) => c.key === metric) ?? options[0];
  const before = new Map(prev?.categories.map((r) => [r.key, r.metrics]));
  const empty = data && !data.categories.length && !data.daily.length && !data.adDays;
  return (
    <ViewShell loading={loading} error={error} notes={data?.notes}>
      {data &&
        !loading &&
        !error &&
        (empty ? (
          <p className="py-5 text-sm text-muted">
            No matching reports in this range. Select a period that includes the full export.
          </p>
        ) : isCategory ? (
          <>
            {chart && (
              <Card
                title="Top categories"
                right={
                  <Select
                    label="Metric"
                    options={options.map((c) => ({ label: c.label, value: c.key }))}
                    value={chart.key}
                    allLabel={null}
                    onChange={(v) => setMetric(v as keyof RetailMetrics)}
                  />
                }
              >
                <HBars
                  fmt={format[chart.format]}
                  comparing={!!prev}
                  items={data.categories
                    .filter((r) => r.metrics[chart.key] != null)
                    .sort((a, b) => b.metrics[chart.key]! - a.metrics[chart.key]!)
                    .slice(0, 8)
                    .map((r) => ({
                      label: r.key,
                      value: r.metrics[chart.key]!,
                      prev: before.get(r.key)?.[chart.key],
                    }))}
                />
              </Card>
            )}
            <MetricsTable
              label="Category"
              columns={columns}
              rows={data.categories}
              total={data.total}
              previous={prev?.categories}
              priorTotal={prev?.total}
              select={setDetail}
              selected={detail}
            />
            {data.categories.some((r) => r.key === 'UNMAPPED') && (
              <p className="text-xs text-muted">
                Upload the {retailReports[market].item} mapper to assign products listed under UNMAPPED.
              </p>
            )}
            {detail && data.categories.some((r) => r.key === detail) && (
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">
                  {data.total.units == null && data.total.netUnits != null ? 'Net units' : 'Daily units'} ·{' '}
                  {detail}
                </h3>
                <UnitsView
                  {...props}
                  category={detail}
                  metric={data.total.units == null && data.total.netUnits != null ? 'net_units' : 'units'}
                />
              </section>
            )}
          </>
        ) : (
          <>
            <MetricsTable
              label="Date"
              columns={columns}
              rows={data.daily.map((r) => ({ ...r, key: fmtDateLong(r.key) }))}
              total={data.total}
            />
            {data.states.length > 0 && (
              <>
                <h3 className="text-base font-semibold">Sales by state</h3>
                <MetricsTable
                  label="State"
                  columns={retailColumns(market, false).filter((c) =>
                    ['sales', 'units', 'asp'].includes(c.key)
                  )}
                  rows={data.states}
                  total={data.total}
                />
              </>
            )}
          </>
        ))}
    </ViewShell>
  );
}
