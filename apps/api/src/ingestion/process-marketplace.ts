import type { FileUploadResult, Marketplace } from '@dash/shared';
import { ingestSlots } from '#api/lib/ingest-slots';
import { ingestBlinkitFile } from '#api/marketplaces/blinkit/ingestion/ingest';
import { ingestInstamartFile } from '#api/marketplaces/instamart/ingest';
import { ingestZeptoFile } from '#api/marketplaces/zepto/ingest';
import { ingestFlipkartFile } from '#api/marketplaces/flipkart/ingest';
import { ingestMyntraFile } from '#api/marketplaces/myntra/ingest';
import { ingestNykaaFile } from '#api/marketplaces/nykaa/ingest';
import { ingestFirstcryFile } from '#api/marketplaces/firstcry/ingest';
import { ingestMeeshoFile } from '#api/marketplaces/meesho/ingest';
import { ingestWarehouseFile } from '#api/marketplaces/amazon/ingestion/warehouse-ingest';

export type SheetResult = Omit<FileUploadResult, 'reportType'> & { reportType?: string | undefined };
const processors = {
  amazon: ingestWarehouseFile,
  blinkit: ingestBlinkitFile,
  swiggy_instamart: ingestInstamartFile,
  // Resolve names once after the whole batch, when all SKU exports are available.
  zepto: (profileId, file, data) => ingestZeptoFile(profileId, file, data, { deferSkuResolution: true }),
  flipkart: ingestFlipkartFile,
  myntra: ingestMyntraFile,
  nykaa: ingestNykaaFile,
  firstcry: ingestFirstcryFile,
  meesho: ingestMeeshoFile,
} satisfies Record<Marketplace, (profileId: string, file: string, data: Buffer) => Promise<SheetResult[]>>;

/** The logical name includes report folder and date hints even for in-memory files. */
export function processMarketplaceFile(market: Marketplace, profileId: string, file: string, bytes: Buffer) {
  return ingestSlots.run<SheetResult[]>(() => processors[market](profileId, file, bytes));
}
