import { parseSnapshot, Snapshot } from '../types';
import { AdoClient, MonitorRun } from './adoClient';

const MAX_RUNS = 50;
const BATCH_SIZE = 5;
const NOT_STARTED = new Set(['notStarted', 'postponed']);

export type SnapshotSource = Pick<AdoClient, 'listRuns' | 'listSnapshots' | 'getSnapshot'>;

export interface CollectedSnapshot {
  snapshot: Snapshot;
  run: MonitorRun;
}

export interface Collected {
  snapshots: CollectedSnapshot[];
  warnings: string[];
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function isNewerVersion(raw: unknown): boolean {
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  return typeof version === 'number' && version > 1;
}

/**
 * Finds the latest measurement of every server, walking the runs from new to old.
 * Unfinished runs count too: one offline agent keeps a whole run open.
 */
export async function collectSnapshots(
  source: SnapshotSource,
  definitionId: number,
  known: string[]
): Promise<Collected> {
  const runs = (await source.listRuns(definitionId, MAX_RUNS)).filter(
    (run) => !NOT_STARTED.has(run.status)
  );
  const latest = new Map<string, CollectedSnapshot>();
  const readFiles = new Set<string>();
  const warnings: string[] = [];
  const failedRuns = new Map<string, number>();

  const readRun = async (run: MonitorRun): Promise<Array<CollectedSnapshot & { file: string }>> => {
    let refs;
    try {
      refs = await source.listSnapshots(run.id);
    } catch (error) {
      const message = messageOf(error);
      failedRuns.set(message, (failedRuns.get(message) ?? 0) + 1);
      return [];
    }
    const results = await Promise.all(
      refs
        .filter((ref) => !readFiles.has(ref.name))
        .map(async (ref) => {
          const label = `${ref.name.replace(/\.json$/, '')} from run ${run.number}`;
          try {
            const raw = await source.getSnapshot(run.id, ref);
            const snapshot = parseSnapshot(raw);
            if (snapshot) return [{ snapshot, run, file: ref.name }];
            warnings.push(
              isNewerVersion(raw)
                ? `Could not read ${label}: it was written by a newer version of the task. Update the extension.`
                : `Could not read ${label}: the content is not a valid measurement.`
            );
          } catch (error) {
            warnings.push(`Could not read ${label}: ${messageOf(error)}`);
          }
          return [];
        })
    );
    return results.flat();
  };

  for (let start = 0; start < runs.length; start += BATCH_SIZE) {
    const batch = await Promise.all(runs.slice(start, start + BATCH_SIZE).map(readRun));
    for (const { snapshot, run, file } of batch.flat()) {
      readFiles.add(file);
      const current = latest.get(snapshot.server);
      if (!current || Date.parse(snapshot.measuredAt) > Date.parse(current.snapshot.measuredAt)) {
        latest.set(snapshot.server, { snapshot, run });
      }
    }
    if (known.length > 0 && known.every((server) => latest.has(server))) break;
  }

  for (const [message, count] of failedRuns) warnings.push(`Could not read ${count} run(s): ${message}`);
  return {
    snapshots: [...latest.values()].sort((a, b) => a.snapshot.server.localeCompare(b.snapshot.server)),
    warnings,
  };
}
