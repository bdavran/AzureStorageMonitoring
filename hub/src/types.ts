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
  /** false = cannot be read remotely (Linux). Only the disk pipeline can measure it */
  supported: boolean;
  lastAttemptAt: string | null;
  /** Last successful measurement */
  measuredAt: string | null;
  /** How the disks were read. Pipeline = last result of the disk pipeline, percentages only */
  source: 'WinRM' | 'WMI' | 'Pipeline' | null;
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
}

export interface MonitorData {
  summary: SummaryDocument;
  servers: ServerDocument[];
  warnings: string[];
}
