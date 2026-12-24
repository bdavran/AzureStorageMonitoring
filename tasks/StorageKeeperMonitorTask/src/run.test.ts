import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/snapshot.v1.json';
import { scanFolders } from './folders';
import { parseInputs } from './inputs';
import { RunDeps, runMonitor } from './run';
import { DiskReading, FolderSnapshot } from './types';

const healthy: DiskReading = { path: 'C:', totalBytes: 100, freeBytes: 50, freePercent: 50 };
const critical: DiskReading = { path: 'E:', totalBytes: 100, freeBytes: 6, freePercent: 6 };
const low: DiskReading = { path: 'F:', totalBytes: 100, freeBytes: 12, freePercent: 12 };
const unreadable: DiskReading = { path: 'D:', totalBytes: null, freeBytes: null, freePercent: null };

function setup(disks: DiskReading[], overrides: Partial<RunDeps> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-run-'));
  const attachments: Array<{ type: string; name: string; path: string }> = [];
  const deps: RunDeps = {
    inputs: parseInputs(() => undefined),
    identity: { server: 'PROD-WEB-01', agent: 'agent-1', pool: 'Default', os: 'test' },
    workFolder: path.join(dir, '_work'),
    homeDirectory: path.join(dir, 'home'),
    tempDirectory: path.join(dir, 'temp'),
    now: new Date('2026-12-24T08:00:00Z'),
    measureDisks: async () => disks,
    scanFolders: async () => [],
    addAttachment: (type, name, file) => attachments.push({ type, name, path: file }),
    log: { info: () => undefined, warning: () => undefined },
    ...overrides,
  };
  return { deps, attachments };
}

describe('runMonitor', () => {
  it('attaches the snapshot as <server>.json', async () => {
    const { deps, attachments } = setup([healthy]);
    const result = await runMonitor(deps);
    expect(result.outcome).toBe('succeeded');
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      type: 'storagekeeper.monitor.snapshot',
      name: 'PROD-WEB-01.json',
    });
    expect(JSON.parse(fs.readFileSync(attachments[0].path, 'utf8'))).toEqual(result.snapshot);
  });

  it('replaces characters that are unsafe in an attachment name', async () => {
    const { deps, attachments } = setup([healthy]);
    deps.identity.server = 'srv ö/1';
    await runMonitor(deps);
    expect(attachments[0].name).toBe('srv---1.json');
  });

  it('reports issues when one disk cannot be read', async () => {
    const result = await runMonitor(setup([healthy, unreadable]).deps);
    expect(result.outcome).toBe('issues');
    expect(result.message).toContain('D:');
    expect(result.snapshot.disks.map((d) => d.status)).toEqual(['healthy', 'unknown']);
  });

  it.each([[[unreadable]], [[]]])('fails when no disk can be measured: %j', async (disks) => {
    expect((await runMonitor(setup(disks).deps)).outcome).toBe('failed');
  });

  it('still delivers the disks when the folder scan breaks', async () => {
    const warnings: string[] = [];
    const { deps, attachments } = setup([healthy], {
      scanFolders: () => Promise.reject(new Error('scan broke')),
      log: { info: () => undefined, warning: (m) => warnings.push(m) },
    });
    const result = await runMonitor(deps);
    expect(result.outcome).toBe('succeeded');
    expect(result.snapshot.disks).toHaveLength(1);
    expect(attachments).toHaveLength(1);
    expect(warnings).toEqual([expect.stringContaining('scan broke')]);
  });

  it('does not change the result when a folder is incomplete', async () => {
    const [, , folder] = fixture.folders as FolderSnapshot[];
    const { deps } = setup([healthy], { scanFolders: async () => [{ ...folder, incomplete: true }] });
    const result = await runMonitor(deps);
    expect(result.outcome).toBe('succeeded');
    expect(result.snapshot.folders).toHaveLength(1);
  });

  it('produces the shape agreed with the hub', async () => {
    const folders = await scanFolders({
      logPaths: [os.tmpdir() + '/does-not-exist'],
      workFolder: '',
      includeWorkFolder: false,
      includeDumps: false,
      dumpPaths: [],
      deadlineMs: Date.now() + 1000,
    });
    const { snapshot } = await runMonitor(setup([healthy], { scanFolders: async () => folders }).deps);
    expect(Object.keys(snapshot).sort()).toEqual(Object.keys(fixture).sort());
    expect(Object.keys(snapshot.disks[0]).sort()).toEqual(Object.keys(fixture.disks[0]).sort());
    expect(Object.keys(snapshot.folders[0]).sort()).toEqual(Object.keys(fixture.folders[0]).sort());
    expect(snapshot.schemaVersion).toBe(fixture.schemaVersion);
  });

  describe('alerts and history', () => {
    const later = (deps: RunDeps, hours: number): RunDeps => ({
      ...deps,
      now: new Date(deps.now.getTime() + hours * 3_600_000),
    });

    it('fails on a new critical disk, then only reports issues until the repeat interval ends', async () => {
      const { deps } = setup([healthy, critical]);
      const first = await runMonitor(deps);
      expect(first.outcome).toBe('failed');
      expect(first.message).toBe('Critical: E: 6% free (0.00 GB)');
      expect((await runMonitor(later(deps, 4))).outcome).toBe('issues');
      expect((await runMonitor(later(deps, 24))).outcome).toBe('failed');
    });

    it('only reports issues when failing is switched off', async () => {
      const { deps } = setup([critical], { inputs: parseInputs((n) => (n === 'failOnCritical' ? 'false' : undefined)) });
      expect((await runMonitor(deps)).outcome).toBe('issues');
    });

    it('reports issues below the warning threshold', async () => {
      const result = await runMonitor(setup([healthy, low]).deps);
      expect(result.outcome).toBe('issues');
      expect(result.message).toContain('F: 12% free');
      expect(result.message).not.toContain('C:');
    });

    it('delivers the snapshot although the job fails', async () => {
      const { deps, attachments } = setup([critical]);
      expect((await runMonitor(deps)).outcome).toBe('failed');
      expect(attachments).toHaveLength(1);
    });

    it('adds a point to the history on every day', async () => {
      const { deps } = setup([healthy]);
      await runMonitor(deps);
      const { snapshot } = await runMonitor(later(deps, 24));
      expect(snapshot.historyAvailable).toBe(true);
      expect(snapshot.disks[0].history).toEqual([
        { date: '2026-12-24', totalBytes: 100, freeBytes: 50 },
        { date: '2026-12-25', totalBytes: 100, freeBytes: 50 },
      ]);
    });

    it('alerts on every run when it cannot remember the last alert', async () => {
      const { deps } = setup([critical]);
      fs.writeFileSync(deps.homeDirectory, 'a file where the folder should be');
      const first = await runMonitor(deps);
      expect(first.outcome).toBe('failed');
      expect(first.snapshot.historyAvailable).toBe(false);
      expect((await runMonitor(later(deps, 4))).outcome).toBe('failed');
    });
  });
});
