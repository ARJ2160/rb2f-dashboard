import { detectReport } from './detect-report';
import { readBlinkitWorkbook } from './sheet-reader';
import { toUtf8Csv } from '#api/ingestion/csv-encoding';

/** Blinkit detectReport() result → the report-type id with the native `ads_sales/<sub>/` folder. */
const BK_AD_REPORT_FOR: Record<string, string> = {
  bk_ads_product_listing: 'product_listing',
  bk_ads_product_reco: 'product_recommendation',
  bk_ads_banner_listing: 'banner_listing',
};

/**
 * A generic Blinkit "ads" upload → the specific ad report type, so the file is
 * stored under its native folder `<brand>/blinkit/ads_sales/<sub>/` (and named
 * `<brand>_<sub>_…`), matching how the warehouse is organised. Decided by a
 * report-type token in the original file name first, then by the ad sheet(s)
 * detected from the columns. Returns null when the file is not a single ad
 * subtype (e.g. a combined workbook holding PL + PR + BL), so the caller keeps
 * the generic `ads` type and the sync still classifies each sheet by its columns.
 */
export function resolveBlinkitAdReportType(originalName: string, buffer: Buffer): string | null {
  const n = originalName.toLowerCase();
  if (n.includes('product_recommendation') || n.includes('product recommendation'))
    return 'product_recommendation';
  if (n.includes('banner_listing') || n.includes('banner listing') || n.includes('banner'))
    return 'banner_listing';
  if (n.includes('product_listing') || n.includes('product listing')) return 'product_listing';

  try {
    const { sheets } = readBlinkitWorkbook(toUtf8Csv(buffer), originalName);
    const found = new Set<string>();
    for (const s of sheets) {
      const id = BK_AD_REPORT_FOR[detectReport(s)];
      if (id) found.add(id);
    }
    if (found.size === 1) return [...found][0]!;
  } catch {
    /* unreadable here — let the sync detect it by columns after upload */
  }
  return null;
}
