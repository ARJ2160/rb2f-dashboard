import { readMarketplaceWorkbook } from '../marketplace/sheet-reader';

export type { Sheet } from '../marketplace/sheet-reader';

export function readFirstcryWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('firstcry', buf, fileName);
}
