import { readMarketplaceWorkbook } from '#api/marketplaces/retail/sheet-reader';

export type { Sheet } from '#api/marketplaces/retail/sheet-reader';

export function readMeeshoWorkbook(buf: Buffer, fileName: string) {
  const sheets = readMarketplaceWorkbook('meesho', buf, fileName);
  for (const sheet of sheets) {
    // Supplier prices have changing GST/commission suffixes in these exports.
    sheet.headers = sheet.headers.map((header) => {
      const price = /^(supplier (?:discounted|listed) price)(?: |$)/.exec(header);
      return price?.[1] ?? header;
    });
    // An exported category lookup can fill thousands of otherwise empty rows.
    const category = sheet.headers.indexOf('category');
    if (category >= 0 && sheet.headers.includes('order date')) {
      sheet.rows = sheet.rows.filter((row) =>
        row.some((value, i) => i !== category && value != null && String(value).trim() !== '')
      );
    }
  }
  return sheets;
}
