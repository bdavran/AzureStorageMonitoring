import { Backend } from '../services/backend';
import { Settings } from '../services/settings';
import { DiskSnapshot, DiskStatus, Snapshot } from '../types';

const GB = 1024 ** 3;

function disk(path: string, totalGb: number, freeGb: number, status: DiskStatus): DiskSnapshot {
  return {
    path,
    totalBytes: totalGb * GB,
    freeBytes: freeGb * GB,
    freePercent: Math.round((freeGb / totalGb) * 10_000) / 100,
    status,
    history: [],
  };
}

function snapshot(server: string, hoursAgo: number, disks: DiskSnapshot[]): Snapshot {
  return {
    schemaVersion: 1,
    server,
    agent: `${server}-AGENT`,
    pool: 'Default',
    os: 'Windows_NT 10.0.20348 (x64)',
    measuredAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    historyAvailable: false,
    thresholds: { warningFreePercent: 15, criticalFreePercent: 10 },
    disks,
    folders: [],
  };
}

const SNAPSHOTS = [
  snapshot('DEMO-WEB-01', 1, [disk('C:', 200, 96, 'healthy'), disk('D:', 500, 31, 'critical')]),
  snapshot('DEMO-BUILD-02', 72, [disk('C:', 250, 55, 'healthy')]),
  snapshot('DEMO-SQL-03', 1, [
    disk('C:', 120, 16, 'warning'),
    { path: 'E:', totalBytes: null, freeBytes: null, freePercent: null, status: 'unknown', history: [] },
  ]),
];

/** Local development only. Never part of the packaged extension. */
export function createDemoBackend(): Backend {
  let settings: Settings = { definitionId: 7, staleHours: 10, knownServers: [] };
  return {
    client: {
      listDefinitions: async () => [
        { id: 7, name: 'storage-monitor' },
        { id: 8, name: 'website-ci' },
      ],
      listRuns: async (definitionId) =>
        definitionId === 7
          ? [{ id: 1, number: '20261224.1', status: 'completed', queuedAt: '', webUrl: '#run' }]
          : [],
      listSnapshots: async () =>
        SNAPSHOTS.map((s) => ({ name: `${s.server}.json`, timelineId: 't', recordId: 'r' })),
      getSnapshot: async (_run, ref) => SNAPSHOTS.find((s) => `${s.server}.json` === ref.name),
    },
    loadSettings: async () => settings,
    saveSettings: async (next) => {
      settings = next;
    },
  };
}
