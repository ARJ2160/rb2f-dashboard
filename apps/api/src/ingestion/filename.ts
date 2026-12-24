/**
 * Build the canonical report filename:
 *   <brand>_<reportTypeId>_<YYYYMMDD>_<YYYYMMDD><suffix>.<ext>
 *
 * `suffix` is used when multiple files share the same date range (e.g. "_2").
 */
export function buildFilename(
  brand: string,
  reportTypeId: string,
  startDate: string,
  endDate: string,
  originalName: string,
  suffix = ''
): string {
  const start = startDate.replace(/-/g, ''); // "2026-06-01" → "20260601"
  const end = endDate.replace(/-/g, '');
  const ext = originalName.includes('.') ? '.' + originalName.split('.').pop()!.toLowerCase() : '.csv';
  return `${brand}_${reportTypeId}_${start}_${end}${suffix}${ext}`;
}
