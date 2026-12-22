import { readMarketplaceWorkbook } from '../marketplace/sheet-reader';

export type { Sheet } from '../marketplace/sheet-reader';

export function readMyntraWorkbook(buf: Buffer, fileName: string) {
  return readMarketplaceWorkbook('myntra', buf, fileName);
}
