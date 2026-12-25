import { DiskReading } from '../types';

/** Rounded up like the "% dolu" value of the earlier disk pipeline, so both can be compared. */
export function usedPercent({ totalBytes, freeBytes }: Pick<DiskReading, 'totalBytes' | 'freeBytes'>): number | null {
  if (totalBytes === null || freeBytes === null) return null;
  return Math.ceil((100 * (totalBytes - freeBytes)) / totalBytes);
}
