import * as fs from 'node:fs';
import * as path from 'node:path';
import { decideAlerts } from './alerts';
import { diskStatus } from './disks';
import { FolderScanOptions } from './folders';
import { addHistory, loadState, saveState } from './history';
import { MonitorInputs } from './inputs';
import { DiskReading, DiskSnapshot, FolderSnapshot, Snapshot } from './types';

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
  scanFolders: (options: FolderScanOptions) => Promise<FolderSnapshot[]>;
  addAttachment: (type: string, name: string, path: string) => void;
  log: { info(message: string): void; warning(message: string): void };
}

export interface RunResult {
  outcome: Outcome;
  message: string;
  snapshot: Snapshot;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const formatGb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

function describeDisk(disk: DiskSnapshot): string {
  if (disk.freeBytes === null || disk.freePercent === null) return `${disk.path} could not be measured`;
  return `${disk.path} ${disk.freePercent}% free (${formatGb(disk.freeBytes)})`;
}

function logFolder(folder: FolderSnapshot, log: RunDeps['log']): void {
  const label = `[${folder.kind}] ${folder.path}`;
  if (folder.missing) {
    log.info(`${label} does not exist on this server`);
  } else if (folder.sizeBytes === null) {
    log.warning(`${label} could not be scanned`);
  } else if (folder.incomplete) {
    const reason =
      folder.unreadableCount > 0 ? `${folder.unreadableCount} unreadable item(s)` : 'time limit reached';
    log.warning(`${label} at least ${formatGb(folder.sizeBytes)}, ${reason}`);
  } else {
    log.info(`${label} ${formatGb(folder.sizeBytes)} in ${folder.fileCount} file(s)`);
  }
}

/** Folder sizes are extra detail: whatever goes wrong here must not cost us the disk readings. */
async function measureFolders(deps: RunDeps): Promise<FolderSnapshot[]> {
  const { logPaths, includeWorkFolder, includeDumps, dumpPaths, scanTimeoutMinutes } = deps.inputs;
  try {
    const folders = await deps.scanFolders({
      logPaths,
      workFolder: deps.workFolder,
      includeWorkFolder,
      includeDumps,
      dumpPaths,
      deadlineMs: Date.now() + scanTimeoutMinutes * 60_000,
    });
    for (const folder of folders) logFolder(folder, deps.log);
    return folders;
  } catch (error) {
    deps.log.warning(`Folders could not be scanned: ${messageOf(error)}`);
    return [];
  }
}

function attachSnapshot(snapshot: Snapshot, deps: RunDeps): void {
  const name = `${snapshot.server.replace(/[^A-Za-z0-9._-]/g, '-')}.json`;
  const directory = path.join(deps.tempDirectory, 'storagekeeper-monitor');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, name);
  fs.writeFileSync(file, JSON.stringify(snapshot), 'utf8');
  deps.addAttachment(ATTACHMENT_TYPE, name, file);
}

/**
 * Updates the history file and picks the disks to alert about. Without a writable file the last
 * alert cannot be remembered, so every critical disk alerts on every run: noisy beats silent.
 */
function updateHistory(
  disks: DiskSnapshot[],
  deps: RunDeps
): { disks: DiskSnapshot[]; notify: string[]; historyAvailable: boolean } {
  const { inputs, now, log } = deps;
  const file = path.join(deps.homeDirectory, '_storagemonitor', 'state.json');
  const { state, warning } = loadState(file);
  if (warning) log.warning(warning);

  const next = addHistory(state, disks, now);
  const withHistory = disks.map((disk) => ({ ...disk, history: next.disks[disk.path] ?? [] }));
  const decision = inputs.failOnCritical
    ? decideAlerts(disks, state.alerts, now, inputs.realertHours)
    : { notify: [], alerts: state.alerts };
  try {
    saveState(file, { ...next, alerts: decision.alerts });
    return { disks: withHistory, notify: decision.notify, historyAvailable: true };
  } catch (error) {
    log.warning(`History could not be saved: ${messageOf(error)}`);
    const critical = disks.filter((d) => d.status === 'critical').map((d) => d.path);
    return {
      disks: withHistory,
      notify: inputs.failOnCritical ? critical : [],
      historyAvailable: false,
    };
  }
}

function decideOutcome(disks: DiskSnapshot[], notify: string[]): Pick<RunResult, 'outcome' | 'message'> {
  const describe = (selected: DiskSnapshot[]) => selected.map(describeDisk).join('; ');

  if (disks.every((d) => d.status === 'unknown')) {
    return { outcome: 'failed', message: 'No disk could be measured on this server.' };
  }
  if (notify.length > 0) {
    const critical = disks.filter((d) => d.status === 'critical');
    return { outcome: 'failed', message: `Critical: ${describe(critical)}` };
  }
  const problems = disks.filter((d) => d.status !== 'healthy');
  if (problems.length > 0) return { outcome: 'issues', message: describe(problems) };
  return { outcome: 'succeeded', message: `All ${disks.length} disk(s) are healthy.` };
}

export async function runMonitor(deps: RunDeps): Promise<RunResult> {
  const { inputs, identity, log } = deps;
  const { warningFreePercent, criticalFreePercent } = inputs;
  const thresholds = { warningFreePercent, criticalFreePercent };

  const measured: DiskSnapshot[] = (await deps.measureDisks()).map((reading) => ({
    ...reading,
    status: diskStatus(reading, thresholds),
    history: [],
  }));
  for (const disk of measured) {
    const line = `[${disk.status}] ${describeDisk(disk)}`;
    if (disk.status === 'healthy') log.info(line);
    else log.warning(line);
  }

  const folders = await measureFolders(deps);
  // After the long folder scan: a run cancelled during the scan must not record an alert as sent.
  const { disks, notify, historyAvailable } = updateHistory(measured, deps);

  const snapshot: Snapshot = {
    schemaVersion: 1,
    ...identity,
    measuredAt: deps.now.toISOString(),
    historyAvailable,
    thresholds,
    disks,
    folders,
  };
  attachSnapshot(snapshot, deps);

  return { ...decideOutcome(disks, notify), snapshot };
}
