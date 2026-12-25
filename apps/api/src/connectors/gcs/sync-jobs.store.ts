import type { GcsFileResult, GcsSyncJob } from '@dash/shared';
import { and, desc, eq } from 'drizzle-orm';

import { db } from '#api/db/client';
import { syncJobs } from '#api/db/schema';
import type { Marketplace } from './paths';

/**
 * Persistence for sync jobs. The worker — in-process in dev, an isolated Cloud Run Job in prod — writes
 * its progress to the `sync_jobs` table; the API and the UI read it, so a job's state is visible across
 * processes and survives an instance restart. Replaces the API's in-memory registry as the source of truth.
 */

type Row = typeof syncJobs.$inferSelect;

/** DB row → the wire shape the dashboard already consumes (ISO strings for timestamps). */
export function rowToJob(r: Row): GcsSyncJob {
  return {
    brand: r.brand,
    marketplace: r.marketplace as GcsSyncJob['marketplace'],
    profileId: r.profileId,
    state: r.state as GcsSyncJob['state'],
    startedBy: r.startedBy ?? undefined,
    force: r.force,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    filesTotal: r.filesTotal,
    filesDone: r.filesDone,
    current: r.current,
    stored: r.stored,
    skipped: r.skipped,
    unchanged: r.unchanged,
    failed: r.failed,
    message: r.message,
    results: r.results,
  };
}

export interface NewSyncJob {
  brand: string;
  marketplace: Marketplace;
  profileId: string;
  force: boolean;
  startedBy: string;
}

/** Insert a fresh running job; returns its id. */
export async function createSyncJob(j: NewSyncJob): Promise<string> {
  const [row] = await db
    .insert(syncJobs)
    .values({
      brand: j.brand,
      marketplace: j.marketplace,
      profileId: j.profileId,
      force: j.force,
      startedBy: j.startedBy,
      state: 'running',
    })
    .returning({ id: syncJobs.id });
  return row!.id;
}

/** Progress fields a worker writes as it goes; `heartbeatAt` is always bumped so a dead job reads as stale. */
export type SyncJobPatch = Partial<
  Pick<
    Row,
    | 'state'
    | 'filesTotal'
    | 'filesDone'
    | 'current'
    | 'stored'
    | 'skipped'
    | 'unchanged'
    | 'failed'
    | 'message'
    | 'finishedAt'
    | 'results'
  >
>;

export async function patchSyncJob(id: string, patch: SyncJobPatch): Promise<void> {
  await db
    .update(syncJobs)
    .set({ ...patch, heartbeatAt: new Date() })
    .where(eq(syncJobs.id, id));
}

/** The most recent job for a brand + marketplace (running or finished), or null. */
export async function latestSyncJob(brand: string, marketplace: Marketplace): Promise<GcsSyncJob | null> {
  const [row] = await db
    .select()
    .from(syncJobs)
    .where(and(eq(syncJobs.brand, brand), eq(syncJobs.marketplace, marketplace)))
    .orderBy(desc(syncJobs.startedAt))
    .limit(1);
  return row ? rowToJob(row) : null;
}

/** A still-running job for a brand + marketplace whose heartbeat is fresh, or null. Used to dedupe. */
export async function runningSyncJob(
  brand: string,
  marketplace: Marketplace,
  staleMs = 120_000
): Promise<GcsSyncJob | null> {
  const [row] = await db
    .select()
    .from(syncJobs)
    .where(
      and(eq(syncJobs.brand, brand), eq(syncJobs.marketplace, marketplace), eq(syncJobs.state, 'running'))
    )
    .orderBy(desc(syncJobs.startedAt))
    .limit(1);
  if (!row) return null;
  if (Date.now() - row.heartbeatAt.getTime() > staleMs) return null;
  return rowToJob(row);
}
