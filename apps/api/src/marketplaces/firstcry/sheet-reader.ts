import { readMarketplaceWorkbook } from '#api/marketplaces/retail/sheet-reader';

export type { Sheet } from '#api/marketplaces/retail/sheet-reader';

export function readFirstcryWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('firstcry', buf, fileName);
}
