import * as fs from 'node:fs';
import * as path from 'node:path';
import { diskStatus } from './disks';
import { MonitorInputs } from './inputs';
import { DiskReading, DiskSnapshot, Snapshot } from './types';

export const ATTACHMENT_TYPE = 'storagekeeper.monitor.snapshot';

export type Outcome = 'succeeded' | 'issues' | 'failed';

export interface RunDeps {
  inputs: MonitorInputs;
  identity: Pick<Snapshot, 'server' | 'agent' | 'pool' | 'os'>;
  workFolder: string;
  homeDirectory: string;
  tempDirectory: string;
  now: Date;
  measureDisks: () => Promise<DiskReading[]>;
  addAttachment: (type: string, name: string, path: string) => void;
  log: { info(message: string): void; warning(message: string): void };
}

export interface RunResult {
  outcome: Outcome;
  message: string;
  snapshot: Snapshot;
}

function describeDisk(disk: DiskSnapshot): string {
  if (disk.freeBytes === null || disk.freePercent === null) return `${disk.path} could not be measured`;
  return `${disk.path} ${disk.freePercent}% free (${(disk.freeBytes / 1024 ** 3).toFixed(2)} GB)`;
}

function attachSnapshot(snapshot: Snapshot, deps: RunDeps): void {
  const name = `${snapshot.server.replace(/[^A-Za-z0-9._-]/g, '-')}.json`;
  const directory = path.join(deps.tempDirectory, 'storagekeeper-monitor');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  fs.writeFileSync(file, JSON.stringify(snapshot), 'utf8');
  deps.addAttachment(ATTACHMENT_TYPE, name, file);
}

function decideOutcome(disks: DiskSnapshot[]): Pick<RunResult, 'outcome' | 'message'> {
  if (disks.every((d) => d.status === 'unknown')) {
    return { outcome: 'failed', message: 'No disk could be measured on this server.' };
  }
  const problems = disks.filter((d) => d.status !== 'healthy');
  if (problems.length > 0) {
    return { outcome: 'issues', message: problems.map(describeDisk).join('; ') };
  }
  return { outcome: 'succeeded', message: `All ${disks.length} disk(s) are healthy.` };
}

export async function runMonitor(deps: RunDeps): Promise<RunResult> {
  const { inputs, identity, log } = deps;
  const { warningFreePercent, criticalFreePercent } = inputs;
  const thresholds = { warningFreePercent, criticalFreePercent };

  const disks: DiskSnapshot[] = (await deps.measureDisks()).map((reading) => ({
    ...reading,
    status: diskStatus(reading, thresholds),
    history: [],
  }));
  for (const disk of disks) {
    const line = `[${disk.status}] ${describeDisk(disk)}`;
    if (disk.status === 'healthy') log.info(line);
    else log.warning(line);
  }

  const snapshot: Snapshot = {
    schemaVersion: 1,
    ...identity,
    measuredAt: deps.now.toISOString(),
    historyAvailable: false,
    thresholds,
    disks,
    folders: [],
  };
  attachSnapshot(snapshot, deps);

  return { ...decideOutcome(disks), snapshot };
}
