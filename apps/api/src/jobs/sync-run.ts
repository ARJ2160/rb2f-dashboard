/**
 * One-shot sync entrypoint for a Cloud Run Job: sync one brand + marketplace to completion, then exit.
 * Inputs come from env (how the Job passes them) or argv: SYNC_BRAND, SYNC_MARKETPLACE, SYNC_FORCE,
 * SYNC_STARTED_BY. It reuses the normal pipeline (advisory lock, parse pool, replace-by-date) and writes
 * progress to the sync_jobs table, so the API and UI poll it like any other sync.
 *
 *   bun src/jobs/sync-run.ts <brand> [marketplace] [force]
 */
import { sqlClient } from '../db/client';
import { startSync } from '#api/connectors/gcs/gcs-sync.service';
import { MARKETPLACES, type Marketplace } from '@dash/shared';
import { log } from '../lib/logger';

const brand = (process.env.SYNC_BRAND ?? process.argv[2] ?? '').trim();
const marketplace = (process.env.SYNC_MARKETPLACE ?? process.argv[3] ?? 'amazon').trim() as Marketplace;
const force = ['1', 'true', 'yes'].includes((process.env.SYNC_FORCE ?? process.argv[4] ?? '').toLowerCase());
const startedBy = (process.env.SYNC_STARTED_BY ?? 'job').trim();

async function main(): Promise<number> {
  if (!brand) {
    log.error('sync-run: a brand is required (SYNC_BRAND or argv[2])');
    return 2;
  }
  if (!MARKETPLACES.includes(marketplace)) {
    log.error(`sync-run: unknown marketplace "${marketplace}"`);
    return 2;
  }
  try {
    const job = await startSync(brand, force, marketplace, startedBy, true, process.env.SYNC_JOB_ID);
    log.info('sync-run finished', {
      brand,
      marketplace,
      force,
      state: job.state,
      files: job.filesTotal,
      stored: job.stored,
      failed: job.failed,
    });
    return job.state === 'error' ? 1 : 0;
  } catch (err) {
    log.error('sync-run failed', { err, brand, marketplace });
    return 1;
  }
}

const code = await main();
await sqlClient.end({ timeout: 5 }).catch(() => {});
process.exit(code);
