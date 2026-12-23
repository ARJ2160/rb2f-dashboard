import { sqlClient } from './client';

/** `and <col> = any($n::text[])` — or nothing when ids is null (no filter). */
export const inList = (col: string, idx: number, ids: string[] | null) =>
  ids ? ` and ${col} = any($${idx}::text[])` : '';

/** Run parameterised SQL; numeric / bigint come back as strings, so callers wrap with Number(). */
export async function q<T = Record<string, unknown>>(text: string, params: unknown[]): Promise<T[]> {
  // postgres.js serialises JS arrays for the ::text[] casts used by inList.
  const rows = await sqlClient.unsafe(text, params as never[]);
  return rows as unknown as T[];
}
