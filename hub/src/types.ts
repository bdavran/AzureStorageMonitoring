/**
 * Snapshot contract written by the StorageKeeperMonitor task, which keeps its own copy of these
 * types. fixtures/snapshot.v1.json is tested on both sides so they cannot drift apart.
 * `null` always means "could not be measured", never zero.
 */
export type DiskStatus = 'healthy' | 'warning' | 'critical' | 'unknown';

export interface HistoryPoint {
  /** UTC day, YYYY-MM-DD */
  date: string;
  totalBytes: number;
  freeBytes: number;
}

export interface DiskReading {
  path: string;
  totalBytes: number | null;
  freeBytes: number | null;
  freePercent: number | null;
}

export interface DiskSnapshot extends DiskReading {
  status: DiskStatus;
  history: HistoryPoint[];
}

export interface SizedPath {
  path: string;
  sizeBytes: number;
}

export interface FolderSnapshot {
  kind: 'log' | 'work' | 'dump';
  path: string;
  sizeBytes: number | null;
  fileCount: number | null;
  oldestFileAt: string | null;
  newestFileAt: string | null;
  topSubfolders: SizedPath[];
  topFiles: SizedPath[];
  unreadableCount: number;
  incomplete: boolean;
  missing: boolean;
}

export interface Thresholds {
  warningFreePercent: number;
  criticalFreePercent: number;
}

export interface Snapshot {
  schemaVersion: 1;
  server: string;
  agent: string;
  pool: string;
  os: string;
  measuredAt: string;
  historyAvailable: boolean;
  thresholds: Thresholds;
  disks: DiskSnapshot[];
  folders: FolderSnapshot[];
}

/** Returns null for anything that is not a version 1 snapshot. */
export function parseSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const candidate = raw as Partial<Snapshot>;
  const valid =
    candidate.schemaVersion === 1 &&
    typeof candidate.server === 'string' &&
    typeof candidate.measuredAt === 'string' &&
    !Number.isNaN(Date.parse(candidate.measuredAt)) &&
    Array.isArray(candidate.disks) &&
    Array.isArray(candidate.folders);
  return valid ? (raw as Snapshot) : null;
}
