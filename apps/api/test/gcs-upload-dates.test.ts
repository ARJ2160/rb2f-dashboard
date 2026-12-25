import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { GcsClient } from '#api/connectors/gcs/gcs-client';
import { uploadBulkToGcs } from '#api/connectors/gcs/gcs-ingest';

test('identical bytes under a different date pause the upload, while day corrections work', async () => {
  const original = globalThis.fetch;
  const { fromKeyFile, fromMetadataServer } = GcsClient;
  const testClient = () => new GcsClient('test', null);
  const current = Buffer.from('Date,Spend\n2026-12-23,52142');
  const corrected = Buffer.from('Date,Spend\n2026-12-23,52842');
  const day = '2026-12-23';
  const start = '2026-12-01';
  const posted: string[] = [];
  try {
    GcsClient.fromKeyFile = testClient;
    GcsClient.fromMetadataServer = testClient;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'metadata.google.internal') return Response.json({ access_token: 'test' });
      assert.equal(url.hostname, 'storage.googleapis.com');
      if (init?.method === 'POST') {
        const name = url.searchParams.get('name')!;
        posted.push(name);
        return Response.json({ name, generation: '2', size: String((init.body as Buffer).length) });
      }
      const prefix = url.searchParams.get('prefix');
      assert.ok(prefix === 'eatopia/zepto/' || prefix === 'eatopia/amazon/');
      assert.match(url.searchParams.get('fields')!, /md5Hash/);
      const name =
        prefix === 'eatopia/zepto/'
          ? 'eatopia/zepto/sp_campaign/eatopia_sp_campaign_20261223_20261223.csv'
          : 'eatopia/amazon/seller_central/eatopia_seller_central_20261223_20261223.csv';
      return Response.json({
        items: [
          {
            name,
            generation: '1',
            size: String(current.length),
            updated: day,
            md5Hash: createHash('md5').update(current).digest('base64'),
          },
        ],
      });
    };

    const zepto = {
      original: 'campaign.csv',
      buffer: current,
      marketplace: 'zepto' as const,
      reportTypeId: 'sp_campaign',
    };
    const amazon = {
      original: 'sales.csv',
      buffer: current,
      marketplace: 'amazon' as const,
      reportTypeId: 'seller_central',
    };
    const flagged = await uploadBulkToGcs('eatopia', start, day, [
      zepto,
      amazon,
      { ...zepto, buffer: corrected },
    ]);
    assert.deepEqual(
      flagged.results.map((f) => f.status),
      ['date_conflict', 'date_conflict', 'error']
    );
    assert.match(flagged.results[0]!.message!, /2026-12-23 to 2026-12-23.+2026-12-01 to 2026-12-23/);
    assert.deepEqual(flagged.marketplaces, []);
    assert.deepEqual(posted, []);

    const replacement = await uploadBulkToGcs('eatopia', day, day, [{ ...zepto, buffer: corrected }]);
    assert.equal(replacement.results[0]?.status, 'uploaded');
    const reupload = await uploadBulkToGcs('eatopia', day, day, [zepto]);
    assert.equal(reupload.results[0]?.status, 'uploaded');
    const confirmed = await uploadBulkToGcs('eatopia', start, day, [zepto], true);
    assert.equal(confirmed.results[0]?.status, 'uploaded');
    assert.deepEqual(posted, [
      'eatopia/zepto/sp_campaign/eatopia_sp_campaign_20261223_20261223.csv',
      'eatopia/zepto/sp_campaign/eatopia_sp_campaign_20261223_20261223.csv',
      'eatopia/zepto/sp_campaign/eatopia_sp_campaign_20261201_20261223.csv',
    ]);
  } finally {
    GcsClient.fromKeyFile = fromKeyFile;
    GcsClient.fromMetadataServer = fromMetadataServer;
    globalThis.fetch = original;
  }
});
