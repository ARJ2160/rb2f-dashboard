import { readMarketplaceWorkbook } from '#api/marketplaces/retail/sheet-reader';

export type { Sheet } from '#api/marketplaces/retail/sheet-reader';

export function readMyntraWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('myntra', buf, fileName);
}
