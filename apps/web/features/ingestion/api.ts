import type {
  GcsBrandsResponse,
  GcsCreateBrandResponse,
  GcsDeleteBrandResponse,
  GcsFileEntry,
  GcsSyncJob,
} from '@dash/shared';
import { packBySize } from '@dash/shared';
import type { ReportType } from '@dash/shared/report-catalog';
export type { ReportType } from '@dash/shared/report-catalog';
import { API_URL, json, qs } from '@/lib/http';

import type { Marketplace } from '@dash/shared';
export type { Marketplace } from '@dash/shared';

export async function getGcsBrands(
  refresh = false,
  marketplace: Marketplace = 'amazon'
): Promise<GcsBrandsResponse> {
  return json(
    await fetch(`${API_URL}/api/gcs/brands?${qs({ refresh: refresh ? '1' : undefined, marketplace })}`, {
      cache: 'no-store',
    })
  );
}

/** Create an (empty) brand folder in the warehouse bucket so it appears in the picker. */
export async function createGcsBrand(brand: string): Promise<GcsCreateBrandResponse> {
  return json(
    await fetch(`${API_URL}/api/gcs/brands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brand }),
    })
  );
}

/** Delete a brand: remove its folder + all files from GCS and its stored data. */
export async function deleteGcsBrand(brand: string): Promise<GcsDeleteBrandResponse> {
  return json(await fetch(`${API_URL}/api/gcs/brands/${encodeURIComponent(brand)}`, { method: 'DELETE' }));
}

export async function startGcsSync(
  brand: string,
  force = false,
  marketplace: Marketplace = 'amazon'
): Promise<GcsSyncJob> {
  return json(
    await fetch(`${API_URL}/api/gcs/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brand, force, marketplace }),
    })
  );
}

export async function getGcsFiles(
  brand: string,
  marketplace: Marketplace = 'amazon'
): Promise<GcsFileEntry[]> {
  return json(await fetch(`${API_URL}/api/gcs/files?${qs({ brand, marketplace })}`, { cache: 'no-store' }));
}

// ── GCS ingest (upload → warehouse) ───────────────────────────────────────────

export interface IngestFileResult {
  filename: string;
  objectName: string;
  size: number;
  status: 'uploaded' | 'date_conflict' | 'error';
  message?: string;
}

export interface IngestResponse {
  files: IngestFileResult[];
  sync: { jobId: string; brand: string } | null;
}

export async function getGcsReportTypes(marketplace?: Marketplace): Promise<ReportType[]> {
  return json(
    await fetch(`${API_URL}/api/gcs/report-types${marketplace ? `?marketplace=${marketplace}` : ''}`, {
      cache: 'no-store',
    })
  );
}

export async function gcsIngest(
  brand: string,
  marketplace: Marketplace,
  reportType: string,
  files: File[]
): Promise<IngestResponse> {
  const fd = new FormData();
  fd.set('brand', brand);
  fd.set('marketplace', marketplace);
  fd.set('reportType', reportType);
  for (const f of files) fd.append('files', f, f.name);
  return json(await fetch(`${API_URL}/api/gcs/ingest`, { method: 'POST', body: fd }));
}

// ── Bulk ingest (assign → upload a mixed batch) ──────────────────────

export interface FileAssignment {
  filename: string;
  marketplace: Marketplace;
  reportType: string;
}

export interface BulkIngestResponse {
  files: IngestFileResult[];
  sync: GcsSyncJob[];
}

/** Upload a mixed batch of reports in one call, then kick off a sync per marketplace touched. */
export async function gcsIngestBulk(
  brand: string,
  startDate: string,
  endDate: string,
  assignments: FileAssignment[],
  files: File[],
  opts: { sync?: boolean; allowDuplicateDates?: boolean } = {}
): Promise<BulkIngestResponse> {
  const fd = new FormData();
  fd.set('brand', brand);
  fd.set('startDate', startDate);
  fd.set('endDate', endDate);
  fd.set('assignments', JSON.stringify(assignments));
  // Suppress the server-side sync so the chunked orchestrator can run one sync
  // after every chunk has uploaded (see gcsIngestChunked).
  if (opts.sync === false) fd.set('sync', 'false');
  if (opts.allowDuplicateDates) fd.set('allowDuplicateDates', 'true');
  for (const f of files) fd.append('files', f, f.name);
  return json(await fetch(`${API_URL}/api/gcs/ingest-bulk`, { method: 'POST', body: fd }));
}

/**
 * Upload a batch like {@link gcsIngestBulk}, but split across several requests so
 * no single POST approaches Cloud Run's 32 MiB request-body cap — which rejects
 * the whole upload with a bare 413 before it reaches the API, regardless of how
 * small any one file is. Files are packed greedily into chunks under
 * `maxBytesPerChunk`; each chunk is uploaded with its own sync suppressed; then
 * one sync per marketplace is started after the chunks finish. A chunk that fails
 * as a whole is reported as per-file errors so the rest of the batch still lands.
 */
export async function gcsIngestChunked(
  brand: string,
  startDate: string,
  endDate: string,
  assignments: FileAssignment[],
  files: File[],
  opts: { maxBytesPerChunk?: number; confirmDateConflicts?: (files: IngestFileResult[]) => boolean } = {}
): Promise<BulkIngestResponse> {
  const byName = new Map(assignments.map((a) => [a.filename, a]));

  // Split into chunks that stay under the byte budget so no single POST nears
  // Cloud Run's 32 MiB cap. A lone file over the budget still goes in a chunk by
  // itself (best effort — a file over ~31 MiB cannot pass Cloud Run regardless).
  // Each Flipkart ad file is a separate summary. Upload it independently,
  // then request a single sync so the per-market cooldown cannot skip files.
  const summaries = new Set(['campaign', 'consolidated_fsn', 'placement', 'search_term', 'keyword']);
  const separate = (file: File) => {
    const a = byName.get(file.name);
    return a?.marketplace === 'flipkart' && summaries.has(a.reportType);
  };
  const chunks = [
    ...packBySize(
      files.filter((f) => !separate(f)),
      opts.maxBytesPerChunk ?? 20 * 1024 * 1024
    ),
    ...files.filter(separate).map((f) => [f]),
  ];

  const touched = new Set<Marketplace>();
  const allResults: IngestFileResult[] = [];
  for (const chunk of chunks) {
    const chunkAssignments = chunk.map((f) => byName.get(f.name)).filter((a): a is FileAssignment => !!a);
    try {
      let res = await gcsIngestBulk(brand, startDate, endDate, chunkAssignments, chunk, { sync: false });
      const conflicts = res.files.filter((f) => f.status === 'date_conflict');
      if (conflicts.length && opts.confirmDateConflicts?.(conflicts)) {
        res = await gcsIngestBulk(brand, startDate, endDate, chunkAssignments, chunk, {
          sync: false,
          allowDuplicateDates: true,
        });
      }
      allResults.push(...res.files);
      if (res.files.some((f) => f.status === 'uploaded')) {
        for (const a of chunkAssignments) touched.add(a.marketplace);
      }
    } catch (e) {
      // Whole-chunk failure (network, unexpected status) — mark each file in the
      // chunk as an error and keep going so the remaining chunks still upload.
      const message = e instanceof Error ? e.message : 'Upload failed.';
      for (const f of chunk) {
        allResults.push({ filename: f.name, objectName: f.name, size: f.size, status: 'error', message });
      }
    }
  }

  // One sync per marketplace that received a file, once something has uploaded —
  // mirrors the server's bulk behaviour, now driven from the client.
  const syncJobs: GcsSyncJob[] = [];
  if (allResults.some((r) => r.status === 'uploaded')) {
    for (const m of touched) {
      try {
        syncJobs.push(await startGcsSync(brand, false, m));
      } catch {
        // cooldown / concurrent job — non-fatal for the upload
      }
    }
  }

  return { files: allResults, sync: syncJobs };
}
