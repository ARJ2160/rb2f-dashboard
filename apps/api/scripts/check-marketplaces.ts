// Run after db:migrate against a disposable local database named rb2f_market_check.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { retailMarkets, retailReports, type RetailMarket } from '@dash/shared';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { sqlClient } from '../src/db/client';
import { ingestFlipkartFile } from '#api/marketplaces/flipkart/ingest';
import { ingestMyntraFile } from '#api/marketplaces/myntra/ingest';
import { ingestFirstcryFile } from '#api/marketplaces/firstcry/ingest';
import { ingestMeeshoFile } from '#api/marketplaces/meesho/ingest';
import { ingestNykaaFile } from '#api/marketplaces/nykaa/ingest';

const url = new URL(env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/rb2f_market_check');
assert(!env.DB_SOCKET_PATH && !url.search);
const profileId = 'local_market_test';
const ingest = {
  flipkart: ingestFlipkartFile,
  myntra: ingestMyntraFile,
  nykaa: ingestNykaaFile,
  firstcry: ingestFirstcryFile,
  meesho: ingestMeeshoFile,
};
let count = 0;
async function upload(m: RetailMarket, report: string, csv: string, dates = '20261201_20261207') {
  const [r] = await ingest[m](profileId, `fixture_${report}_${dates}.csv`, Buffer.from(csv));
  assert.equal(r?.reportType, report, JSON.stringify(r));
  assert.equal(r?.status, 'stored', JSON.stringify(r));
  count++;
}
const ad = 'Impressions,Clicks,Spend,Ad Sales,Ad Units';
const totals = '1000,100,200,1200,4';
const campaign = `Campaign Name,${ad}
Launch,${totals}`;
const placement = `Campaign Name,Placement,${ad}
Launch,Home,500,50,100,600,2
Launch,Home,100,10,20,120,0
Always on,Home,200,20,40,240,1
Always on,Search,200,20,40,240,1`;
const terms = (name: string) => `Campaign Name,${name},Match Type,${ad}
Launch,blue shoes,Exact,500,50,100,600,2
Always on,blue shoes,Broad,200,20,40,240,1
Launch,blue shoes,Exact,100,10,20,120,0
Always on,running shoes,Phrase,200,20,40,240,1`;
const sales = 'Date,SKU,Revenue,Units\n2026-12-07,P1,3000,10';
const mapper = 'SKU,Title,Category\nP1,Running shoe,Shoes';
const product = `Campaign Name,SKU,${ad}\nLaunch,P1,${totals}`;
const server = createApp().listen(0, '127.0.0.1');
await once(server, 'listening');
const addr = server.address();
assert(addr && typeof addr !== 'string');
const range = '&from=2026-12-01&to=2026-12-07';
async function request(m: RetailMarket, report: string, query = '', status = 200) {
  const res = await fetch(`http://127.0.0.1:${addr.port}/api/${m}/${report}?profileId=${profileId}${query}`);
  const result = await res.json();
  assert.equal(res.status, status, `${m}/${report} ${JSON.stringify(result)}`);
  return result;
}
try {
  await upload(
    'flipkart',
    'fk_traffic',
    'Date,FSN,Revenue,Units,Overall Impressions,Overall Clicks\n2026-12-07,P1,3000,10,5000,200'
  );
  await upload('flipkart', 'fk_fsn_mapper', mapper.replace('SKU', 'FSN'));
  await upload(
    'flipkart',
    'fk_earn_more',
    'Date,FSN,Returns,Cancellations,Net Revenue,Net Units\n2026-12-07,P1,1,2,2100,7'
  );
  await upload('flipkart', 'fk_ad_campaign', campaign);
  await upload('flipkart', 'fk_ad_fsn', product.replace('SKU', 'FSN'));
  await upload('flipkart', 'fk_ad_placement', placement);
  await upload('flipkart', 'fk_ad_keyword', terms('Keyword').replaceAll('blue shoes', 'bid only'));
  await upload('flipkart', 'fk_ad_search_term', terms('Customer Search Term'));
  await upload('flipkart', 'fk_ad_search_term', terms('Customer Search Term'));
  await upload('flipkart', 'fk_ad_search_term', terms('Search Term'), '20261124_20261130');
  await upload('flipkart', 'fk_campaign_mapper', 'Campaign Name,Category\nLaunch,Shoes\nAlways on,Trainers');
  await upload(
    'myntra',
    'my_total_sales',
    'Date,Style ID,State,Total Sales,Total Units\n2026-12-07,P1,Goa,3000,10'
  );
  await upload(
    'myntra',
    'my_total_sales',
    'State,Total Sales,Total Units\nGoa,500,2\nDelhi,1000,3',
    '20261124_20261130'
  );
  await upload('myntra', 'my_style_mapper', mapper.replace('SKU', 'Style ID'));
  await upload('myntra', 'my_ad_campaign', campaign);
  await upload('myntra', 'my_ad_placement', placement);
  await upload('myntra', 'my_ad_product', product.replace('SKU', 'Style ID'));
  await upload('myntra', 'my_ad_search_term', terms('Keyword Targeting Search Term'));
  await upload(
    'myntra',
    'my_top_search_terms',
    'Search Term,Search Volume,Impressions,Clicks\nplatform only,40000,800,20'
  );
  await upload('myntra', 'my_ad_targeting', `Campaign Name,Targeted Product,${ad}\nLaunch,P3,${totals}`);
  await upload('nykaa', 'nk_mis', sales.replace('3000', '800'));
  await upload('nykaa', 'nk_sales_report', sales);
  await upload('nykaa', 'nk_sku_mapper', mapper);
  await upload('nykaa', 'nk_ad_campaign', campaign);
  await upload('nykaa', 'nk_ad_sku', product);
  await upload('nykaa', 'nk_ad_placement', placement);
  await upload('nykaa', 'nk_sku_sov', 'SKU,SKU SOV,Impressions\nP1,0.24,240');
  await upload('meesho', 'me_br', sales);
  await upload(
    'meesho',
    'me_orders',
    'Order Date,SKU,Order Status,Quantity,Revenue\n2026-12-07,P1,Delivered,7,2100\n2026-12-07,P1,Cancelled,1,300\n2026-12-07,P1,RTO,1,300\n2026-12-07,P1,Returned,1,300'
  );
  await upload('meesho', 'me_sku_mapper', mapper);
  await upload('firstcry', 'fc_sales', sales);
  await upload('firstcry', 'fc_sku_mapper', mapper);
  await upload('firstcry', 'fc_perf_product', product);
  await upload('firstcry', 'fc_perf_category', `Category,${ad}\nShoes,${totals}`);
  await upload('firstcry', 'fc_perf_keyword', terms('Keyword'));
  for (const m of retailMarkets) {
    const meta = await request(m, 'dashboard/coverage');
    assert.equal(meta.latest, '2026-12-07');
    const report = await request(m, 'dashboard/performance', range);
    assert.equal(report.total.sales, 3000);
    assert.equal(report.total.units, 10);
    assert.equal(report.daily[0].metrics.spend, undefined);
    assert.equal(report.categories[0].key, 'SHOES');
    if (m === 'flipkart') assert.equal(report.categories[0].metrics.trafficImpr, 5000);
    if (m === 'meesho' || m === 'flipkart') assert.equal(report.total.netSales, 2100);
    if (m === 'meesho') assert.equal(report.total.rto, 1);
    assert.equal(report.total.spend, m === 'meesho' ? undefined : 200);
    const overview = await request(m, 'dashboard/overview');
    assert.equal(overview.rows.find((r: { key: string }) => r.key === 'sales').mtd, 3000);
    const cmp = await request(
      m,
      'dashboard/compare',
      '&aFrom=2026-12-01&aTo=2026-12-07&bFrom=2026-11-24&bTo=2026-11-30'
    );
    assert.equal(cmp.rows[0].b, m === 'myntra' ? 1500 : null);
    assert.equal((await request(m, 'dur', range + '&category=SHOES')).rows[0].total, 10);
    for (const view of ['placements', 'search'] as const) {
      const path = 'dashboard/' + view;
      if (!retailReports[m][view]) {
        await request(m, path, range, 404);
        continue;
      }
      const { data, prev } = await request(m, path, range + '&prevFrom=2026-11-24&prevTo=2026-11-30');
      assert.equal(data.count, 2);
      assert.equal(data.total.spend, 200);
      assert.equal(data.rows[0].campaigns.length, 2);
      assert.equal(data.rows[0].share, 80);
      if (view === 'search') assert.equal(data.rows[0].name, 'blue shoes');
      if (m === 'flipkart' && view === 'search') {
        assert.equal(prev.rows[0].spend, 160);
        assert.equal((await request(m, path, range + '&category=SHOES&term=blue')).data.total.spend, 120);
      }
      assert.equal((await request(m, path, '&from=2026-12-02&to=2026-12-07')).data.count, 0);
    }
    console.log(m, 'verified');
  }
  const state = await request('myntra', 'dashboard/performance', '&from=2026-11-24&to=2026-11-30');
  assert.equal(state.daily.length, 0);
  assert.equal(state.total.units, 5);
  assert.equal(state.states.length, 2);
  // Import in reverse order. Two rows have the same rounded style ID.
  // Only a unique seller SKU can override a missing style, never an exact ID.
  const aliasRange = '&from=2026-10-01&to=2026-10-01';
  await upload(
    'myntra',
    'my_total_sales',
    `Date,Order Line ID,Style ID,Seller SKU Code,Article Type,Final Amount
2026-10-01,1,99000,A,Source,80
2026-10-01,2,99000,B,Source,100
2026-10-01,3,99123,B,Source,150
2026-10-01,4,99999,D,Source,20`
  );
  await upload(
    'myntra',
    'my_style_mapper',
    `Style ID,Seller SKU Code,Style Name,Article Type
99123,A,Alpha,Shirts
99456,B,Beta,Shoes
99456,D,Beta,Shoes
99123,D,Alpha,Shirts`
  );
  const resolved = await request('myntra', 'dashboard/performance', aliasRange);
  assert.equal(resolved.total.sales, 350);
  assert.equal(resolved.total.units, 4);
  const unitsFor = async (category: string) =>
    (await request('myntra', 'dur', aliasRange + '&category=' + category)).rows[0].total;
  assert.equal(await unitsFor('SHIRTS'), 2);
  assert.equal(await unitsFor('SHOES'), 1);
  assert.equal(await unitsFor('SOURCE'), 1);
  await upload('myntra', 'my_style_mapper', mapper.replace('SKU', 'Style ID'));
  const afterReplacement = await request('myntra', 'dashboard/performance', aliasRange);
  assert.equal(afterReplacement.categories[0].key, 'SOURCE');
  assert.equal(afterReplacement.categories[0].metrics.units, 4);

  await upload(
    'nykaa',
    'nk_sku_mapper',
    'Manufacture Sku Code,MarketPlace SkuCode,Sku Name,Category,Selling Price\nM1,P1,Running shoe,Shoes,300'
  );
  await upload(
    'firstcry',
    'fc_sku_mapper',
    'FirstCry ProductID,Product Title,Category Name\nP1,Running shoe,Shoes'
  );
  await upload('meesho', 'me_sku_mapper', 'Catalog ID,Supplier_SKU_ID,Subcategory\nC1,P1,Shoes');
  for (const m of ['firstcry', 'nykaa', 'meesho'] as const) {
    const mapped = await request(m, 'dashboard/performance', range + '&category=SHOES');
    assert.equal(mapped.total.units, 10);
  }
  for (const [m, type] of [
    ['myntra', 'my_campaign_mapper'],
    ['nykaa', 'nk_campaign_mapper'],
    ['firstcry', 'fc_campaign_mapper'],
  ] as const) {
    await upload(m, type, 'CampaignName,Category\nLaunch,Shoes');
  }
  // Check that Meesho credit entries work alone, and are superseded by an
  // Orders feed only for matching days and SKUs. Use a separate fixture date.
  const br = `Reason for Credit Entry,SKU,Order Date,Product Name,Quantity,Customer State,Supplier Discounted Price,Brand Catageory
DELIVERED,P1,2026-10-02,Shoe,2,Goa,50,Footwear
DELIVERED,P2,2026-10-02,Kit,1,kerala,120,Care
RTO_LOCKED,P2,2026-10-02,Kit,1,Kerala,120,0`;
  const brRange = '&from=2026-10-02&to=2026-10-02';
  await upload('meesho', 'me_br', br, '20261002_20261002');
  const me = await request('meesho', 'dashboard/performance', brRange);
  assert.equal(me.total.sales, 340);
  assert.equal(me.total.units, 4);
  assert.equal(me.states.length, 2);
  assert.equal(me.categories.find((x: { key: string }) => x.key === 'SHOES').metrics.sales, 100);
  assert.equal(me.categories.find((x: { key: string }) => x.key === 'CARE').metrics.sales, 240);
  assert.equal(
    (await request('meesho', 'dur', brRange + '&category=CARE&metric=net_units')).rows[0].total,
    1
  );
  await upload(
    'meesho',
    'me_orders',
    'Order Date,SKU,Status,Quantity,Order Amount\n2026-10-02,P1,Cancelled,2,100',
    '20261002_20261002'
  );
  await upload('meesho', 'me_br', br, '20261002_20261002');
  const afterOrders = await request('meesho', 'dashboard/performance', brRange);
  assert.equal(afterOrders.total.sales, 340);
  assert.equal(afterOrders.total.netSales, 120);
  assert.equal(afterOrders.total.netUnits, 1);
  assert.equal(afterOrders.total.rto, 1);
  assert.equal(afterOrders.total.cancelled, 2);
  assert.equal((await request('meesho', 'dsr', brRange)).totals.netUnits, 1);
  console.log(count, 'imports verified');
} finally {
  server.close();
  await sqlClient.end();
}
