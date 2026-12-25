import { DiskReading } from '../types';

/** Rounded up like the "% dolu" value of the earlier disk pipeline, so both can be compared. */
export function usedPercent({
  totalBytes,
  freeBytes,
  freePercent,
}: Pick<DiskReading, 'totalBytes' | 'freeBytes' | 'freePercent'>): number | null {
  if (totalBytes === null || freeBytes === null) return freePercent === null ? null : Math.ceil(100 - freePercent);
  return Math.ceil((100 * (totalBytes - freeBytes)) / totalBytes);
}
