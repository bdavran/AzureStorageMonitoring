import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/snapshot.v1.json';
import { parseInputs } from './inputs';
import { RunDeps, runMonitor } from './run';
import { DiskReading } from './types';

const healthy: DiskReading = { path: 'C:', totalBytes: 100, freeBytes: 50, freePercent: 50 };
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

  it('produces the shape agreed with the hub', async () => {
    const { snapshot } = await runMonitor(setup([healthy]).deps);
    expect(Object.keys(snapshot).sort()).toEqual(Object.keys(fixture).sort());
    expect(Object.keys(snapshot.disks[0]).sort()).toEqual(Object.keys(fixture.disks[0]).sort());
    expect(snapshot.schemaVersion).toBe(fixture.schemaVersion);
  });
});
