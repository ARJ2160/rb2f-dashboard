import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '#api/app';
import { env } from '#api/config/env';
import { sqlClient } from '#api/db/client';
import { GcsClient } from '#api/connectors/gcs/gcs-client';
import { startSync } from '#api/connectors/gcs/gcs-sync.service';
import { checkDaily, markets, sampleReports } from './daily-dsr';

// Run only inside an isolated test process with its own disposable database.
const url = new URL(env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/rb2f_market_check');
assert(!url.search && !env.DB_SOCKET_PATH && !env.onCloudRun);
assert.equal(env.NODE_ENV, 'test');
assert.equal(env.GCS_BUCKET, 'offline-fixtures');
assert.equal(env.gcsCredentialsFile, 'offline-fixtures');
assert.equal(env.SYNC_COOLDOWN_SEC, 0);

const objects = new Map<string, Buffer>();
for (const market of markets) {
  for (const [type, csv] of Object.entries(sampleReports(market))) {
    objects.set(
      'sample/' + market + '/' + type + '/sample_' + type + '_20260104_20260105.csv',
      Buffer.from(csv)
    );
  }
}
const client = new GcsClient('offline-fixtures', null);
client.listPrefixes = async () => ['sample/'];
client.listObjects = async (prefix) =>
  [...objects]
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, bytes]) => ({
      name,
      generation: '1',
      size: bytes.length,
      updated: '2026-01-06T00:00:00Z',
    }));
let failCampaign = false;
client.download = async (name) => {
  if (failCampaign && name.includes('/campaign/')) throw new Error('Simulated download failure');
  const bytes = objects.get(name);
  assert.ok(bytes);
  return bytes;
};
GcsClient.fromKeyFile = () => client;
GcsClient.fromMetadataServer = () => client;
const server = createApp().listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const request = async (path: string) => {
    const response = await fetch('http://127.0.0.1:' + address.port + '/api' + path);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  for (const market of markets) {
    const count = Object.keys(sampleReports(market)).length;
    failCampaign = true;
    const partial = await startSync('sample', false, market, 'test', true);
    assert.equal(partial.failed, 1);
    assert.equal(partial.stored, count - 1);
    assert.match(
      partial.results.find((r) => r.status === 'error')?.message ?? '',
      /Simulated download failure/
    );
    failCampaign = false;
    const retried = await startSync('sample', false, market, 'test', true);
    assert.equal(retried.stored, 1);
    assert.equal(retried.unchanged, count - 1);
    assert.equal(retried.failed, 0);
    await checkDaily(market, retried.profileId, request);
    for (const step of ['unchanged', 'force']) {
      const job = await startSync('sample', step === 'force', market, 'test', true);
      assert.equal(job.state, 'done', JSON.stringify(job));
      assert.equal(job.stored, step === 'unchanged' ? 0 : count, JSON.stringify(job.results));
      assert.equal(job.unchanged, step === 'unchanged' ? count : 0);
      await checkDaily(market, job.profileId, request);
    }
  }
  console.log('PASS offline sync, download retry, unchanged generations and forced reprocessing');
} finally {
  server.close();
  await sqlClient.end();
}
