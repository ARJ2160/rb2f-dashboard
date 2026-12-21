import type {
  FileUploadResult,
  GcsBrand,
  GcsBrandsResponse,
  GcsFileEntry,
  GcsFileResult,
  GcsSyncJob,
} from '@dash/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { env } from '../config/env';
import { db, sqlClient } from '../db/client';
import { gcsObjects } from '../db/schema';
import { ingestSlots } from '../lib/ingest-slots';
import { Cooldowns, formatWait } from '../lib/limits';
import { log } from '../lib/logger';
import { markDimsStale, rebuildCampaignDims } from '../reports/dims';
import { ingestBlinkitFile } from '../blinkit/ingestion/ingest';
import { ingestInstamartFile } from '../instamart/ingest';
import { ingestZeptoFile, refreshZeptoSkuNames } from '../zepto/ingest';
import { ingestFlipkartFile } from '../flipkart/ingest';
import { ingestMyntraFile } from '../myntra/ingest';
import { ingestNykaaFile } from '../nykaa/ingest';
import { ingestFirstcryFile } from '../firstcry/ingest';
import { ingestMeeshoFile } from '../meesho/ingest';
import { GcsClient, GcsError, type GcsObject } from './gcs-client';
import { deleteBrandFiles } from './gcs-ingest';
import { ingestWarehouseFile } from './warehouse-ingest';
import { createSyncJob, latestSyncJob, patchSyncJob, runningSyncJob } from './sync-jobs.store';
import { dispatchSyncJob } from './sync-dispatch';
import {
  brandFoldersFromPrefixes,
  ingestableObjects,
  blinkitSyncOrder,
  marketplaceFolder,
  marketplacePrefix,
  relativeName,
  syncOrder,
  MARKETPLACES,
  type BrandFolder,
  type Marketplace,
} from './paths';

/**
 * GCS warehouse → dashboard sync.
 *
 * For a brand, every .csv/.xlsx under `<brand>/<marketplace>/` is downloaded
 * and run through the SAME pipeline as a manual upload (detect → parse →
 * replace-by-date store) into the brand's own profile `gcs_<brand>`. Objects
 * whose GCS generation hasn't changed since the last sync are skipped.
 *
 * Two marketplaces share this flow:
 *   amazon  → `<brand>/amazon/`  (GCS_MARKETPLACE_FOLDER) → Amazon tables / reports
 *   blinkit → `<brand>/blinkit/` (GCS_BLINKIT_FOLDER)     → bk_* tables / Blinkit reports
 * Both keep their ledger rows in gcs_objects (object names include the folder).
 *
 * The bucket is only ever read.
 *
 * Guard rails (a sync downloads and parses every new file of a brand):
 *   - one job per brand + marketplace — clicking Sync again joins the running job;
 *   - at most SYNC_MAX_CONCURRENT syncs at once across all brands;
 *   - after a sync finishes, "Sync now" for that brand waits SYNC_COOLDOWN_SEC and
 *     "Re-ingest all" waits REINGEST_COOLDOWN_MIN;
 *   - every file parse shares the ingest slots with manual uploads;
 *   - a Postgres advisory lock per brand + marketplace, so two API instances (old and new revision
 *     overlap for a moment on every deploy) never sync the same brand at once.
 */

let client: GcsClient | null = null;


export function gcsConfigError(): string | null {
  // On Cloud Run the API authenticates as its own service account; locally a JSON key is needed.
  if (env.gcsCredentialsFile || env.onCloudRun) return null;
  return 'GCS is not configured: set GCS_CREDENTIALS_FILE in apps/api/.env to the path of a service-account JSON key, then restart the API.';
}

function gcs(): GcsClient {
  const err = gcsConfigError();
  if (err) throw new GcsError(err);
  client ??= env.gcsCredentialsFile
    ? GcsClient.fromKeyFile(env.GCS_BUCKET, env.gcsCredentialsFile)
    : GcsClient.fromMetadataServer(env.GCS_BUCKET);
  return client;
}

/** A sync that may not start right now (cooldown or too many running) — the router answers 429. */
export class SyncRefusedError extends GcsError {
  constructor(
    message: string,
    readonly retryAfterMs: number
  ) {
    super(message, 429);
  }
}

// ── Brand folders (cached briefly — the UI polls while a sync runs) ──

let brandCache: { at: number; brands: BrandFolder[] } | null = null;

export async function listBrandFolders(refresh = false): Promise<BrandFolder[]> {
  if (!refresh && brandCache && Date.now() - brandCache.at < 60_000) return brandCache.brands;
  const brands = brandFoldersFromPrefixes(await gcs().listPrefixes(''));
  brandCache = { at: Date.now(), brands };
  return brands;
}

/** Drop the cached brand-folder list so a newly created brand shows up at once. */
export function invalidateBrandCache(): void {
  brandCache = null;
}

async function findBrand(brand: string): Promise<BrandFolder> {
  const hit =
    (await listBrandFolders()).find((b) => b.brand === brand) ??
    (await listBrandFolders(true)).find((b) => b.brand === brand);
  if (!hit) throw new GcsError(`No brand folder "${brand}" in gs://${env.GCS_BUCKET}.`, 404);
  return hit;
}

/** Remove every row stored under a warehouse profile across all marketplace tables. */
async function purgeProfileData(profileId: string): Promise<void> {
  const tables = await sqlClient<{ table_name: string }[]>`
    select table_name
    from information_schema.columns
    where table_schema = 'public' and column_name = 'profile_id'
  `;
  await sqlClient.begin(async (sql) => {
    for (const { table_name } of tables) {
      await sql`delete from ${sql(table_name)} where profile_id = ${profileId}`;
    }
  });
}

/**
 * Delete a brand: remove every object under its bucket folder and every row
 * stored under its profile `gcs_<brand>`, so the brand disappears from the
 * picker. Throws GcsError(404) when the brand folder does not exist.
 */
export async function deleteBrand(
  brand: string
): Promise<{ brand: string; folder: string; profileId: string; filesDeleted: number }> {
  const folder = await findBrand(brand);
  const filesDeleted = await deleteBrandFiles(folder.folder);
  invalidateBrandCache();
  await purgeProfileData(folder.profileId);
  return { brand: folder.brand, folder: folder.folder, profileId: folder.profileId, filesDeleted };
}

// ── Jobs (in memory; the ledger table is the durable record) ──

const jobs = new Map<string, GcsSyncJob>();

/** DB row id for each in-memory job, so its progress is mirrored to the sync_jobs table the UI polls. */
const persistedId = new WeakMap<GcsSyncJob, string>();

/** Best-effort snapshot of the in-memory job to its sync_jobs row (never throws). */
async function persistJob(job: GcsSyncJob): Promise<void> {
  const id = persistedId.get(job);
  if (!id) return;
  try {
    await patchSyncJob(id, {
      state: job.state,
      filesTotal: job.filesTotal,
      filesDone: job.filesDone,
      current: job.current,
      stored: job.stored,
      skipped: job.skipped,
      unchanged: job.unchanged,
      failed: job.failed,
      message: job.message,
      finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
      results: job.results,
    });
  } catch (err) {
    log.warn('could not persist sync-job progress', { err, brand: job.brand });
  }
}
const jobKey = (m: Marketplace, brand: string) => `${m}:${brand}`;
const syncCooldown = new Cooldowns();
const reingestCooldown = new Cooldowns();
const runningJobs = () => [...jobs.values()].filter((j) => j.state === 'running');
let stopping = false;

/** Called on shutdown: running syncs stop after the file they are on (the next sync resumes from the ledger). */
export function stopSyncs(): void {
  stopping = true;
}

export async function getBrands(
  refresh = false,
  marketplace: Marketplace = 'amazon'
): Promise<GcsBrandsResponse> {
  const mFolder = marketplaceFolder(marketplace);
  const base = { bucket: env.GCS_BUCKET, marketplace: mFolder };
  const cfgErr = gcsConfigError();
  if (cfgErr) return { ...base, configured: false, brands: [], error: cfgErr };

  let folders: BrandFolder[];
  try {
    folders = await listBrandFolders(refresh);
  } catch (err) {
    log.error('Listing brand folders failed', { err });
    return {
      ...base,
      configured: true,
      brands: [],
      error: err instanceof GcsError ? err.message : 'Could not list brands from the warehouse right now.',
    };
  }

  const stats = await db
    .select({
      profileId: gcsObjects.profileId,
      lastSyncedAt: sql<string | null>`max(${gcsObjects.syncedAt})`,
      files: sql<number>`count(*)::int`,
    })
    .from(gcsObjects)
    // object names are `<brand folder>/<marketplace folder>/…` — count only this marketplace
    .where(sql`split_part(${gcsObjects.objectName}, '/', 2) = ${mFolder}`)
    .groupBy(gcsObjects.profileId);
  const byProfile = new Map(stats.map((s) => [s.profileId, s]));

  const brands: GcsBrand[] = await Promise.all(
    folders.map(async (f) => {
      const s = byProfile.get(f.profileId);
      const key = jobKey(marketplace, f.brand);
      return {
        ...f,
        lastSyncedAt: s?.lastSyncedAt ? new Date(s.lastSyncedAt).toISOString() : null,
        filesSynced: s?.files ?? 0,
        // Prefer the persisted job (a sync may run in the isolated Cloud Run Job, a different process);
        // fall back to this instance's in-memory job for the brief window before its first write.
        job: (await latestSyncJob(f.brand, marketplace)) ?? jobs.get(key) ?? null,
        syncAvailableAt: syncCooldown.availableAt(key),
        reingestAvailableAt: reingestCooldown.availableAt(key),
      };
    })
  );
  return {
    ...base,
    configured: true,
    brands,
    limits: { syncCooldownSec: env.SYNC_COOLDOWN_SEC, reingestCooldownMin: env.REINGEST_COOLDOWN_MIN },
  };
}

/**
 * Start a sync in the background; returns the running job (an already-running one is returned as-is).
 * Throws SyncRefusedError while the brand is cooling down or too many syncs are running.
 */
export async function startSync(
  brand: string,
  force = false,
  marketplace: Marketplace = 'amazon',
  startedBy = 'system',
  awaitCompletion = false,
  /** Set only by the dispatched Cloud Run Job: the pre-created sync_jobs row it should write to. */
  existingJobId?: string
): Promise<GcsSyncJob> {
  const key = jobKey(marketplace, brand);

  // The assigned job runner skips the gate — the API already deduped and cooled down at dispatch.
  if (!existingJobId) {
    const running = (await runningSyncJob(brand, marketplace)) ?? jobs.get(key);
    if (running?.state === 'running') return running;

    // Re-ingest is the heavier action: it waits for both cooldowns.
    const wait = force
      ? Math.max(reingestCooldown.remainingMs(key), syncCooldown.remainingMs(key))
      : syncCooldown.remainingMs(key);
    if (wait > 0) {
      throw new SyncRefusedError(
        force
          ? `"Re-ingest all" ran for ${brand} recently — it is available again in ${formatWait(wait)}.`
          : `${brand} was just synced — you can sync it again in ${formatWait(wait)}.`,
        wait
      );
    }
    refuseIfBusy();
  }

  const folder = await findBrand(brand);

  if (!existingJobId) {
    // Another request may have started this brand while the folder was looked up.
    const again = (await runningSyncJob(brand, marketplace)) ?? jobs.get(key);
    if (again?.state === 'running') return again;
    refuseIfBusy();

    // Production: hand the parse to an isolated Cloud Run Job instead of running it in this request.
    if (env.onCloudRun) {
      const jobId = await createSyncJob({ brand, marketplace, profileId: folder.profileId, force, startedBy });
      try {
        await dispatchSyncJob({ jobId, brand, marketplace, force, startedBy });
      } catch (err) {
        await patchSyncJob(jobId, {
          state: 'error',
          message: 'Could not start the sync worker — try again in a moment.',
          finishedAt: new Date(),
        }).catch(() => {});
        throw err instanceof GcsError ? err : new GcsError('Could not start the sync worker.', 502);
      }
      syncCooldown.start(key, env.SYNC_COOLDOWN_SEC * 1000);
      if (force) reingestCooldown.start(key, env.REINGEST_COOLDOWN_MIN * 60_000);
      return newJob(folder, force, marketplace, startedBy);
    }
  }

  // Dev, or the dispatched job itself: run in this process.
  const job = newJob(folder, force, marketplace, startedBy);
  jobs.set(key, job);
  if (existingJobId) persistedId.set(job, existingJobId);
  if (awaitCompletion) await execute(job, folder, marketplace);
  else void execute(job, folder, marketplace);
  return job;
}

function refuseIfBusy(): void {
  const busy = runningJobs();
  if (busy.length < env.SYNC_MAX_CONCURRENT) return;
  const names = busy.map((j) => j.brand).join(', ');
  throw new SyncRefusedError(
    `${busy.length} sync${busy.length === 1 ? ' is' : 's are'} already running (${names}). Try again when ${busy.length === 1 ? 'it finishes' : 'one finishes'}.`,
    30_000
  );
}

/**
 * Session-level advisory lock on a reserved connection, held for the whole job. Released on finish,
 * and by Postgres itself if the instance dies. Returns null when another instance holds it.
 */
async function lockBrand(key: string): Promise<(() => Promise<void>) | null> {
  const conn = await sqlClient.reserve();
  try {
    const [row] = await conn<
      { ok: boolean }[]
    >`select pg_try_advisory_lock(hashtext(${`gcs-sync:${key}`})) as ok`;
    if (row?.ok) {
      return async () => {
        await conn`select pg_advisory_unlock(hashtext(${`gcs-sync:${key}`}))`.catch(() => {});
        conn.release();
      };
    }
  } catch (err) {
    conn.release();
    throw err;
  }
  conn.release();
  return null;
}

/** Run a job to the end (never throws), log it, and start the brand's cooldowns. */
async function execute(job: GcsSyncJob, folder: BrandFolder, marketplace: Marketplace): Promise<void> {
  const t0 = Date.now();
  const key = jobKey(marketplace, job.brand);
  log.info('GCS sync started', { brand: job.brand, marketplace, force: job.force, user: job.startedBy });
  if (!persistedId.has(job)) {
    try {
      persistedId.set(
        job,
        await createSyncJob({
          brand: job.brand,
          marketplace,
          profileId: job.profileId,
          force: job.force,
          startedBy: job.startedBy ?? 'system',
        })
      );
    } catch (err) {
      log.warn('could not create sync-job row', { err, brand: job.brand });
    }
  }
  let unlock: (() => Promise<void>) | null = null;
  try {
    unlock = await lockBrand(key);
    if (!unlock) {
      throw new Error(
        `Another server instance is syncing ${job.brand} right now (a deploy is probably rolling out). Try again in a few minutes.`
      );
    }
    await runSync(job, folder, marketplace);
  } catch (err) {
    finishWithError(job, err);
  } finally {
    await unlock?.();
    await persistJob(job);
  }
  // Cooldowns start after failures too, so a failing sync can't be re-run in a tight loop.
  syncCooldown.start(key, env.SYNC_COOLDOWN_SEC * 1000);
  if (job.force && job.state === 'done') reingestCooldown.start(key, env.REINGEST_COOLDOWN_MIN * 60_000);
  log.info('GCS sync finished', {
    brand: job.brand,
    marketplace,
    force: job.force,
    user: job.startedBy,
    state: job.state,
    seconds: Math.round((Date.now() - t0) / 1000),
    files: job.filesTotal,
    stored: job.stored,
    unchanged: job.unchanged,
    skipped: job.skipped,
    failed: job.failed,
  });
}

/** Sync every brand and marketplace, one after another (used by the optional interval). */
export async function syncAllBrands(): Promise<void> {
  for (const marketplace of MARKETPLACES) {
    for (const folder of await listBrandFolders(true)) {
      // Wait for a free slot rather than competing with syncs people started.
      while (!stopping && runningJobs().length >= env.SYNC_MAX_CONCURRENT) {
        await new Promise((r) => setTimeout(r, 5000));
      }
      if (stopping) return;
      if (jobs.get(jobKey(marketplace, folder.brand))?.state === 'running') continue;
      const job = newJob(folder, false, marketplace, 'scheduled');
      jobs.set(jobKey(marketplace, folder.brand), job);
      await execute(job, folder, marketplace);
    }
  }
}

function newJob(
  folder: BrandFolder,
  force: boolean,
  marketplace: Marketplace,
  startedBy: string
): GcsSyncJob {
  return {
    brand: folder.brand,
    marketplace,
    profileId: folder.profileId,
    state: 'running',
    startedBy,
    force,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    filesTotal: 0,
    filesDone: 0,
    current: null,
    stored: 0,
    skipped: 0,
    unchanged: 0,
    failed: 0,
    message: null,
    results: [],
  };
}

function finishWithError(job: GcsSyncJob, err: unknown) {
  log.error(`GCS ${job.marketplace ?? 'amazon'} sync of ${job.brand} failed`, { err });
  job.state = 'error';
  job.message = err instanceof Error ? err.message : String(err);
  job.current = null;
  job.finishedAt = new Date().toISOString();
}

async function runSync(
  job: GcsSyncJob,
  folder: BrandFolder,
  marketplace: Marketplace = 'amazon'
): Promise<void> {
  const prefix = marketplacePrefix(folder.folder, marketplaceFolder(marketplace));
  const listed = ingestableObjects(await gcs().listObjects(prefix), prefix);
  // Blinkit and Instamart: mappers first, then ads, then sales (same ranking).
  const objects =
    marketplace === 'blinkit' || marketplace === 'swiggy_instamart'
      ? blinkitSyncOrder(listed, prefix)
      : syncOrder(listed, prefix);
  job.filesTotal = objects.length;
  await persistJob(job);
  if (objects.length === 0) {
    job.message = `No .csv / .xlsx files under gs://${env.GCS_BUCKET}/${prefix}`;
  }

  const ledger = new Map(
    (await db.select().from(gcsObjects).where(eq(gcsObjects.profileId, folder.profileId))).map((r) => [
      r.objectName,
      r,
    ])
  );
  const maxBytes = env.GCS_MAX_FILE_MB * 1024 * 1024;
  let anyStored = false;

  for (const obj of objects) {
    if (stopping)
      throw new Error(
        'The server restarted during the sync. Run Sync again to finish — finished files are kept.'
      );
    const file = relativeName(obj.name, prefix);
    job.current = file;
    const prev = ledger.get(obj.name);
    let result: GcsFileResult;

    // Only files that were stored are skipped when unchanged — skipped / failed ones are retried, so a
    // parser improvement picks them up on the next normal sync.
    if (!job.force && prev && prev.generation === obj.generation && prev.status === 'stored') {
      result = {
        file,
        status: 'unchanged',
        reportTypes: prev.reportTypes?.split(',').filter(Boolean) ?? [],
        rowsStored: prev.rowsStored,
      };
    } else if (obj.size > maxBytes) {
      result = {
        file,
        status: 'skipped',
        reportTypes: [],
        rowsStored: 0,
        message: `Larger than GCS_MAX_FILE_MB (${env.GCS_MAX_FILE_MB} MB).`,
      };
      await record(folder.profileId, obj, result);
    } else {
      result = await ingestObject(folder.profileId, obj, file, marketplace);
      await record(folder.profileId, obj, result);
      if (result.status === 'stored') anyStored = true;
    }

    job.results.push(result);
    job.filesDone++;
    if (result.status === 'stored') job.stored++;
    else if (result.status === 'unchanged') job.unchanged++;
    else if (result.status === 'error') job.failed++;
    else job.skipped++;
    await persistJob(job);
  }

  // Forget ledger entries whose object is gone from the bucket (deleted or renamed), so the file list
  // and its failed/skipped counts reflect what is actually there. Data already stored is untouched.
  const present = new Set(listed.map((o) => o.name));
  const gone = [...ledger.keys()].filter((name) => name.startsWith(prefix) && !present.has(name));
  if (gone.length)
    await db
      .delete(gcsObjects)
      .where(and(eq(gcsObjects.profileId, folder.profileId), inArray(gcsObjects.objectName, gone)));

  job.current = null;
  // A mapper may arrive ahead of the reports containing its IDs. Also retry an interrupted
  // refresh when every source file is already marked stored in the ledger.
  if (marketplace === 'zepto') await refreshZeptoSkuNames(folder.profileId);
  // Campaign filters / Branded-Competitor-Generic classes — rebuilt once per sync, like an upload batch.
  // (Blinkit's mapper-derived dimensions are refreshed by its own ingest.)
  if (anyStored && marketplace === 'amazon') {
    markDimsStale(folder.profileId);
    try {
      await rebuildCampaignDims(folder.profileId);
    } catch (err) {
      log.error('Campaign dims rebuild after GCS sync failed', { err, profileId: folder.profileId });
      job.message = `Data stored, but rebuilding campaign filters failed: ${(err as Error).message}. Reports will retry automatically.`;
    }
  }
  job.state = 'done';
  job.finishedAt = new Date().toISOString();
}

async function ingestObject(
  profileId: string,
  obj: GcsObject,
  file: string,
  marketplace: Marketplace
): Promise<GcsFileResult> {
  let buffer: Buffer;
  try {
    buffer = await gcs().download(obj.name, obj.generation);
  } catch (err) {
    return {
      file,
      status: 'error',
      reportTypes: [],
      rowsStored: 0,
      message: `Download failed: ${(err as Error).message}`,
    };
  }
  const sheets = await ingestSlots.run<SheetResult[]>(
    () =>
      marketplace === 'blinkit'
        ? ingestBlinkitFile(profileId, file, buffer)
        : marketplace === 'swiggy_instamart'
          ? ingestInstamartFile(profileId, file, buffer)
          : marketplace === 'zepto'
            ? ingestZeptoFile(profileId, file, buffer, { deferSkuResolution: true })
            : marketplace === 'flipkart'
              ? ingestFlipkartFile(profileId, file, buffer)
              : marketplace === 'myntra'
                ? ingestMyntraFile(profileId, file, buffer)
                : marketplace === 'nykaa'
                  ? ingestNykaaFile(profileId, file, buffer)
                  : marketplace === 'firstcry'
                    ? ingestFirstcryFile(profileId, file, buffer)
                    : marketplace === 'meesho'
                      ? ingestMeeshoFile(profileId, file, buffer)
                      : ingestWarehouseFile(profileId, file, buffer) // amazon + marketplaces without a dedicated parser yet
  );
  return summarize(file, sheets);
}

/** Per-sheet results (Amazon FileUploadResult or the Blinkit equivalent) → one result per object. */
type SheetResult = Omit<FileUploadResult, 'reportType'> & { reportType?: string | undefined };
export function summarize(file: string, sheets: SheetResult[]): GcsFileResult {
  const stored = sheets.filter((s) => s.status === 'stored');
  const status = sheets.some((s) => s.status === 'error') ? 'error' : stored.length ? 'stored' : 'skipped';
  const froms = stored
    .map((s) => s.from)
    .filter((d): d is string => !!d)
    .sort();
  const tos = stored
    .map((s) => s.to)
    .filter((d): d is string => !!d)
    .sort();
  const messages = sheets.flatMap((s) => [s.message, ...(s.warnings ?? [])]).filter((m): m is string => !!m);
  return {
    file,
    status,
    reportTypes: [...new Set(sheets.map((s) => s.reportType).filter((t): t is NonNullable<typeof t> => !!t))],
    rowsStored: stored.reduce((n, s) => n + (s.rowsStored ?? 0), 0),
    ...(froms.length ? { from: froms[0]! } : {}),
    ...(tos.length ? { to: tos[tos.length - 1]! } : {}),
    ...(messages.length ? { message: [...new Set(messages)].join(' | ') } : {}),
  };
}

async function record(profileId: string, obj: GcsObject, r: GcsFileResult): Promise<void> {
  const values = {
    generation: obj.generation,
    size: obj.size,
    objectUpdated: obj.updated ? new Date(obj.updated) : null,
    status: r.status,
    reportTypes: r.reportTypes.join(',') || null,
    rowsStored: r.rowsStored,
    dateFrom: r.from ?? null,
    dateTo: r.to ?? null,
    message: r.message ?? null,
    syncedAt: new Date(),
  };
  try {
    await db
      .insert(gcsObjects)
      .values({ profileId, objectName: obj.name, ...values })
      .onConflictDoUpdate({ target: [gcsObjects.profileId, gcsObjects.objectName], set: values });
  } catch (err) {
    log.error('Failed to record a GCS object in the ledger', { err, object: obj.name });
  }
}

/** Ledger rows for a brand (what was synced, when, and how it went). */
export async function listSyncedFiles(
  brand: string,
  marketplace: Marketplace = 'amazon'
): Promise<GcsFileEntry[]> {
  const folder = await findBrand(brand);
  const prefix = marketplacePrefix(folder.folder, marketplaceFolder(marketplace));
  const rows = await db
    .select()
    .from(gcsObjects)
    .where(
      and(eq(gcsObjects.profileId, folder.profileId), sql`starts_with(${gcsObjects.objectName}, ${prefix})`)
    )
    .orderBy(gcsObjects.objectName);
  return rows.map((r) => ({
    file: r.objectName.startsWith(prefix) ? relativeName(r.objectName, prefix) : r.objectName,
    objectName: r.objectName,
    generation: r.generation,
    size: r.size,
    updated: r.objectUpdated?.toISOString() ?? null,
    status: r.status,
    reportTypes: r.reportTypes?.split(',').filter(Boolean) ?? [],
    rowsStored: r.rowsStored,
    dateFrom: r.dateFrom,
    dateTo: r.dateTo,
    message: r.message,
    syncedAt: r.syncedAt.toISOString(),
  }));
}

/** Optional background re-sync (GCS_SYNC_INTERVAL_MIN > 0). */
export function startAutoSync(): (() => void) | null {
  const minutes = env.GCS_SYNC_INTERVAL_MIN;
  if (!minutes || gcsConfigError()) return null;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await syncAllBrands();
    } catch (err) {
      log.error('Scheduled GCS sync failed', { err });
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, minutes * 60_000);
  timer.unref();
  // First run a few minutes after start-up, not at once: on a deploy the old instance is still
  // finishing its work, and restarts shouldn't each trigger a full sync.
  const first = setTimeout(tick, Math.min(5, minutes) * 60_000);
  first.unref();
  log.info(`GCS auto-sync every ${minutes} min from gs://${env.GCS_BUCKET}`);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
