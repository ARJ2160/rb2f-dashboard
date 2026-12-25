'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  createGcsBrand,
  deleteGcsBrand,
  gcsIngestChunked,
  getGcsBrands,
  type BulkIngestResponse,
  type Marketplace,
} from '@/features/ingestion/api';
import { prepareBatch } from './batch';

import { MARKETPLACE_KEY, MARKETPLACES } from '@/config/marketplaces';

import { CATALOG } from '@/features/ingestion/catalog';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}
export const today = () => isoDaysAgo(0);

export function useIngestion() {
  const [brands, setBrands] = useState<string[]>([]);
  const [brand, setBrand] = useState('');
  const [marketplace, setMarketplace] = useState<Marketplace>('amazon');
  const [startDate, setStartDate] = useState(isoDaysAgo(14));
  const [endDate, setEndDate] = useState(today());
  const [step, setStep] = useState(0);
  const [uploads, setUploads] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkIngestResponse | null>(null);
  const [adding, setAdding] = useState(false);
  const [newBrand, setNewBrand] = useState('');
  const [creatingBrand, setCreatingBrand] = useState(false);
  const [brandNotice, setBrandNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingBrand, setDeletingBrand] = useState(false);
  const [datesTouched, setDatesTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Restore the last-used marketplace (shared with the GCS page toggle).
  useEffect(() => {
    try {
      const saved = localStorage.getItem(MARKETPLACE_KEY) as Marketplace | null;
      if (saved && MARKETPLACES.some((m) => m.id === saved)) setMarketplace(saved);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    getGcsBrands()
      .then((res) => setBrands((res.brands ?? []).map((b: { brand: string }) => b.brand)))
      .catch(() => setBrands([]));
  }, []);

  const groups = CATALOG[marketplace];
  const slots = useMemo(
    () => groups.flatMap((g) => g.slots.map((s) => ({ ...s, group: g.group }))),
    [groups]
  );
  const total = slots.length;
  const current = slots[Math.min(step, total - 1)];
  const doneCount = slots.filter((s) => uploads[s.key]).length;
  const needsRangePending = slots.some((s) => s.needsRange && uploads[s.key]) && !datesTouched;

  const changeMarketplace = (m: Marketplace) => {
    setMarketplace(m);
    setUploads({});
    setStep(0);
    setResult(null);
    setError(null);
    try {
      localStorage.setItem(MARKETPLACE_KEY, m);
    } catch {
      /* ignore */
    }
  };

  const pickFile = useCallback(
    (slotKey: string, file: File | null | undefined) => {
      if (!file) return;
      const wasEmpty = !uploads[slotKey];
      setUploads((prev) => ({ ...prev, [slotKey]: file }));
      // First time a slot is filled, glide to the next report so the flow keeps moving.
      if (wasEmpty) setTimeout(() => setStep((s) => Math.min(total - 1, s + 1)), 450);
    },
    [uploads, total]
  );

  const clearFile = (slotKey: string) =>
    setUploads((prev) => {
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });

  const goto = (i: number) => setStep(Math.max(0, Math.min(total - 1, i)));

  const submit = useCallback(async () => {
    if (!brand.trim()) return setError('Pick or enter a brand name.');
    if (!startDate) return setError('Enter a start date.');
    if (!endDate) return setError('Enter an end date.');
    if (endDate < startDate) return setError('End date must be on or after start date.');
    if (slots.some((s) => s.needsRange && uploads[s.key]) && !datesTouched)
      return setError(
        'Set the date range to the exact period these files cover (start = end for a single day) — it dates every report that has no dates of its own, like ad reports.'
      );
    if (doneCount === 0) return setError('Add at least one report file.');

    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { files, assignments } = prepareBatch(marketplace, slots, uploads);
      const res = await gcsIngestChunked(brand.trim(), startDate, endDate, assignments, files, {
        confirmDateConflicts: (conflicts) =>
          window.confirm(
            [
              ...conflicts.map((f) => `${f.filename}: ${f.message}`),
              'Select OK to upload with the selected dates, or Cancel to review them.',
            ].join('\n\n')
          ),
      });
      setResult(res);
      if (
        !res.files.some((f) => f.status === 'uploaded') &&
        res.files.some((f) => f.status === 'date_conflict')
      ) {
        return;
      }
      setUploads({});
      setStep(0);
      // The next batch is usually a different period — make the user confirm its range again.
      setDatesTouched(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [brand, startDate, endDate, doneCount, slots, uploads, marketplace, datesTouched]);

  const addBrand = useCallback(async () => {
    const name = newBrand.trim();
    if (!name) return setError('Enter a brand name.');
    setCreatingBrand(true);
    setError(null);
    setBrandNotice(null);
    try {
      const created = await createGcsBrand(name);
      const list = await getGcsBrands(true, marketplace);
      setBrands((list.brands ?? []).map((b: { brand: string }) => b.brand));
      setBrand(created.brand);
      setAdding(false);
      setNewBrand('');
      setBrandNotice(`Brand \u201c${created.brand}\u201d created in GCS.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreatingBrand(false);
    }
  }, [newBrand, marketplace]);

  const removeBrand = useCallback(async () => {
    if (!brand) return;
    setDeletingBrand(true);
    setError(null);
    setBrandNotice(null);
    try {
      const res = await deleteGcsBrand(brand);
      const list = await getGcsBrands(true, marketplace);
      setBrands((list.brands ?? []).map((b: { brand: string }) => b.brand));
      setBrand('');
      setDeleting(false);
      setDeleteConfirmText('');
      setBrandNotice(
        `Deleted brand \u201c${res.brand}\u201d and ${res.filesDeleted} file${res.filesDeleted === 1 ? '' : 's'} from GCS.`
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeletingBrand(false);
    }
  }, [brand, marketplace]);

  const currentFile = current ? uploads[current.key] : undefined;

  return {
    brands,
    brand,
    setBrand,
    marketplace,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    step,
    uploads,
    setUploads,
    busy,
    error,
    setError,
    result,
    adding,
    setAdding,
    newBrand,
    setNewBrand,
    creatingBrand,
    brandNotice,
    setBrandNotice,
    deleting,
    setDeleting,
    deleteConfirmText,
    setDeleteConfirmText,
    deletingBrand,
    setDatesTouched,
    dragging,
    setDragging,
    inputRef,
    groups,
    slots,
    total,
    current,
    doneCount,
    needsRangePending,
    changeMarketplace,
    pickFile,
    clearFile,
    goto,
    submit,
    addBrand,
    removeBrand,
    currentFile,
  };
}
