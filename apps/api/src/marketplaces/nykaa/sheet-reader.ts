import { readMarketplaceWorkbook } from '#api/marketplaces/retail/sheet-reader';

export type { Sheet } from '#api/marketplaces/retail/sheet-reader';

export function readNykaaWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('nykaa', buf, fileName);
}
