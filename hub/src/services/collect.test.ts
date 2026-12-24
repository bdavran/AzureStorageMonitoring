import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/snapshot.v1.json';
import { collectSnapshots, SnapshotSource } from './collect';

interface FakeRun {
  status?: string;
  /** server name → measuredAt, raw document, or an error to throw */
  servers: Record<string, string | object | Error>;
  listError?: Error;
}

function source(runs: FakeRun[]) {
  const listed: number[] = [];
  const fake: SnapshotSource = {
    listRuns: async (_definitionId, top) =>
      runs.slice(0, top).map((run, id) => ({
        id,
        number: String(id),
        status: run.status ?? 'completed',
        queuedAt: '2026-12-24T08:00:00Z',
        webUrl: '',
      })),
    listSnapshots: async (id) => {
      listed.push(id);
      const { listError, servers } = runs[id];
      if (listError) throw listError;
      return Object.keys(servers).map((name) => ({ name, timelineId: 't', recordId: 'r' }));
    },
    getSnapshot: async (id, ref) => {
      const value = runs[id].servers[ref.name];
      if (value instanceof Error) throw value;
      if (typeof value === 'object') return value;
      return { ...fixture, server: ref.name, measuredAt: value };
    },
  };
  return { fake, listed };
}

const at = (hour: number) => `2026-12-24T${String(hour).padStart(2, '0')}:00:00.000Z`;
const empty = (count: number): FakeRun[] => Array.from({ length: count }, () => ({ servers: {} }));

describe('collectSnapshots', () => {
  it('uses results of a run that has not finished, so one offline agent cannot hide the others', async () => {
    const { fake } = source([{ status: 'inProgress', servers: { A: at(8) } }]);
    const { snapshots, warnings } = await collectSnapshots(fake, 7, []);
    expect(snapshots.map((s) => [s.snapshot.server, s.run.id])).toEqual([['A', 0]]);
    expect(warnings).toEqual([]);
  });

  it('keeps the latest measurement of each server', async () => {
    const { fake } = source([{ servers: { A: at(4) } }, { servers: { A: at(8), B: at(2) } }]);
    const { snapshots } = await collectSnapshots(fake, 7, []);
    expect(snapshots.map((s) => [s.snapshot.server, s.snapshot.measuredAt])).toEqual([
      ['A', at(8)],
      ['B', at(2)],
    ]);
  });

  it('stops after the first five runs once every known server is found', async () => {
    const { fake, listed } = source([{ servers: { A: at(8), B: at(8) } }, ...empty(49)]);
    await collectSnapshots(fake, 7, ['A', 'B']);
    expect(listed).toHaveLength(5);
  });

  it('looks through all fifty runs while a known server is missing', async () => {
    const { fake, listed } = source([{ servers: { A: at(8) } }, ...empty(59)]);
    await collectSnapshots(fake, 7, ['A', 'GONE']);
    expect(listed).toHaveLength(50);
  });

  it('skips runs that have not started', async () => {
    const { fake, listed } = source([{ status: 'notStarted', servers: {} }, { servers: { A: at(8) } }]);
    await collectSnapshots(fake, 7, []);
    expect(listed).toEqual([1]);
  });

  it('falls back to an older run when the latest result cannot be read', async () => {
    const { fake } = source([
      { servers: { A: new Error('HTTP 500'), B: at(8) } },
      { servers: { A: at(4) } },
    ]);
    const { snapshots, warnings } = await collectSnapshots(fake, 7, []);
    expect(snapshots.map((s) => [s.snapshot.server, s.snapshot.measuredAt])).toEqual([
      ['A', at(4)],
      ['B', at(8)],
    ]);
    expect(warnings).toEqual(['Could not read A from run 0: HTTP 500']);
  });

  it('explains results written by a newer task version', async () => {
    const { fake } = source([{ servers: { A: { ...fixture, schemaVersion: 2 } } }]);
    const { snapshots, warnings } = await collectSnapshots(fake, 7, []);
    expect(snapshots).toEqual([]);
    expect(warnings).toEqual([expect.stringMatching(/A from run 0.*newer version/)]);
  });

  it('reports the same access error once, not once per run', async () => {
    const denied = { servers: {}, listError: new Error('HTTP 403') };
    const { warnings } = await collectSnapshots(source([denied, denied, denied]).fake, 7, []);
    expect(warnings).toEqual(['Could not read 3 run(s): HTTP 403']);
  });
});
