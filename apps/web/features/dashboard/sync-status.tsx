'use client';

import { useEffect, useState } from 'react';
import type { GcsBrand, GcsFileEntry, GcsFileResult, Marketplace } from '@dash/shared';
import { REPORT_TYPES } from '@dash/shared';
import { ErrorBox } from '@/components/notes';
import { getGcsFiles } from '@/features/ingestion/api';
import { fmtDateLong } from '@/lib/format';
import { FK_REPORT_LABEL } from '@dash/shared/flipkart';
import { MY_REPORT_LABEL } from '@dash/shared/myntra';
import { NK_REPORT_LABEL } from '@dash/shared/nykaa';
import { ME_REPORT_LABEL } from '@dash/shared/meesho';
import { FC_REPORT_LABEL } from '@dash/shared/firstcry';
import { BK_REPORT_LABEL } from '@dash/shared/blinkit';

const STATUS_STYLE: Record<string, string> = {
  stored: 'badge-success',
  unchanged: 'badge-primary',
  skipped: 'badge-ghost',
  error: 'badge-error',
};

const retailLabels: Record<string, string> = {
  ...FK_REPORT_LABEL,
  ...MY_REPORT_LABEL,
  ...NK_REPORT_LABEL,
  ...ME_REPORT_LABEL,
  ...FC_REPORT_LABEL,
};
const reportLabel = (t: string) =>
  REPORT_TYPES[t as keyof typeof REPORT_TYPES]?.label ??
  BK_REPORT_LABEL[t as keyof typeof BK_REPORT_LABEL] ??
  retailLabels[t] ??
  t;

export function fmtWhen(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function range(from?: string | null, to?: string | null) {
  if (!from) return '—';
  return `${fmtDateLong(from)}${to && to !== from ? ` – ${fmtDateLong(to)}` : ''}`;
}

export function SyncStatus({ brand }: { brand: GcsBrand }) {
  const job = brand.job;
  if (!job) {
    const synced = !!brand.lastSyncedAt;
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${synced ? 'bg-good/10 text-good' : 'bg-black/[0.05] text-muted'}`}
      >
        <span className={`size-1.5 rounded-full ${synced ? 'bg-good' : 'bg-muted'}`} aria-hidden />
        {synced ? 'Synced' : 'Not synced yet'}
        {synced && <span className="text-ink/70">· {fmtWhen(brand.lastSyncedAt)}</span>}
        {brand.filesSynced > 0 && (
          <span className="text-ink/70">
            · {brand.filesSynced} file{brand.filesSynced === 1 ? '' : 's'}
          </span>
        )}
      </span>
    );
  }
  if (job.state === 'running') {
    const pct = job.filesTotal ? Math.round((job.filesDone / job.filesTotal) * 100) : 0;
    return (
      <div className="space-y-1">
        <div className="h-1.5 overflow-hidden rounded bg-canvas">
          <div
            className="h-full bg-accent transition-all"
            style={{ width: `${job.filesTotal ? pct : 5}%` }}
          />
        </div>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span className="relative flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-50" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>
          Syncing · {job.filesTotal ? `${job.filesDone} / ${job.filesTotal} files` : 'listing files…'}
          {job.current && <span className="font-mono"> · {job.current}</span>}
          {job.startedBy?.includes('@') && <> · started by {job.startedBy}</>}
        </p>
      </div>
    );
  }
  if (job.state === 'error') {
    return <ErrorBox message={`Sync failed: ${job.message ?? 'unknown error'}`} />;
  }
  return (
    <div className="space-y-1 text-xs">
      <p className="text-muted">
        Synced {fmtWhen(job.finishedAt)}
        {job.force && ' (re-ingested all)'} · {job.filesTotal} file{job.filesTotal === 1 ? '' : 's'}:{' '}
        <span className="text-good">{job.stored} stored</span> · {job.unchanged} unchanged · {job.skipped}{' '}
        skipped
        {job.failed > 0 && <span className="text-bad"> · {job.failed} failed</span>}
      </p>
      {job.message && <p className="text-warn">{job.message}</p>}
    </div>
  );
}

export function FilesTable({
  brand,
  version,
  marketplace,
  job,
}: {
  brand: string;
  version: number;
  marketplace: Marketplace;
  job: GcsFileResult[] | null;
}) {
  const [rows, setRows] = useState<GcsFileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getGcsFiles(brand, marketplace)
      .then((r) => alive && setRows(r))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [brand, version, marketplace]);

  if (error) return <ErrorBox message={error} />;
  if (!rows) return <p className="text-xs text-muted">Loading…</p>;
  const lastRun = new Map((job ?? []).map((r) => [r.file, r.status]));

  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="table table-sm">
        <thead className="bg-base-200 text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">File</th>
            <th className="px-3 py-2 font-medium">Detected as</th>
            <th className="px-3 py-2 font-medium">Dates stored</th>
            <th className="px-3 py-2 text-right font-medium">Rows</th>
            <th className="px-3 py-2 font-medium">Updated in GCS</th>
            <th className="px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const status = lastRun.get(r.file) === 'unchanged' ? 'unchanged' : r.status;
            return (
              <tr key={r.objectName} className="align-top hover:bg-base-200">
                <td className="px-3 py-2">
                  <div className="font-mono text-xs">{r.file}</div>
                  {r.message && <div className="mt-0.5 max-w-xl text-xs text-muted">{r.message}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  {r.reportTypes.length ? r.reportTypes.map(reportLabel).join(', ') : '—'}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{range(r.dateFrom, r.dateTo)}</td>
                <td className="num px-3 py-2 text-right text-xs">{r.rowsStored || '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">{fmtWhen(r.updated)}</td>
                <td className="px-3 py-2">
                  <span className={`badge badge-sm badge-soft ${STATUS_STYLE[status] ?? ''}`}>{status}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
