import { env } from '#api/config/env';
import { GcsError } from './gcs-client';
import type { Marketplace } from './paths';

const METADATA = 'http://metadata.google.internal/computeMetadata/v1';
const RUN_API = 'https://run.googleapis.com/v2';

async function metadata(path: string): Promise<string> {
  const res = await fetch(`${METADATA}/${path}`, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new GcsError(`metadata ${path}: HTTP ${res.status}`);
  return (await res.text()).trim();
}

let place: { projectId: string; region: string } | null = null;

/** Project id + region for the Admin API — from env, else the metadata server (cached). */
async function location(): Promise<{ projectId: string; region: string }> {
  if (place) return place;
  const projectId = env.GCP_PROJECT || (await metadata('project/project-id'));
  // metadata instance/region is "projects/<number>/regions/<region>".
  const region = env.GCP_REGION || (await metadata('instance/region')).split('/').pop() || '';
  if (!projectId || !region) throw new GcsError('Cannot resolve the GCP project/region for the sync job.');
  place = { projectId, region };
  return place;
}

/** The service account's access token (metadata server; cloud-platform scope on Cloud Run). */
async function accessToken(): Promise<string> {
  const res = await fetch(`${METADATA}/instance/service-accounts/default/token`, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string };
  if (!res.ok || !body.access_token)
    throw new GcsError(`could not get a Cloud Run access token (HTTP ${res.status})`);
  return body.access_token;
}

export interface DispatchInput {
  jobId: string;
  brand: string;
  marketplace: Marketplace;
  force: boolean;
  startedBy: string;
}

/**
 * Start one execution of the sync Cloud Run Job (env.SYNC_JOB_NAME), passing this sync's parameters as
 * container env overrides. Resolves once the execution is CREATED — the job reports its own progress to
 * the sync_jobs row it was given. Throws GcsError if the Admin API rejects the call.
 */
export async function dispatchSyncJob(input: DispatchInput): Promise<void> {
  const { projectId, region } = await location();
  const name = env.SYNC_JOB_NAME;
  const url = `${RUN_API}/projects/${projectId}/locations/${region}/jobs/${name}:run`;
  const body = {
    overrides: {
      containerOverrides: [
        {
          env: [
            { name: 'SYNC_JOB_ID', value: input.jobId },
            { name: 'SYNC_BRAND', value: input.brand },
            { name: 'SYNC_MARKETPLACE', value: input.marketplace },
            { name: 'SYNC_FORCE', value: input.force ? 'true' : 'false' },
            { name: 'SYNC_STARTED_BY', value: input.startedBy },
          ],
        },
      ],
    },
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new GcsError(`Cloud Run jobs.run "${name}" failed (HTTP ${res.status}): ${text.slice(0, 300)}`, res.status);
  }
}
