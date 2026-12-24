'use client';

import {
  retailReports,
  type RetailCoverage,
  type RetailMarket,
  type RetailPeriod,
  type RetailView,
  type SummaryResponse,
  type SummaryCompareResponse,
} from '@dash/shared';
import { useMemo, useState } from 'react';
import { DateRangePicker } from '@/components/date-picker';
import { ErrorBox } from '@/components/notes';
import {
  DashboardShell,
  FieldSelect,
  PeriodPicker,
  SideCard,
  presetRange,
  type ShellTab,
} from '@/components/shell/dashboard-shell';
import { previousRange, useLoad } from '@/components/shell/use-load';
import { SummaryView } from '@/features/amazon/views/summary-view';
import { marketplaceReport } from '@/features/retail/api';
import { fmtDateLong } from '@/lib/format';
import { SalesView, UnitsView } from './sales';
import { AdsView } from './ads';

export function tabsFor(market: RetailMarket): ShellTab<RetailView>[] {
  const r = retailReports[market];
  const tabs: ShellTab<RetailView>[] = [
    {
      id: 'summary',
      label: 'Account Overview',
      hint: 'Month to date and last 7 days compared with the previous periods',
      icon: 'mom',
      group: 'Performance',
    },
    {
      id: 'dsr',
      label: 'DSR',
      hint:
        market === 'flipkart'
          ? 'Daily gross and net sales. Traffic includes paid and organic activity.'
          : 'Daily sales and units from ' + r.sales,
      icon: 'dsr',
      group: 'Performance',
    },
    {
      id: 'dur',
      label: 'DUR',
      hint: 'Daily units and revenue by ' + r.item,
      icon: 'dur',
      group: 'Performance',
    },
    {
      id: 'category',
      label: 'Category',
      hint: 'Select a category to inspect its products by date.',
      icon: 'category',
      group: 'Analysis',
    },
  ];
  if (r.placements)
    tabs.push({
      id: 'placements',
      label: 'Placements',
      hint: r.placements + ' report by campaign and placement',
      icon: 'placement',
      group: 'Analysis',
    });
  if (r.search)
    tabs.push({
      id: 'search',
      label: 'Search Terms',
      hint:
        market === 'firstcry'
          ? 'Keywords from the Performance Keyword report'
          : 'Customer queries from the ' + r.search + ' report',
      icon: 'search',
      group: 'Keywords',
    });
  return tabs;
}

const label = (p: RetailPeriod) => {
  if (p.from === p.to) return fmtDateLong(p.from);
  if (p.from.slice(0, 7) === p.to.slice(0, 7)) return p.from.slice(8) + '–' + fmtDateLong(p.to);
  return fmtDateLong(p.from).slice(0, 6) + ' – ' + fmtDateLong(p.to);
};
type Props = { market: RetailMarket; profileId: string; brand: string; lastSync: string; running: boolean };

export function RetailDashboard({ market, profileId, brand, lastSync, running }: Props) {
  const [tab, setTab] = useState<RetailView>('summary');
  const [custom, setCustom] = useState<RetailPeriod | null>(null);
  const [compare, setCompare] = useState<RetailPeriod | null>(null);
  const [category, setCategory] = useState('');
  const [selectedMetric, setMetric] = useState('');
  const { data: meta, error } = useLoad(
    () => marketplaceReport<RetailCoverage>(market, 'dashboard/coverage', profileId),
    [market, profileId]
  );
  const summary = useMemo(
    () => ({
      load: (id: string, query: Record<string, string | undefined>) =>
        marketplaceReport<SummaryResponse>(market, 'dashboard/overview', id, query),
      compareLoad: (id: string, query: Record<string, string | undefined>) =>
        marketplaceReport<SummaryCompareResponse>(market, 'dashboard/compare', id, query),
    }),
    [market]
  );
  const latest = meta?.latest;
  const windows = [
    ...new Map(
      [...(meta?.summaries ?? []), ...(meta?.periods ?? [])].map((p) => [p.from + p.to, p])
    ).values(),
  ];
  const mtd = latest ? presetRange('mtd', latest) : null;
  // A summary can span month-end. Start with its actual dates if the
  // default month-to-date range would hide all available summaries.
  const recent = windows.find((p) => p.to === latest);
  const crossMonth = mtd && recent && recent.from < mtd.from && !windows.some((p) => p.from >= mtd.from);
  const range = custom ?? (crossMonth && tab !== 'dur' ? recent : mtd);
  const byItem = tab === 'dsr' || tab === 'dur';
  const comparing = !byItem && tab !== 'summary';
  const net = market === 'flipkart' || market === 'meesho';
  const metric = selectedMetric || (net && meta?.sales && !meta.hasGross ? 'net_units' : 'units');
  const report = retailReports[market];
  const rangeProps = range && { market, profileId, ...range, compare: comparing ? compare : null };
  const toolbar = range && latest && tab !== 'summary' && (
    <>
      <PeriodPicker value={range} latest={latest} onChange={setCustom} />
      {windows.length > 0 && tab !== 'dur' && market !== 'meesho' && (
        <FieldSelect
          label="Export"
          value={windows.find((p) => p.from === range.from && p.to === range.to) ? range.from + range.to : ''}
          allLabel="Choose dates"
          options={windows.map((p) => ({ value: p.from + p.to, label: label(p) }))}
          onChange={(v) => setCustom(windows.find((p) => p.from + p.to === v) ?? null)}
        />
      )}
      {byItem && (
        <FieldSelect
          label="Category"
          options={[...(meta?.categories ?? []), 'UNMAPPED']}
          value={category}
          allLabel="All"
          onChange={setCategory}
        />
      )}
      {tab === 'dur' && (
        <FieldSelect
          label="Metric"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'units', label: net ? 'Gross units' : 'Units sold' },
            { value: 'rev', label: 'Revenue' },
            ...(net ? [{ value: 'net_units', label: 'Net units' }] : []),
          ]}
        />
      )}
      {comparing && (
        <>
          <label className="field cursor-pointer">
            <input
              type="checkbox"
              className="checkbox checkbox-xs checkbox-primary"
              checked={!!compare}
              onChange={() => setCompare(compare ? null : previousRange(range))}
            />
            Compare
          </label>
          {compare && (
            <>
              <DateRangePicker value={compare} onChange={setCompare} />
              <button
                className="btn btn-link btn-xs text-muted"
                onClick={() => setCompare(previousRange(range))}
              >
                Previous period
              </button>
            </>
          )}
        </>
      )}
    </>
  );
  return (
    <DashboardShell<RetailView>
      marketplace={market}
      title={brand}
      subtitle={running ? 'Syncing…' : 'Last synced ' + lastSync}
      tabs={tabsFor(market)}
      tab={tab}
      onTab={setTab}
      toolbar={toolbar}
      sideCard={
        meta &&
        latest && (
          <SideCard title="Data coverage">
            {meta.sales && (
              <div>
                Daily reports
                <br />
                {label(meta.sales)}
              </div>
            )}
            {meta.summaries.length > 0 && <div>{meta.summaries.length} state sales periods</div>}
            {market !== 'meesho' && <div>{meta.periods.length} ad export periods</div>}
          </SideCard>
        )
      }
    >
      {error ? (
        <ErrorBox message={error} />
      ) : !meta ? (
        <span role="status">Loading reports…</span>
      ) : !rangeProps ? (
        <p className="rounded-xl bg-side px-4 py-5 text-sm">
          {running ? (
            'Sync in progress. Reports will appear here when it finishes.'
          ) : (
            <>
              No reports for {brand} yet.{' '}
              <a href="/ingest" className="font-medium text-brand underline">
                Upload {report.sales}
              </a>{' '}
              and sync this brand.
            </>
          )}
        </p>
      ) : (
        <>
          {tab === 'summary' && <SummaryView profileId={profileId} {...summary} />}
          {tab === 'dur' && <UnitsView {...rangeProps} category={category} metric={metric} />}
          {(tab === 'dsr' || tab === 'category') && (
            <SalesView key={tab} {...rangeProps} view={tab} category={byItem ? category : ''} />
          )}
          {(tab === 'placements' || tab === 'search') && <AdsView key={tab} {...rangeProps} view={tab} />}
        </>
      )}
    </DashboardShell>
  );
}
