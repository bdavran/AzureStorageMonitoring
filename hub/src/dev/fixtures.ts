import { DiskReading, DiskStatus, MonitorData, ServerDocument } from '../types';

const GB = 1024 ** 3;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function disk(path: string, totalGb: number, freeGb: number, status: DiskStatus): DiskReading {
  return {
    path,
    totalBytes: totalGb * GB,
    freeBytes: freeGb * GB,
    freePercent: Math.round((freeGb / totalGb) * 10_000) / 100,
    status,
    history: [],
  };
}

function server(name: string, disks: DiskReading[], overrides: Partial<ServerDocument> = {}): ServerDocument {
  return {
    id: name,
    name,
    ip: '192.0.2.10',
    pools: ['Default'],
    os: 'Windows_NT',
    supported: true,
    lastAttemptAt: hoursAgo(0.2),
    measuredAt: hoursAgo(0.2),
    error: null,
    disks,
    ...overrides,
  };
}

const unreadable: DiskReading = {
  path: 'E:', totalBytes: null, freeBytes: null, freePercent: null, status: 'unknown', history: [],
};

/** Local development only. Never part of the packaged extension. Add ?empty for the first-run page. */
export async function loadDemoData(): Promise<MonitorData | null> {
  if (window.location.search === '?empty') return null;
  const servers = [
    server('DEMO-BUILD-02', [], {
      measuredAt: null,
      error: { reason: 'WinRM did not answer', detail: 'The WinRM client cannot complete the operation.' },
    }),
    server('DEMO-LINUX-04', [], { os: 'Linux', supported: false, lastAttemptAt: null, measuredAt: null }),
    server('DEMO-SQL-03', [disk('C:', 120, 16, 'warning'), unreadable]),
    server('DEMO-WEB-01', [disk('D:', 500, 31, 'critical'), disk('C:', 200, 96, 'healthy')]),
  ];
  return {
    summary: {
      id: '_summary',
      schemaVersion: 1,
      runAt: hoursAgo(0.2),
      thresholds: { warningFreePercent: 15, criticalFreePercent: 10 },
      staleAfterHours: 3,
      servers: servers.map((s) => s.id),
      warnings: [],
    },
    servers,
    warnings: ['Agent DEMO-NEW in pool Default has not reported its computer name.'],
  };
}
