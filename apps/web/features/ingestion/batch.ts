import type { Marketplace } from '@dash/shared';
import type { FileAssignment } from './api';

export function prepareBatch(
  marketplace: Marketplace,
  slots: readonly { key: string; reportType: string }[],
  uploads: Record<string, File>
) {
  const files: File[] = [];
  const assignments: FileAssignment[] = [];
  const usedNames = new Set<string>();
  for (const s of slots) {
    const f = uploads[s.key];
    if (!f) continue;
    // Keep every uploaded name unique so the server can match file → assignment.
    let name = f.name;
    while (usedNames.has(name)) name = `${s.key}__${name}`;
    usedNames.add(name);
    // Bun preserves the original name for a single File part. An empty second part keeps the bytes intact.
    const sendFile = name === f.name ? f : new File([f, ''], name, { type: f.type });
    files.push(sendFile);
    assignments.push({ filename: name, marketplace, reportType: s.reportType });
  }
  return { files, assignments };
}
