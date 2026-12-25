/**
 * Documents written by collector/lib/Run.ps1. fixtures/monitor-data.v1.json is tested on both sides
 * so they cannot drift apart. `null` always means "could not be measured", never zero.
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
  status: DiskStatus;
  history: HistoryPoint[];
}

export interface ServerDocument {
  id: string;
  name: string;
  /** IPv4 address that the management server resolved */
  ip: string | null;
  pools: string[];
  os: string;
  /** false = not read remotely, for example Linux without SSH settings */
  supported: boolean;
  lastAttemptAt: string | null;
  /** Last successful measurement */
  measuredAt: string | null;
  /** How the disks were read. Pipeline = last result of the disk pipeline, percentages only */
  source: 'WinRM' | 'WMI' | 'SSH' | 'Pipeline' | null;
  error: { reason: string; detail: string } | null;
  disks: DiskReading[];
}

export interface SummaryDocument {
  id: '_summary';
  schemaVersion: 1;
  runAt: string;
  thresholds: { warningFreePercent: number; criticalFreePercent: number };
  staleAfterHours: number;
  servers: string[];
  warnings: string[];
  /** The request to measure that this run has answered. Missing before 0.3.0 */
  handledRequest?: string | null;
}

export interface MonitorData {
  summary: SummaryDocument;
  /** Id of a request to measure that no run has answered yet */
  pendingRequest: string | null;
  servers: ServerDocument[];
  warnings: string[];
}
