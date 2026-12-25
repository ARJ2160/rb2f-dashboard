import assert from 'node:assert/strict';
import { once } from 'node:events';
import { isRetailMarket } from '@dash/shared';
import { marketplaceFolder } from '#api/connectors/gcs/paths';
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
  const day = '2026-01-04';
  const retailSales = 'Date,SKU,Revenue,Units\n2026-01-04,P1,309,1';
  const samples = [
    [
      'amazon',
      'seller_central',
      '(Parent) ASIN,(Child) ASIN,Title,Sessions - Total,Page Views - Total,Units Ordered,Ordered Product Sales,Total Order Items,Date\nB000000001,B000000002,Example,22,33,1,309,1,2026-01-04',
    ],
    [
      'blinkit',
      'sales',
      'Order Id,Order Date,Item Id,Product Name,Customer City,Customer State,Order Status,Quantity,Selling Price (Rs),Total Gross Bill Amount\n1,2026-01-04,10205890,Honey,Bangalore,Karnataka,DELIVERED,1,309,309',
    ],
    [
      'swiggy_instamart',
      'sales',
      'ORDERED_DATE,CITY,STORE_ID,PRODUCT_NAME,ITEM_CODE,UNITS_SOLD,GMV\n2026-01-04,Delhi,12,Honey,1234,1,309',
    ],
    [
      'zepto',
      'total_sales',
      'Sales Date,SKU ID,SKU Name,City,Quantity,GMV\n2026-01-04,1234,Honey,Delhi,1,309',
    ],
    ['nykaa', 'sales_report', retailSales],
    ['firstcry', 'sales', retailSales],
    ['meesho', 'br', retailSales],
  ] as const;
  for (const [market, type, csv] of samples) {
    const prefix = 'sample/' + marketplaceFolder(market) + '/';
    objects.set(prefix + type + '/sample_' + type + '_20260104_20260104.csv', Buffer.from(csv));
    if (market === 'zepto') {
      objects.set(
        prefix + 'sponsored_products/campaign/sample_sp_campaign_20260104_20260104.csv',
        Buffer.from(
          'Date,CampaignName,CampaignType,Spend,Revenue,Impressions,Clicks\n2026-01-04,Launch,SP,20,100,500,10'
        )
      );
    }
    const job = await startSync('sample', false, market, 'test', true);
    assert.equal(job.state, 'done', JSON.stringify(job));
    assert.equal(job.stored, market === 'zepto' ? 2 : 1, JSON.stringify(job.results));
    const params = new URLSearchParams({ profileId: job.profileId, from: day, to: day });
    const path =
      market === 'amazon'
        ? '/reports/dsr'
        : isRetailMarket(market)
          ? '/' + market + '/dashboard/performance'
          : '/' + (market === 'swiggy_instamart' ? 'instamart' : market) + '/dsr';
    const { total } = (await request(path + '?' + params)) as { total: Record<string, number> };
    assert.equal(total.sales ?? total.rev, 309, market + ' sales');
    assert.equal(total.unitsSold ?? total.units, 1, market + ' units');
    if (market === 'zepto') assert.equal(total.spend, 20);
    console.log(market, 'sync and DSR verified');
  }
  console.log('PASS offline sync, download retry, unchanged generations and forced reprocessing');
} finally {
  server.close();
  await sqlClient.end();
}
