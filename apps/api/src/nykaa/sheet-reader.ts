import { readMarketplaceWorkbook } from '../marketplace/sheet-reader';

export type { Sheet } from '../marketplace/sheet-reader';

export function readNykaaWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('nykaa', buf, fileName);
}
